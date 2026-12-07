/*
 * Waits until the accessibility audit's origin serves the pushed commit, so the audit
 * never scans the previous deployment. AEM Code Sync deploys a push while the workflow
 * starts. Compares the JS and CSS the push changed: the preview serves those byte for
 * byte (HTML is rewritten on delivery).
 * Env: EXPECTED_SHA (commit the origin must serve), A11Y_BRANCH (see settings.js),
 * A11Y_SUMMARY_FILE (PR comment body if the deployment never arrives).
 * Exits 1 on timeout, so the audit does not run against stale code.
 */
import { execFileSync } from 'node:child_process';
import { realpathSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { getOrigin } from './helpers/settings.js';

const DEPLOYED_CODE = /^(blocks|scripts|styles|deps)\/.+\.(js|css)$/;

function git(args) {
  return execFileSync('git', args, { maxBuffer: 64 * 1024 * 1024 });
}

// The deployed JS/CSS files that HEAD changed against its first parent: the PR's
// changes for a pull request merge commit, the pushed commit for a push.
export function changedCode(sha) {
  return git(['diff', '--name-only', '--diff-filter=AMR', 'HEAD^1', 'HEAD']).toString()
    .split('\n')
    .filter((path) => DEPLOYED_CODE.test(path))
    .map((path) => {
      try {
        return { path, expected: git(['show', `${sha}:${path}`]) };
      } catch {
        return undefined; // Not on the pushed branch, only in the merge with its base.
      }
    })
    .filter(Boolean);
}

async function serves(origin, { path, expected }) {
  try {
    const response = await fetch(`${origin}/${path}?ck=${Date.now()}`, { cache: 'no-store' });
    return response.ok && Buffer.from(await response.arrayBuffer()).equals(expected);
  } catch {
    return false;
  }
}

// Resolves with the files still stale at the deadline; empty when all are deployed.
export async function waitForDeploy({ origin, files, timeoutMs, pollMs = 10 * 1000 }) {
  const deadline = Date.now() + timeoutMs;
  let pending = files;
  while (pending.length) {
    const served = await Promise.all(pending.map((file) => serves(origin, file)));
    pending = pending.filter((_, index) => !served[index]);
    if (!pending.length || Date.now() >= deadline) break;
    await delay(pollMs);
  }
  return pending.map(({ path }) => path);
}

export async function main({ env = process.env, timeoutMs = 5 * 60 * 1000 } = {}) {
  const { EXPECTED_SHA: sha, A11Y_SUMMARY_FILE: summaryFile } = env;
  const commit = sha.slice(0, 7);
  const files = changedCode(sha);
  if (!files.length) {
    console.log(`Commit ${commit} changes no deployed JS or CSS; nothing to wait for.`);
    return;
  }
  const origin = getOrigin(env);
  const stale = await waitForDeploy({ origin, files, timeoutMs });
  if (!stale.length) {
    console.log(`${origin} serves commit ${commit} (${files.length} JS/CSS files checked).`);
    return;
  }
  const message = `${origin} did not serve commit ${commit} within ${timeoutMs / 1000} seconds `
    + `(still stale: ${stale.slice(0, 5).join(', ')}${stale.length > 5 ? ', …' : ''}), so the audit did not run.`;
  console.log(`::error title=Accessibility audit::${message}`);
  if (summaryFile) {
    writeFileSync(summaryFile, `### Accessibility audit: not run\n\n${message} `
      + 'Re-run the workflow once AEM Code Sync has deployed the branch.');
  }
  process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  await main();
}
