import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DISPATCH_EVENT_TYPE,
  dispatchMerged,
  findDependentPullRequests,
  parseRepositoryList,
  resolveWorkflowFile,
  retriggerLocal,
} from './retrigger.mjs'; // eslint-disable-line import/extensions -- Node ESM needs the extension

const CURRENT_REPOSITORY = { owner: 'adobe', repo: 'da-live' };

function createCoreStub() {
  const calls = { info: [], warning: [] };
  return {
    calls,
    core: {
      info: (message) => calls.info.push(message),
      warning: (message) => calls.warning.push(message),
    },
  };
}

describe('parseRepositoryList', () => {
  it('parses newline- and comma-separated repositories and drops invalid entries', () => {
    const parsed = parseRepositoryList('adobe/da-nx\nadobe/da-collab, invalid-entry');

    assert.deepEqual(parsed, [
      { owner: 'adobe', repo: 'da-nx' },
      { owner: 'adobe', repo: 'da-collab' },
    ]);
  });
});

describe('resolveWorkflowFile', () => {
  it('extracts the workflow filename from GITHUB_WORKFLOW_REF or falls back to default', () => {
    assert.equal(
      resolveWorkflowFile('adobe/da-live/.github/workflows/pr-dependencies.yml@refs/heads/main'),
      'pr-dependencies.yml',
    );
    assert.equal(resolveWorkflowFile(''), 'pr-dependencies.yml');
  });
});

describe('findDependentPullRequests', () => {
  it('returns only open pull requests that reference a merged pull request', () => {
    const openPullRequests = [
      { number: 10, body: '- Depends on: https://github.com/adobe/da-nx/pull/123', head: { sha: 'sha-10' } },
      { number: 11, body: '- Depends on: adobe/da-nx#999', head: { sha: 'sha-11' } },
      { number: 12, body: 'Depends on: #50', head: { sha: 'sha-12' } },
    ];
    const mergedPullRequests = [
      { owner: 'adobe', repo: 'da-nx', number: 123 },
      { owner: 'adobe', repo: 'da-live', number: 50 },
    ];

    const matches = findDependentPullRequests(
      openPullRequests,
      mergedPullRequests,
      CURRENT_REPOSITORY,
    );

    assert.deepEqual(matches.map((pullRequest) => pullRequest.number), [10, 12]);
  });
});

describe('retriggerLocal', () => {
  it('retriggers the latest failed dependency check on repository_dispatch', async () => {
    const { core } = createCoreStub();
    const rerunRunIds = [];
    const github = {
      paginate: async () => [
        { number: 42, body: '- Depends on: adobe/da-nx#123', head: { sha: 'head-sha-42' } },
        { number: 43, body: 'Unrelated PR', head: { sha: 'head-sha-43' } },
      ],
      rest: {
        pulls: { list: () => {} },
        actions: {
          listWorkflowRuns: async ({ workflow_id: workflowId, head_sha: headSha }) => {
            assert.equal(workflowId, 'pr-dependencies.yml');
            assert.equal(headSha, 'head-sha-42');
            return { data: { workflow_runs: [{ id: 777 }, { id: 776 }] } };
          },
          reRunWorkflowFailedJobs: async ({ run_id: runId }) => {
            rerunRunIds.push(runId);
          },
        },
      },
    };
    const context = {
      eventName: 'repository_dispatch',
      repo: CURRENT_REPOSITORY,
      payload: { client_payload: { owner: 'adobe', repo: 'da-nx', number: 123 } },
    };

    await retriggerLocal({ core, github, context, env: {} });

    assert.deepEqual(rerunRunIds, [777]);
  });

  it('retriggers local dependent pull requests on push to main', async () => {
    const { core } = createCoreStub();
    const rerunRunIds = [];
    const github = {
      paginate: async () => [
        { number: 99, body: 'Depends on: #88', head: { sha: 'head-sha-99' } },
      ],
      rest: {
        pulls: { list: () => {} },
        repos: { listPullRequestsAssociatedWithCommit: async () => ({ data: [{ number: 88, merged_at: '2026-12-11T12:00:00Z' }] }) },
        actions: {
          listWorkflowRuns: async () => ({ data: { workflow_runs: [{ id: 901 }] } }),
          reRunWorkflowFailedJobs: async ({ run_id: runId }) => {
            rerunRunIds.push(runId);
          },
        },
      },
    };
    const context = {
      eventName: 'push',
      sha: 'merge-commit-sha',
      repo: CURRENT_REPOSITORY,
      payload: { commits: [{ id: 'merge-commit-sha' }] },
    };

    await retriggerLocal({ core, github, context, env: {} });

    assert.deepEqual(rerunRunIds, [901]);
  });
});

describe('dispatchMerged', () => {
  it('dispatches merged pull requests to target repositories excluding the current repo', async () => {
    const { core } = createCoreStub();
    const dispatched = [];
    const github = {
      rest: {
        repos: {
          listPullRequestsAssociatedWithCommit: async () => ({ data: [{ number: 88, merged_at: '2026-12-11T12:00:00Z' }] }),
          createDispatchEvent: async (params) => {
            dispatched.push(params);
          },
        },
      },
    };
    const context = {
      eventName: 'push',
      sha: 'merge-commit-sha',
      repo: CURRENT_REPOSITORY,
      payload: { commits: [{ id: 'merge-commit-sha' }] },
    };

    await dispatchMerged({
      core,
      github,
      context,
      env: { DISPATCH_REPOSITORIES: 'adobe/da-live\nadobe/da-nx\nadobe/da-collab' },
    });

    assert.deepEqual(dispatched, [
      {
        owner: 'adobe',
        repo: 'da-nx',
        event_type: DISPATCH_EVENT_TYPE,
        client_payload: { owner: 'adobe', repo: 'da-live', number: 88 },
      },
      {
        owner: 'adobe',
        repo: 'da-collab',
        event_type: DISPATCH_EVENT_TYPE,
        client_payload: { owner: 'adobe', repo: 'da-live', number: 88 },
      },
    ]);
  });

  it('logs a warning instead of failing when a dispatch call fails', async () => {
    const { core, calls } = createCoreStub();
    const github = {
      rest: {
        repos: {
          listPullRequestsAssociatedWithCommit: async () => ({ data: [{ number: 88, merged_at: '2026-12-11T12:00:00Z' }] }),
          createDispatchEvent: async () => { throw new Error('Resource not accessible'); },
        },
      },
    };
    const context = {
      eventName: 'push',
      sha: 'merge-commit-sha',
      repo: CURRENT_REPOSITORY,
      payload: { commits: [] },
    };

    await dispatchMerged({
      core,
      github,
      context,
      env: { DISPATCH_REPOSITORIES: 'adobe/da-nx' },
    });

    assert.equal(calls.warning.length, 1);
    assert.match(calls.warning[0], /adobe\/da-nx/);
  });
});
