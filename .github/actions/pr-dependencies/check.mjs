const GITHUB_ORIGIN = 'https://github.com';
const HTTP_NOT_FOUND = 404;
const OWNER_WILDCARD_SUFFIX = '/*';

const OWNER_SEGMENT = '[A-Za-z0-9-]+';
const REPOSITORY_SEGMENT = '[A-Za-z0-9._-]+';

const DEPENDENCY_LINE_PATTERN = /^\s*(?:[-*]\s*(?:\[[ xX]\]\s*)?)?Depends[\s-]+on\b(.*)$/i;
const COLON_SEPARATOR_PATTERN = /^\s*:\s*/;
const WHITESPACE_PREFIX_PATTERN = /^\s+/;
const SAME_REPOSITORY_PATTERN = /^#(\d+)$/;
const CROSS_REPOSITORY_PATTERN = new RegExp(`^(${OWNER_SEGMENT})\\/(${REPOSITORY_SEGMENT})#(\\d+)$`);
const PULL_REQUEST_URL_PATTERN = new RegExp(
  `^https:\\/\\/github\\.com\\/(${OWNER_SEGMENT})\\/(${REPOSITORY_SEGMENT})\\/pull\\/(\\d+)(?:\\/(?:files|commits)?)?\\/?(?:#\\S+)?$`,
  'i',
);

const LINE_BREAK_PATTERN = /\r?\n/;
const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/g;
const FENCED_CODE_BLOCK_PATTERN = /```[\s\S]*?```/g;
const ALLOWLIST_SEPARATOR_PATTERN = /[\r\n,]+/;

function stripIgnoredMarkdown(body) {
  return body
    .replace(HTML_COMMENT_PATTERN, '')
    .replace(FENCED_CODE_BLOCK_PATTERN, '');
}

export function buildDependencyKey(dependency) {
  return `${dependency.owner}/${dependency.repo}#${dependency.number}`.toLowerCase();
}

function createDependency(owner, repo, rawNumber) {
  const number = Number(rawNumber);
  if (!Number.isInteger(number) || number <= 0) return undefined;

  return {
    owner,
    repo,
    number,
    url: `${GITHUB_ORIGIN}/${owner}/${repo}/pull/${number}`,
  };
}

function parseDependencyReference(referenceText, currentRepository) {
  const sameRepositoryMatch = referenceText.match(SAME_REPOSITORY_PATTERN);
  if (sameRepositoryMatch) {
    return createDependency(
      currentRepository.owner,
      currentRepository.repo,
      sameRepositoryMatch[1],
    );
  }

  const externalMatch = referenceText.match(CROSS_REPOSITORY_PATTERN)
    || referenceText.match(PULL_REQUEST_URL_PATTERN);
  if (!externalMatch) return undefined;

  const [, owner, repo, rawNumber] = externalMatch;
  return createDependency(owner, repo, rawNumber);
}

export function parseDependencies(body, currentRepository) {
  if (!body) return { dependencies: [], errors: [] };

  const uniqueDependencies = new Map();
  const errors = [];

  for (const line of stripIgnoredMarkdown(body).split(LINE_BREAK_PATTERN)) {
    const lineMatch = line.match(DEPENDENCY_LINE_PATTERN);
    if (lineMatch) {
      const [, remainder] = lineMatch;
      const hasColon = COLON_SEPARATOR_PATTERN.test(remainder);
      const hasWhitespacePrefix = WHITESPACE_PREFIX_PATTERN.test(remainder);

      if (hasColon || hasWhitespacePrefix) {
        const referenceText = hasColon
          ? remainder.replace(COLON_SEPARATOR_PATTERN, '').trim()
          : remainder.trim();
        const dependency = referenceText
          ? parseDependencyReference(referenceText, currentRepository)
          : undefined;

        if (dependency) {
          const key = buildDependencyKey(dependency);
          if (!uniqueDependencies.has(key)) uniqueDependencies.set(key, dependency);
        } else if (hasColon) {
          errors.push(`Invalid dependency declaration: ${line.trim()}`);
        }
      }
    }
  }

  return { dependencies: [...uniqueDependencies.values()], errors };
}

