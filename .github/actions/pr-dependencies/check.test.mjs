import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateDependencies,
  isRepositoryAllowed,
  parseDependencies,
  run,
} from './check.mjs'; // eslint-disable-line import/extensions -- Node ESM needs the extension

const CURRENT_REPOSITORY = { owner: 'adobe', repo: 'da-live' };

function createCoreStub() {
  const calls = { notice: [], error: [], failed: [], table: undefined, written: false };
  const summary = {
    addHeading: () => summary,
    addTable: (table) => {
      calls.table = table;
      return summary;
    },
    write: async () => { calls.written = true; },
  };
  return {
    calls,
    core: {
      info: () => {},
      notice: (message) => calls.notice.push(message),
      error: (message) => calls.error.push(message),
      setFailed: (message) => calls.failed.push(message),
      summary,
    },
  };
}

describe('parseDependencies', () => {
  it('parses full URLs, cross-repo shorthand, and same-repo shorthand', () => {
    const body = [
      '- Depends on: https://github.com/adobe/da-nx/pull/123',
      '* Depends on: adobe/da-collab#45',
      '- [ ] Depends on: #67',
      'Depends-On: https://github.com/adobe/da-nx/pull/89/files',
      'Depends on https://github.com/adobe/da-nx/pull/90',
    ].join('\n');

    const result = parseDependencies(body, CURRENT_REPOSITORY);

    assert.deepEqual(result.errors, []);
    assert.deepEqual(
      result.dependencies.map((dependency) => `${dependency.owner}/${dependency.repo}#${dependency.number}`),
      [
        'adobe/da-nx#123',
        'adobe/da-collab#45',
        'adobe/da-live#67',
        'adobe/da-nx#89',
        'adobe/da-nx#90',
      ],
    );
  });

  it('deduplicates repeated references regardless of format or casing', () => {
    const body = [
      'Depends on: https://github.com/Adobe/da-nx/pull/123',
      '- Depends on: adobe/da-nx#123',
    ].join('\n');

    const result = parseDependencies(body, CURRENT_REPOSITORY);

    assert.equal(result.dependencies.length, 1);
  });

  it('ignores code blocks, HTML comments, and ordinary prose without a colon', () => {
    const body = [
      '<!-- Depends on: https://github.com/adobe/da-nx/pull/1 -->',
      '```md',
      'Depends on: https://github.com/adobe/da-nx/pull/2',
      '```',
      'Depends on browser cache behavior.',
      'Depends on: adobe/da-nx#4',
    ].join('\n');

    const result = parseDependencies(body, CURRENT_REPOSITORY);

    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.dependencies.map((dependency) => dependency.number), [4]);
  });

  it('reports malformed declarations and issue URLs when a colon is present', () => {
    const body = [
      'Depends on: https://github.com/adobe/da-nx/issues/456',
      'Depends on: not-a-pr',
    ].join('\n');

    const result = parseDependencies(body, CURRENT_REPOSITORY);

    assert.equal(result.dependencies.length, 0);
    assert.equal(result.errors.length, 2);
  });
});

describe('isRepositoryAllowed', () => {
  it('defaults to the current owner when allowed-repositories is empty', () => {
    assert.equal(isRepositoryAllowed({ owner: 'adobe', repo: 'da-nx' }, '', CURRENT_REPOSITORY), true);
    assert.equal(isRepositoryAllowed({ owner: 'other', repo: 'da-nx' }, '', CURRENT_REPOSITORY), false);
  });

  it('matches exact repos, owner/* wildcards, and always allows the current repo', () => {
    const allowlist = 'adobe/da-nx\nadobe-rnd/*';

    assert.equal(isRepositoryAllowed({ owner: 'adobe', repo: 'da-live' }, allowlist, CURRENT_REPOSITORY), true);
    assert.equal(isRepositoryAllowed({ owner: 'adobe', repo: 'da-nx' }, allowlist, CURRENT_REPOSITORY), true);
    assert.equal(isRepositoryAllowed({ owner: 'adobe-rnd', repo: 'demo' }, allowlist, CURRENT_REPOSITORY), true);
    assert.equal(isRepositoryAllowed({ owner: 'adobe', repo: 'other' }, allowlist, CURRENT_REPOSITORY), false);
  });
});

