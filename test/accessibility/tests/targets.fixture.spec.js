import { test, expect } from '@playwright/test';
import { validateTestUrls } from '../helpers/targets.js';
import { DEFAULT_PATHS, getLiveTargets, getOrigin } from '../helpers/settings.js';

const ORIGIN = 'https://branch--da-live--adobe.aem.live';
const CANVAS = `${ORIGIN}/canvas#/org/site/doc`;
const BROWSE = `${ORIGIN}/#/org/site`;
const EDITOR = `${ORIGIN}/edit#/org/site/doc`;
const SHEET = `${ORIGIN}/sheet#/org/site/data`;
const FORM = `${ORIGIN}/form#/org/site/doc`;
const SITES = `${ORIGIN}/`;

test('full URLs select their own supported scenarios', () => {
  const urls = [CANVAS, BROWSE, EDITOR, SHEET, FORM, SITES];
  const targets = validateTestUrls(urls);
  expect(targets.map((target) => target.href)).toEqual(urls);
  expect(targets.map((target) => target.scenario))
    .toEqual(['canvas', 'browse', 'editor', 'sheet', 'form', 'sites']);
});

test('requires at least one URL', () => {
  expect(() => validateTestUrls([])).toThrow(/at least one/);
});

test('rejects relative, external, credential-bearing, duplicate, and mixed-origin URLs', () => {
  for (const href of ['/canvas#/org/site/doc', '//da.live/canvas#/org/site/doc',
    'https://example.com/canvas#/org/site/doc', 'http://da.live/canvas#/org/site/doc',
    'https://user:password@da.live/canvas#/org/site/doc', 'ftp://localhost/canvas#/org/site/doc']) {
    expect(() => validateTestUrls([href])).toThrow();
  }
  expect(() => validateTestUrls([CANVAS, CANVAS])).toThrow(/duplicates/);
  expect(() => validateTestUrls([CANVAS, 'https://da.live/canvas#/org/site/doc'])).toThrow(/same origin/);
});

test('supports production and preview URLs but rejects unsafe/unsupported routes', () => {
  for (const href of ['https://da.live/canvas?nx=main#/org/site/doc',
    'https://da.page/edit#/org/site/doc', 'https://main--da-live--adobe.aem.page/#/org/site']) {
    expect(validateTestUrls([href])[0].href).toBe(href);
  }
  for (const href of ['http://localhost:3000/canvas#/org/site/doc', 'https://da.live:8443/#/org/site']) {
    expect(() => validateTestUrls([href])).toThrow(/approved/);
  }
  for (const href of [`${ORIGIN}/config#/org/site/doc`, `${ORIGIN}/canvas#/org/site`, `${ORIGIN}/#/org`,
    `${ORIGIN}/sheet#/org/site`]) {
    expect(() => validateTestUrls([href])).toThrow(/supported.*route/);
  }
});

test('derives the origin from the branch like the E2E suite', () => {
  expect(getOrigin({})).toBe('https://da.live');
  expect(getOrigin({ GITHUB_HEAD_REF: 'main', GITHUB_REPOSITORY_OWNER: 'fork' }))
    .toBe('https://main--da-live--fork.aem.live');
  expect(getOrigin({ GITHUB_HEAD_REF: 'feat/A11y_Tests' })).toBe('https://feat-a11y-tests--da-live--adobe.aem.live');
  expect(getOrigin({ GITHUB_HEAD_REF: 'ignored', A11Y_BRANCH: 'dispatch' }))
    .toBe('https://dispatch--da-live--adobe.aem.live');
});

test('defaults to the dedicated documents; A11Y_TEST_URLS replaces them', () => {
  const defaults = getLiveTargets({ GITHUB_HEAD_REF: 'branch' });
  expect(defaults.map((target) => target.href)).toEqual(DEFAULT_PATHS.map((path) => `${ORIGIN}${path}`));
  expect(defaults[0].scenario).toBe('canvas');
  const custom = getLiveTargets({ A11Y_TEST_URLS: ` ${CANVAS}\n${BROWSE} ` });
  expect(custom.map((target) => target.href)).toEqual([CANVAS, BROWSE]);
  expect(() => getLiveTargets({ A11Y_TEST_URLS: 'https://example.com/canvas#/org/site/doc' })).toThrow(/approved/);
});
