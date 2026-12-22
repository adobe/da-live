import { test, expect } from '@playwright/test';
import { scan, checkReflow, formatFindings, partitionViolations } from '../helpers/audit.js';

test('detects an unnamed control in nested open shadow roots and preserves its target path', async ({ page, context }, testInfo) => {
  await context.route('**/*', (route) => route.abort());
  await page.setContent('<!doctype html><html lang="en"><title>Shadow fixture</title><main><h1>Fixture</h1><audit-outer></audit-outer></main></html>');
  await page.evaluate(() => {
    const outer = document.querySelector('audit-outer').attachShadow({ mode: 'open' });
    outer.innerHTML = '<audit-inner></audit-inner>';
    outer.querySelector('audit-inner').attachShadow({ mode: 'open' }).innerHTML = '<button style="width:40px;height:40px"></button>';
  });
  const broken = await scan({ page, testInfo, name: 'expected-shadow-violation' });
  const violation = broken.violations.find(({ id }) => id === 'button-name');
  expect(violation).toBeTruthy();
  expect(violation.nodes[0].target.flat(Infinity).join(' ')).toContain('audit-outer');
  expect(violation.nodes[0].target.flat(Infinity).join(' ')).toContain('audit-inner');
  expect(violation.nodes[0].target.flat(Infinity).join(' ')).toContain('button');
  const known = await scan({
    page,
    testInfo,
    name: 'known-shadow-violation',
    scenario: 'canvas',
    knownIssues: [{ rule: 'button-name', scenarios: ['canvas'], target: ['audit-outer', 'audit-inner'] }],
  });
  expect(known.violations.some(({ id }) => id === 'button-name')).toBe(false);
  expect(known.known.map(({ id }) => id)).toEqual(['button-name']);
  await page.getByRole('button').evaluate((element) => element.setAttribute('aria-label', 'Add item'));
  const fixed = await scan({ page, testInfo, name: 'named-shadow-control' });
  expect(fixed.violations).toEqual([]);
});

test('preserves actual violations separately from known issues and manual-review warnings', () => {
  const finding = {
    id: 'button-name',
    impact: 'serious',
    help: 'Name this control',
    helpUrl: 'https://example.com/rule',
    nodes: [{ target: [['outer-host', 'button']] }],
  };
  const findings = formatFindings({
    violations: [finding],
    known: [{ ...finding, id: 'region' }],
    incomplete: [{ ...finding, id: 'color-contrast' }],
  });
  expect(findings.map(({ status }) => status)).toEqual(['violation', 'known', 'needs-review']);
  expect(findings[2].target).toEqual([['outer-host', 'button']]);
});

test('known issues match rule, screen, and target-path prefix only', () => {
  const node = (...target) => ({ target: [target] });
  const violations = [
    { id: 'color-contrast', nodes: [node('nx-toast', '.cta'), node('nx-nav', '.cta')] },
    { id: 'button-name', nodes: [node('nx-toast', 'button')] },
  ];
  const issues = [{ rule: 'color-contrast', scenarios: ['canvas'], target: ['nx-toast'] }];
  const canvas = partitionViolations(violations, { scenario: 'canvas' }, issues);
  expect(canvas.known).toEqual([{ id: 'color-contrast', nodes: [node('nx-toast', '.cta')] }]);
  expect(canvas.violations).toEqual([
    { id: 'color-contrast', nodes: [node('nx-nav', '.cta')] },
    { id: 'button-name', nodes: [node('nx-toast', 'button')] },
  ]);
  expect(canvas.matched).toEqual(['color-contrast: nx-toast']);
  // The same finding on a screen the entry does not cover is a new violation.
  const browse = partitionViolations(violations, { scenario: 'browse' }, issues);
  expect(browse.known).toEqual([]);
  expect(browse.violations).toEqual(violations);
  expect(browse.matched).toEqual([]);
});

test('a known issue limited to variants applies only to those views', () => {
  const violations = [{ id: 'color-contrast', nodes: [{ target: [['nx-nav', '.cta']] }] }];
  const issue = { rule: 'color-contrast', scenarios: ['canvas'], target: ['nx-nav'] };
  const issues = [{ ...issue, variants: ['dark'] }];
  const dark = partitionViolations(violations, { scenario: 'canvas', variant: 'dark' }, issues);
  expect(dark.violations).toEqual([]);
  expect(dark.matched).toEqual(['color-contrast: nx-nav [dark]']);
  // The default light view and other variants still fail on the same element.
  for (const variant of [undefined, 'narrow']) {
    expect(partitionViolations(violations, { scenario: 'canvas', variant }, issues).violations)
      .toEqual(violations);
  }
});

test('a known issue that grows past its limit is reported as new again', () => {
  const node = (...target) => ({ target: [target] });
  const contrast = (count) => [{ id: 'color-contrast', nodes: Array.from({ length: count }, (_, i) => node('nx-toast', `.n${i}`)) }];
  const issue = { rule: 'color-contrast', scenarios: ['canvas'], target: ['nx-toast'] };
  const context = { scenario: 'canvas' };
  // Without maxNodes an entry covers one node per scan.
  expect(partitionViolations(contrast(1), context, [issue]).violations).toEqual([]);
  const grown = partitionViolations(contrast(2), context, [issue]);
  expect(grown.known).toEqual([]);
  expect(grown.violations[0].nodes.map((entry) => entry.overLimit))
    .toEqual(Array(2).fill('known issue over its limit: 2 matching nodes, limit 1'));
  expect(grown.matched).toEqual(['color-contrast: nx-toast']);
  const twoNodes = partitionViolations(contrast(2), context, [{ ...issue, maxNodes: 2 }]);
  expect(twoNodes.violations).toEqual([]);
  // Reflow is capped by page width, so a page that gets wider fails again.
  const reflow = (width) => [{ id: 'reflow-horizontal-scroll', nodes: [{ target: ['html'], width }] }];
  const wide = { rule: 'reflow-horizontal-scroll', scenarios: ['canvas'], target: ['html'], maxWidth: { canvas: 624 } };
  expect(partitionViolations(reflow(624), context, [wide]).violations).toEqual([]);
  expect(partitionViolations(reflow(700), context, [wide]).violations[0].nodes[0].overLimit)
    .toBe('known issue over its limit: 700px wide, limit 624px');
});

test('reflow check flags horizontal page scrolling at the current viewport only', async ({ page, context }) => {
  await context.route('**/*', (route) => route.abort());
  await page.setViewportSize({ width: 320, height: 640 });
  await page.setContent('<!doctype html><html lang="en"><body style="margin:0"><div style="width:300px">Fits</div></body></html>');
  expect(await checkReflow(page)).toMatchObject({ violations: [], passes: [{ id: 'reflow-horizontal-scroll' }] });
  // Inner scroll containers (editors, tables) are allowed; only the page itself counts.
  await page.setContent('<!doctype html><html lang="en"><body style="margin:0"><div style="overflow:auto;width:300px"><div style="width:900px">Wide</div></div></body></html>');
  expect((await checkReflow(page)).violations).toEqual([]);
  await page.setContent('<!doctype html><html lang="en"><body style="margin:0"><div style="width:600px">Too wide</div></body></html>');
  const { violations } = await checkReflow(page);
  expect(violations).toMatchObject([{
    id: 'reflow-horizontal-scroll',
    tags: ['wcag21aa', 'wcag1410'],
    nodes: [{ target: ['html'], failureSummary: 'The page is 600px wide in a 320px viewport.', width: 600 }],
  }]);
});
