import { mkdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { buildSummary, formatMarkdown, formatSummary } from '../helpers/summary.js';
import { knownIssueKey } from '../known-issues.js';
import SummaryReporter from '../summary-reporter.js';

const rule = (id, tags = ['wcag2aa']) => ({ id, tags });
const scan = (results, href = 'https://da.live/canvas#/org/site/doc') => ({
  name: 'fixture scan',
  scenario: 'canvas',
  href,
  results,
});
const record = (scans, status = 'passed') => ({
  title: 'Canvas journey',
  project: 'application',
  status,
  scans,
});

test('aggregates applicable rules across checkpoints and puts every failure first', () => {
  const summary = buildSummary([record([
    scan({
      violations: [rule('contrast')],
      passes: [rule('button-name')],
      incomplete: [rule('review')],
      inapplicable: [rule('unused'), rule('button-name')],
    }),
    scan({ passes: [rule('contrast'), rule('button-name')] }),
  ], 'failed')]);
  expect(summary.rows.slice(0, 2).every((row) => row.status === 'FAILED')).toBe(true);
  expect(summary.rows.find((row) => row.check === 'contrast')).toMatchObject({ passed: 1, failed: 1 });
  expect(summary.rows.find((row) => row.check === 'button-name')).toMatchObject({ passed: 2, failed: 0 });
  expect(summary.rows.find((row) => row.check === 'review').status).toBe('NEEDS REVIEW');
  expect(summary.rows.some((row) => row.check === 'unused')).toBe(false);
  expect(summary.inapplicable).toBe(1);
});

test('distinguishes supplementary best practices and identifies scanned pages and variants', () => {
  const summary = buildSummary([record([
    scan({ violations: [rule('region', ['best-practice'])] }),
    scan({ passes: [rule('region', ['best-practice'])] }, 'https://da.live/#/org/site'),
    { ...scan({ passes: [rule('region', ['best-practice'])] }), variant: 'dark' },
  ])]);
  expect(summary.rows.find((row) => row.check === 'region'))
    .toMatchObject({ scope: 'Best practice', status: 'FAILED', pages: '1, 2, 3' });
  expect(formatSummary(summary)).toContain('Page 2: https://da.live/#/org/site');
  expect(formatSummary(summary)).toContain('Page 3: https://da.live/canvas#/org/site/doc (dark)');
});

test('never counts synthetic fixture violations or absent scan evidence as application passes', () => {
  const summary = buildSummary([{ ...record([scan({ violations: [rule('intentional')] })]), project: 'fixtures' }]);
  expect(summary.rows).toHaveLength(1);
  expect(summary.rows[0].status).toBe('PASSED');
  expect(summary.scans).toBe(0);
  expect(formatSummary(summary)).toContain('No application axe scans completed');
  const missing = buildSummary([{ ...record([]), unavailable: ['scan.json'] }]);
  expect(missing.rows[0].status).toBe('UNAVAILABLE');
});

test('reports known issues separately from failures and passes', () => {
  const summary = buildSummary([record([
    scan({ known: [rule('region', ['best-practice'])], passes: [rule('button-name')] }),
    scan({ known: [rule('region', ['best-practice'])], violations: [rule('contrast')] }),
  ])]);
  expect(summary.rows.map((row) => [row.check, row.status])).toEqual([
    ['contrast', 'FAILED'],
    ['region', 'KNOWN'],
    ['button-name', 'PASSED'],
    ['Canvas journey', 'PASSED'],
  ]);
  expect(summary.rows.find((row) => row.check === 'region')).toMatchObject({ known: 2, failed: 0 });
});

test('flags known issues that matched nothing on a scanned screen they apply to', () => {
  const issue = (id, scenarios) => ({ rule: id, scenarios, target: ['html'] });
  const seen = issue('html-has-lang', ['canvas', 'browse']);
  const fixed = issue('page-has-heading-one', ['canvas']);
  const unscanned = issue('region', ['browse']);
  const darkOnly = { ...issue('color-contrast', ['canvas']), variants: ['dark'] };
  const summary = buildSummary([record([
    { ...scan({ known: [rule('html-has-lang')] }), knownIssues: [knownIssueKey(seen)] },
  ])], [seen, fixed, unscanned, darkOnly]);
  // No dark scan ran, so the dark-only entry cannot be judged.
  expect(summary.rows.filter((row) => row.status === 'UNMATCHED').map((row) => row.check))
    .toEqual([knownIssueKey(fixed)]);
  expect(summary.rows[0]).toMatchObject({ status: 'UNMATCHED', scope: 'Known issue' });
});

test('keeps skipped and flaky outcomes distinct from passing checks', () => {
  const summary = buildSummary([
    record([], 'skipped'), { ...record([]), title: 'Retried journey', outcome: 'flaky' },
  ]);
  expect(summary.rows.map((row) => row.status)).toEqual(['FLAKY', 'SKIPPED']);
});

test('formats a deterministic failure-first table without terminal control characters', () => {
  const summary = buildSummary([record([scan({
    violations: [rule('bad\u001b')],
    passes: [rule('good')],
  })])]);
  const output = formatSummary(summary);
  expect(output.indexOf('FAILED')).toBeLessThan(output.indexOf('PASSED'));
  expect(output).toContain('| Status');
  expect(output).toContain('not counted as passes');
  expect(output).not.toContain('\u001b');
});

test('pull request markdown leads with the outcome and lists only rows needing attention', () => {
  const violation = {
    ...rule('button-name'),
    help: 'Buttons must have discernible text',
    helpUrl: 'https://dequeuniversity.com/rules/axe/4.14/button-name',
    nodes: [{ target: [['nx-nav', 'button']] }, { target: ['html'], overLimit: 'known issue over its limit: 2 matching nodes, limit 1' }],
  };
  const markdown = formatMarkdown(buildSummary([{
    ...record([scan({
      violations: [violation],
      known: [rule('region', ['best-practice'])],
      incomplete: [rule('region', ['best-practice'])],
      passes: [rule('image-alt')],
    })], 'failed'),
    title: 'Canvas | toolbar',
  }]));
  expect(markdown.split('\n')[0]).toBe('### Accessibility audit: 1 rule with new violations');
  // A known rule with review findings still counts as needing manual review.
  expect(markdown).toContain('1 rule passed, 1 with known issues, 1 needing manual review');
  expect(markdown).toContain('| FAILED | button-name | WCAG A/AA | 1 | 0 | 0 | 1 |');
  expect(markdown).toContain('| KNOWN | region | Best practice |');
  expect(markdown).toContain('| FAILED | Canvas \\| toolbar | Test journey |');
  expect(markdown).not.toContain('image-alt');
  expect(markdown).toContain('- **button-name** on page 1: [Buttons must have discernible text]'
    + '(https://dequeuniversity.com/rules/axe/4.14/button-name). Targets: `nx-nav >>> button`, '
    + '`html (known issue over its limit: 2 matching nodes, limit 1)`');
  expect(markdown).not.toContain('part of the audit did not run');
});

test('pull request markdown separates broken journeys and missing scans from clean results', () => {
  const broken = formatMarkdown(buildSummary([record([scan({ passes: [rule('image-alt')] })], 'failed')]));
  expect(broken.split('\n')[0]).toBe('### Accessibility audit: no new violations');
  expect(broken).toContain('1 journey failed without new violations, so part of the audit did not run');
  const empty = formatMarkdown(buildSummary([record([], 'failed')]));
  expect(empty.split('\n')[0]).toBe('### Accessibility audit: no scans completed');
});

test('reporter uses only the final attempt and handles body and file attachments', async () => {
  const reporter = new SummaryReporter();
  const testCase = {
    id: 'retry',
    title: 'Journey',
    expectedStatus: 'passed',
    parent: { title: '', project: () => ({ name: 'application' }) },
    outcome: () => 'flaky',
  };
  reporter.onTestEnd(testCase, { status: 'failed', attachments: [] });
  const info = test.info();
  await mkdir(info.outputDir, { recursive: true });
  const path = info.outputPath('scan.json');
  const data = scan({ violations: [], incomplete: [], passes: [rule('button-name')], inapplicable: [] });
  await writeFile(path, JSON.stringify(data));
  const invalidSchema = scan({ violations: [{}], incomplete: [], passes: [], inapplicable: [] });
  const result = {
    status: 'passed',
    attachments: [
      { name: 'file.json', contentType: 'application/json', path },
      { name: 'body.json', contentType: 'application/json', body: Buffer.from(JSON.stringify(data)) },
      { name: 'broken.json', contentType: 'application/json', body: Buffer.from('invalid-json') },
      { name: 'schema.json', contentType: 'application/json', body: Buffer.from(JSON.stringify(invalidSchema)) },
    ],
  };
  reporter.onTestEnd(testCase, result);
  expect(reporter.results.size).toBe(1);
  expect(reporter.results.get('retry').result).toBe(result);
  const summary = reporter.getSummary();
  expect(summary.scans).toBe(2);
  expect(summary.rows.find((row) => row.check === 'button-name').passed).toBe(2);
  expect(summary.rows.find((row) => row.check === 'broken.json').status).toBe('UNAVAILABLE');
  expect(summary.rows.find((row) => row.check === 'schema.json').status).toBe('UNAVAILABLE');
  expect(summary.rows.find((row) => row.check === 'Journey').status).toBe('FLAKY');
  reporter.onError({ message: 'Global runner failure\nextra details' });
  expect(reporter.getSummary().rows[0].status).toBe('FAILED');
  expect(reporter.getSummary().rows[0].scope).toBe('Runner');
});

test('real Playwright reporter prints a rule/journey table at completion without opening a browser', async () => {
  const info = test.info();
  await mkdir(info.outputDir, { recursive: true });
  const config = info.outputPath('summary.config.mjs');
  const spec = info.outputPath('summary.spec.mjs');
  const reporterHref = new URL('../summary-reporter.js', import.meta.url).href;
  const data = scan({
    violations: [rule('contrast')],
    passes: [rule('button-name')],
    incomplete: [rule('manual')],
    inapplicable: [rule('unused')],
  });
  await writeFile(config, `export default {
    testDir: ${JSON.stringify(info.outputDir)}, testMatch: '**/summary.spec.mjs',
    reporter: [[${JSON.stringify(fileURLToPath(reporterHref))}]],
    projects: [{ name: 'application' }], outputDir: ${JSON.stringify(info.outputPath('results'))}
  };`);
  await writeFile(spec, `import { test, expect } from ${JSON.stringify(import.meta.resolve('@playwright/test'))};
    test('Synthetic journey', async () => {
      await test.info().attach('scan.json', { body: JSON.stringify(${JSON.stringify(data)}), contentType: 'application/json' });
      expect(false).toBe(true);
    });`);
  const cli = fileURLToPath(import.meta.resolve('@playwright/test/cli'));
  const result = spawnSync(process.execPath, [cli, 'test', '--config', config], {
    encoding: 'utf8',
    timeout: 30000,
  });
  expect(result.status, result.stderr).toBe(1);
  expect(result.stdout).toContain('Accessibility results — failures first');
  expect(result.stdout).toContain('contrast');
  expect(result.stdout).toContain('button-name');
  expect(result.stdout).toContain('NEEDS REVIEW');
  expect(result.stdout.indexOf('FAILED')).toBeLessThan(result.stdout.indexOf('PASSED'));
  expect(result.stdout).toContain('1 application axe scan(s); 1 rule(s) never applicable');
});