export function isRepositoryAllowed(dependency, allowedRepositoriesInput, currentRepository) {
  const dependencyFullName = `${dependency.owner}/${dependency.repo}`.toLowerCase();
  const currentFullName = `${currentRepository.owner}/${currentRepository.repo}`.toLowerCase();
  if (dependencyFullName === currentFullName) return true;

  const allowedPatterns = (allowedRepositoriesInput || '')
    .split(ALLOWLIST_SEPARATOR_PATTERN)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);

  if (allowedPatterns.length === 0) {
    return dependency.owner.toLowerCase() === currentRepository.owner.toLowerCase();
  }

  const dependencyOwner = dependency.owner.toLowerCase();
  return allowedPatterns.some((pattern) => (
    pattern.endsWith(OWNER_WILDCARD_SUFFIX)
      ? dependencyOwner === pattern.slice(0, -OWNER_WILDCARD_SUFFIX.length)
      : pattern === dependencyFullName
  ));
}

function classifyPullRequestStatus(pullRequest, isCircular) {
  if (isCircular) return { label: 'Circular dependency', blocked: true };
  if (pullRequest.merged) return { label: 'Merged', blocked: false };
  if (pullRequest.state === 'closed') return { label: 'Closed without merging', blocked: true };
  if (pullRequest.draft) return { label: 'Draft', blocked: true };
  return { label: 'Open', blocked: true };
}

async function evaluateDependency(dependency, currentPullRequestKey, fetchPullRequest) {
  if (buildDependencyKey(dependency) === currentPullRequestKey) {
    return { ...dependency, label: 'A PR cannot depend on itself', blocked: true };
  }

  try {
    const pullRequest = await fetchPullRequest(dependency);
    const upstreamDependencies = parseDependencies(pullRequest.body || '', dependency).dependencies;
    const isCircular = upstreamDependencies.some(
      (upstreamDependency) => buildDependencyKey(upstreamDependency) === currentPullRequestKey,
    );
    return { ...dependency, ...classifyPullRequestStatus(pullRequest, isCircular) };
  } catch (error) {
    const label = error?.status === HTTP_NOT_FOUND
      ? 'PR not found, is an issue, or is inaccessible'
      : `GitHub API error (${error?.status || 'unknown'})`;
    return { ...dependency, label, blocked: true };
  }
}

export async function evaluateDependencies(dependencies, currentPullRequest, fetchPullRequest) {
  const currentPullRequestKey = buildDependencyKey(currentPullRequest);

  return Promise.all(
    dependencies.map((dependency) => evaluateDependency(
      dependency,
      currentPullRequestKey,
      fetchPullRequest,
    )),
  );
}

async function reportResults(core, results) {
  results.forEach((result) => {
    if (result.blocked) core.error(`✗ ${result.url}: ${result.label}`);
    else core.info(`✓ ${result.url} (${result.label})`);
  });

  await core.summary
    .addHeading('PR Dependencies')
    .addTable([
      [{ data: 'Dependency', header: true }, { data: 'Status', header: true }],
      ...results.map((result) => [
        { data: `<a href="${result.url}">${result.owner}/${result.repo}#${result.number}</a>`, header: false },
        { data: result.label, header: false },
      ]),
    ])
    .write();
}

export async function run({ core, github, context, env = process.env }) {
  const pullRequest = context.payload?.pull_request;
  if (!pullRequest) {
    core.setFailed('This action must run on a pull_request event.');
    return;
  }

  const currentRepository = context.repo;
  const { dependencies, errors } = parseDependencies(pullRequest.body || '', currentRepository);

  if (errors.length > 0) {
    errors.forEach((message) => core.error(message));
    core.setFailed(errors[0]);
    return;
  }

  const disallowedDependencies = dependencies.filter(
    (dependency) => !isRepositoryAllowed(dependency, env.ALLOWED_REPOSITORIES, currentRepository),
  );
  if (disallowedDependencies.length > 0) {
    disallowedDependencies.forEach((dependency) => {
      core.error(`Unsupported repository: ${dependency.owner}/${dependency.repo}`);
    });
    const [firstDisallowed] = disallowedDependencies;
    core.setFailed(`Unsupported repository: ${firstDisallowed.owner}/${firstDisallowed.repo}`);
    return;
  }

  if (dependencies.length === 0) {
    core.notice('No PR dependencies declared.');
    return;
  }

  const results = await evaluateDependencies(
    dependencies,
    { ...currentRepository, number: pullRequest.number },
    async ({ owner, repo, number }) => {
      const { data } = await github.rest.pulls.get({ owner, repo, pull_number: number });
      return data;
    },
  );

  await reportResults(core, results);

  const blockers = results.filter((result) => result.blocked);
  if (blockers.length > 0) {
    core.setFailed(`${blockers.length} of ${results.length} dependencies are not merged.`);
  } else {
    core.notice('All dependencies are merged.');
  }
}
