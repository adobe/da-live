import { buildDependencyKey, parseDependencies } from './check.mjs'; // eslint-disable-line import/extensions -- Node ESM needs the extension

export const DISPATCH_EVENT_TYPE = 'pr-dependency-merged';

const DEFAULT_WORKFLOW_FILE = 'pr-dependencies.yml';
const REPOSITORY_LIST_SEPARATOR = /[\r\n,]+/;
const REPOSITORY_NAME_PATTERN = /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/;
const WORKFLOW_FILE_PATTERN = /\/\.github\/workflows\/([^@]+)@/;
const MAX_PULL_REQUESTS_PER_PAGE = 100;
const MAX_WORKFLOW_RUNS_PER_PAGE = 10;

export function parseRepositoryList(rawRepositories) {
  if (!rawRepositories) return [];

  return rawRepositories
    .split(REPOSITORY_LIST_SEPARATOR)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const match = entry.match(REPOSITORY_NAME_PATTERN);
      if (!match) return undefined;
      return { owner: match[1], repo: match[2] };
    })
    .filter(Boolean);
}

export function resolveWorkflowFile(workflowRef) {
  const match = (workflowRef || '').match(WORKFLOW_FILE_PATTERN);
  return match ? match[1] : DEFAULT_WORKFLOW_FILE;
}

export function findDependentPullRequests(openPullRequests, mergedPullRequests, currentRepository) {
  const mergedKeys = new Set(mergedPullRequests.map(buildDependencyKey));
  if (mergedKeys.size === 0) return [];

  return openPullRequests.filter((pullRequest) => {
    const { dependencies } = parseDependencies(pullRequest.body || '', currentRepository);
    return dependencies.some((dependency) => mergedKeys.has(buildDependencyKey(dependency)));
  });
}

async function resolveMergedPullRequests(github, context) {
  if (context.eventName === 'repository_dispatch') {
    const payload = context.payload?.client_payload;
    const number = Number(payload?.number);
    if (!payload?.owner || !payload?.repo || !Number.isInteger(number) || number <= 0) {
      return [];
    }
    return [{ owner: payload.owner, repo: payload.repo, number }];
  }

  if (context.eventName === 'push') {
    const { owner, repo } = context.repo;
    const commitShas = [...new Set([
      context.sha,
      ...(context.payload?.commits || []).map((commit) => commit.id),
    ].filter(Boolean))];

    const associated = await Promise.all(
      commitShas.map(async (commitSha) => {
        const { data } = await github.rest.repos.listPullRequestsAssociatedWithCommit({
          owner,
          repo,
          commit_sha: commitSha,
        });
        return data;
      }),
    );

    const uniqueMerged = new Map();
    associated.flat().forEach((pullRequest) => {
      if (pullRequest.merged_at) {
        const entry = { owner, repo, number: pullRequest.number };
        uniqueMerged.set(buildDependencyKey(entry), entry);
      }
    });
    return [...uniqueMerged.values()];
  }

  return [];
}

export async function retriggerLocal({ core, github, context, env = process.env }) {
  const mergedPullRequests = await resolveMergedPullRequests(github, context);
  if (mergedPullRequests.length === 0) {
    core.info('No merged pull requests to process.');
    return;
  }

  const currentRepository = context.repo;
  const workflowFile = resolveWorkflowFile(env.GITHUB_WORKFLOW_REF);
  const openPullRequests = await github.paginate(github.rest.pulls.list, {
    owner: currentRepository.owner,
    repo: currentRepository.repo,
    state: 'open',
    per_page: MAX_PULL_REQUESTS_PER_PAGE,
  });

  const dependentPullRequests = findDependentPullRequests(
    openPullRequests,
    mergedPullRequests,
    currentRepository,
  );

  if (dependentPullRequests.length === 0) {
    core.info('No open pull requests depend on the merged pull request.');
    return;
  }

  for (const pullRequest of dependentPullRequests) {
    try {
      const { data } = await github.rest.actions.listWorkflowRuns({
        owner: currentRepository.owner,
        repo: currentRepository.repo,
        workflow_id: workflowFile,
        head_sha: pullRequest.head.sha,
        event: 'pull_request',
        status: 'failure',
        per_page: MAX_WORKFLOW_RUNS_PER_PAGE,
      });

      const [latestFailedRun] = data.workflow_runs || [];
      if (latestFailedRun) {
        await github.rest.actions.reRunWorkflowFailedJobs({
          owner: currentRepository.owner,
          repo: currentRepository.repo,
          run_id: latestFailedRun.id,
        });
        core.info(`Retriggered workflow run ${latestFailedRun.id} for PR #${pullRequest.number}.`);
      } else {
        core.info(`No failed dependency check run found for PR #${pullRequest.number}.`);
      }
    } catch (error) {
      core.warning(`Could not retrigger PR #${pullRequest.number}: ${error.message}`);
    }
  }
}

export async function dispatchMerged({ core, github, context, env = process.env }) {
  const mergedPullRequests = await resolveMergedPullRequests(github, context);
  if (mergedPullRequests.length === 0) {
    core.info('No merged pull requests to dispatch.');
    return;
  }

  const currentRepository = context.repo;
  const currentKey = `${currentRepository.owner}/${currentRepository.repo}`.toLowerCase();
  const targets = parseRepositoryList(env.DISPATCH_REPOSITORIES).filter(
    (target) => `${target.owner}/${target.repo}`.toLowerCase() !== currentKey,
  );

  for (const target of targets) {
    for (const mergedPullRequest of mergedPullRequests) {
      try {
        await github.rest.repos.createDispatchEvent({
          owner: target.owner,
          repo: target.repo,
          event_type: DISPATCH_EVENT_TYPE,
          client_payload: mergedPullRequest,
        });
        core.info(
          `Dispatched ${DISPATCH_EVENT_TYPE} for ${mergedPullRequest.owner}/${mergedPullRequest.repo}#${mergedPullRequest.number} to ${target.owner}/${target.repo}.`,
        );
      } catch (error) {
        core.warning(`Could not dispatch to ${target.owner}/${target.repo}: ${error.message}`);
      }
    }
  }
}
