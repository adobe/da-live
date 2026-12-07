import { test, expect } from '@playwright/test';
import { scan, formatFindings, partitionViolations } from '../helpers/audit.js';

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
  const canvas = partitionViolations(violations, 'canvas', issues);
  expect(canvas.known).toEqual([{ id: 'color-contrast', nodes: [node('nx-toast', '.cta')] }]);
  expect(canvas.violations).toEqual([
    { id: 'color-contrast', nodes: [node('nx-nav', '.cta')] },
    { id: 'button-name', nodes: [node('nx-toast', 'button')] },
  ]);
  expect(canvas.matched).toEqual(['color-contrast: nx-toast']);
  // The same finding on a screen the entry does not cover is a new violation.
  const browse = partitionViolations(violations, 'browse', issues);
  expect(browse.known).toEqual([]);
  expect(browse.violations).toEqual(violations);
  expect(browse.matched).toEqual([]);
});
