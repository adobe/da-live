import { fileURLToPath } from 'node:url';
import { validateTestUrls } from './targets.js';

export const authFile = fileURLToPath(new URL('../.auth/user.json', import.meta.url));

// Dedicated documents for this suite. Tests only read them; see document-guard.js.
// Append new targets: ids (`canvas-1`) follow this order, and known issues use scenarios.
export const DEFAULT_PATHS = [
  '/canvas#/da-testautomation/ew-a11y-test/a11y-general',
  '/edit#/da-testautomation/ew-a11y-test/a11y-general',
  '/#/da-testautomation/ew-a11y-test',
  '/canvas#/da-testautomation/ew-a11y-test/a11y-rich',
  '/sheet#/da-testautomation/ew-a11y-test/a11y-sheet',
  '/form#/da-testautomation/ew-a11y-test/a11y-form',
  '/',
];

// The sites list shows recent sites from the browser's storage; a fresh browser has
// none, so the audit lists this site as recent before opening it.
export const RECENT_SITE = 'da-testautomation/ew-a11y-test';

// Every target is scanned in the default light desktop view, and again in each variant.
// `narrow` is 320 CSS px wide: WCAG 1.4.10 reflow, equivalent to 1280 px at 400% zoom.
export const DEFAULT_VARIANT = 'default';
export const VARIANTS = {
  dark: { use: { colorScheme: 'dark' } },
  narrow: { use: { viewport: { width: 320, height: 640 } }, reflow: true },
};

// Mirrors test/e2e/utils/env.js: a PR branch is audited on its AEM preview.
export function getOrigin(env = process.env) {
  if (env.A11Y_ORIGIN) return env.A11Y_ORIGIN.replace(/\/+$/, '');
  const branch = env.A11Y_BRANCH || env.GITHUB_HEAD_REF || 'main';
  const owner = (env.GITHUB_REPOSITORY_OWNER || 'adobe').toLowerCase();
  if (branch === 'local') return 'http://localhost:3000';
  if (branch === 'local-https') return 'https://localhost';
  if (branch === 'main' && owner === 'adobe') return 'https://da.live';
  const host = branch.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `https://${host}--da-live--${owner}.aem.live`;
}

export function getLiveSettings(env = process.env) {
  const urls = env.A11Y_TEST_URLS
    ? env.A11Y_TEST_URLS.split(/\s+/).filter(Boolean)
    : DEFAULT_PATHS.map((path) => `${getOrigin(env)}${path}`);
  const targets = validateTestUrls(urls);
  return { origin: new URL(targets[0].href).origin, targets };
}