describe('evaluateDependencies', () => {
  it('classifies merged, open, draft, closed, circular, self, and 404 dependencies', async () => {
    const responses = {
      'adobe/da-nx#1': { merged: true, state: 'closed', draft: false, body: '' },
      'adobe/da-nx#2': { merged: false, state: 'open', draft: false, body: '' },
      'adobe/da-nx#3': { merged: false, state: 'open', draft: true, body: '' },
      'adobe/da-nx#4': { merged: false, state: 'closed', draft: false, body: '' },
      'adobe/da-nx#5': { merged: false, state: 'open', draft: false, body: 'Depends on: adobe/da-live#100' },
    };
    const dependencies = [
      { owner: 'adobe', repo: 'da-nx', number: 1, url: 'https://github.com/adobe/da-nx/pull/1' },
      { owner: 'adobe', repo: 'da-nx', number: 2, url: 'https://github.com/adobe/da-nx/pull/2' },
      { owner: 'adobe', repo: 'da-nx', number: 3, url: 'https://github.com/adobe/da-nx/pull/3' },
      { owner: 'adobe', repo: 'da-nx', number: 4, url: 'https://github.com/adobe/da-nx/pull/4' },
      { owner: 'adobe', repo: 'da-nx', number: 5, url: 'https://github.com/adobe/da-nx/pull/5' },
      { owner: 'adobe', repo: 'da-nx', number: 6, url: 'https://github.com/adobe/da-nx/pull/6' },
      { owner: 'adobe', repo: 'da-live', number: 100, url: 'https://github.com/adobe/da-live/pull/100' },
    ];

    const results = await evaluateDependencies(
      dependencies,
      { ...CURRENT_REPOSITORY, number: 100 },
      async (dependency) => {
        const key = `${dependency.owner}/${dependency.repo}#${dependency.number}`;
        if (!responses[key]) {
          const error = new Error('Not Found');
          error.status = 404;
          throw error;
        }
        return responses[key];
      },
    );

    assert.deepEqual(
      results.map(({ number, label, blocked }) => ({ number, label, blocked })),
      [
        { number: 1, label: 'Merged', blocked: false },
        { number: 2, label: 'Open', blocked: true },
        { number: 3, label: 'Draft', blocked: true },
        { number: 4, label: 'Closed without merging', blocked: true },
        { number: 5, label: 'Circular dependency', blocked: true },
        { number: 6, label: 'PR not found, is an issue, or is inaccessible', blocked: true },
        { number: 100, label: 'A PR cannot depend on itself', blocked: true },
      ],
    );
  });
});

describe('run', () => {
  it('passes when no dependencies are declared', async () => {
    const { core, calls } = createCoreStub();
    const context = {
      repo: CURRENT_REPOSITORY,
      payload: { pull_request: { number: 10, body: 'Normal PR.' } },
    };

    await run({ core, github: {}, context, env: {} });

    assert.deepEqual(calls.failed, []);
    assert.deepEqual(calls.notice, ['No PR dependencies declared.']);
  });

  it('passes and writes summary when all dependencies are merged', async () => {
    const { core, calls } = createCoreStub();
    const context = {
      repo: CURRENT_REPOSITORY,
      payload: { pull_request: { number: 10, body: '- Depends on: adobe/da-nx#123' } },
    };
    const github = { rest: { pulls: { get: async () => ({ data: { merged: true, state: 'closed', draft: false, body: '' } }) } } };

    await run({ core, github, context, env: { ALLOWED_REPOSITORIES: 'adobe/da-nx' } });

    assert.equal(calls.written, true);
    assert.equal(calls.table[1][1].data, 'Merged');
    assert.deepEqual(calls.failed, []);
  });

  it('fails and writes summary when a dependency is not merged', async () => {
    const { core, calls } = createCoreStub();
    const context = {
      repo: CURRENT_REPOSITORY,
      payload: { pull_request: { number: 10, body: '- Depends on: adobe/da-nx#123' } },
    };
    const github = { rest: { pulls: { get: async () => ({ data: { merged: false, state: 'open', draft: true, body: '' } }) } } };

    await run({ core, github, context, env: { ALLOWED_REPOSITORIES: 'adobe/da-nx' } });

    assert.equal(calls.written, true);
    assert.equal(calls.table[1][1].data, 'Draft');
    assert.deepEqual(calls.failed, ['1 of 1 dependencies are not merged.']);
  });

  it('fails when a dependency repository is not allowed', async () => {
    const { core, calls } = createCoreStub();
    const context = {
      repo: CURRENT_REPOSITORY,
      payload: { pull_request: { number: 10, body: 'Depends on: https://github.com/other/repo/pull/1' } },
    };

    await run({ core, github: {}, context, env: { ALLOWED_REPOSITORIES: 'adobe/da-nx' } });

    assert.deepEqual(calls.failed, ['Unsupported repository: other/repo']);
  });
});
