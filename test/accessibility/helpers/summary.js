import { DEFAULT_VARIANT } from './settings.js';
import { knownIssueKey } from '../known-issues.js';

const STATUS_ORDER = {
  FAILED: 0,
  UNAVAILABLE: 1,
  UNMATCHED: 2,
  KNOWN: 3,
  'NEEDS REVIEW': 4,
  FLAKY: 5,
  PASSED: 6,
  SKIPPED: 7,
};

function testStatus(record) {
  if (record.status === 'skipped') return 'SKIPPED';
  if (record.outcome === 'flaky') return 'FLAKY';
  return record.status === (record.expectedStatus || 'passed') ? 'PASSED' : 'FAILED';
}

function ruleStatus(row) {
  if (row.failed) return 'FAILED';
  if (row.known) return 'KNOWN';
  if (row.review) return 'NEEDS REVIEW';
  return 'PASSED';
}

export function buildSummary(records, knownIssues = []) {
  const rules = new Map();
  const urls = [];
  const inapplicable = new Set();
  const scanned = new Set();
  const matched = new Set();
  const rows = [];
  const violations = [];
  let scans = 0;
  records.forEach((record) => {
    const status = testStatus(record);
    let testScope = 'Test journey';
    if (record.project === 'fixtures') testScope = 'Tooling test';
    else if (record.project === 'runner') testScope = 'Runner';
    rows.push({
      status,
      check: record.title,
      scope: testScope,
      passed: status === 'PASSED' ? 1 : 0,
      failed: status === 'FAILED' ? 1 : 0,
      known: 0,
      review: 0,
      pages: '',
    });
    // Synthetic fixture violations can be intentional. Never call them app failures.
    if (record.project === 'fixtures') return;
    (record.scans || []).forEach((scan) => {
      scans += 1;
      const variant = scan.variant || DEFAULT_VARIANT;
      scanned.add(`${scan.scenario}|${variant}`);
      (scan.knownIssues || []).forEach((key) => matched.add(key));
      // The same URL in another variant is a separate page, so findings point at it.
      const label = variant === DEFAULT_VARIANT ? scan.href : `${scan.href} (${variant})`;
      if (!urls.includes(label)) urls.push(label);
      const page = urls.indexOf(label) + 1;
      ['violations', 'known', 'incomplete', 'passes'].forEach((category) => {
        (scan.results[category] || []).forEach((finding) => {
          if (!rules.has(finding.id)) {
            const wcag = finding.tags?.some((tag) => /^wcag(?:2|21|22)(?:a|aa)$/.test(tag));
            let scope = 'Axe rule';
            if (wcag) scope = 'WCAG A/AA';
            else if (finding.tags?.includes('best-practice')) scope = 'Best practice';
            rules.set(finding.id, {
              check: finding.id,
              scope,
              passed: 0,
              failed: 0,
              known: 0,
              review: 0,
              pages: new Set(),
            });
          }
          const row = rules.get(finding.id);
          row.pages.add(page);
          if (category === 'violations') {
            row.failed += 1;
            violations.push({
              rule: finding.id,
              help: finding.help,
              helpUrl: finding.helpUrl,
              page,
              targets: (finding.nodes || []).map((node) => {
                const target = [node.target].flat(Infinity).join(' >>> ');
                return node.overLimit ? `${target} (${node.overLimit})` : target;
              }),
            });
          } else if (category === 'known') row.known += 1;
          else if (category === 'incomplete') row.review += 1;
          else row.passed += 1;
        });
      });
      (scan.results.inapplicable || []).forEach((finding) => inapplicable.add(finding.id));
    });
    (record.unavailable || []).forEach((name) => rows.push({
      status: 'UNAVAILABLE', check: name, scope: 'Scan evidence', passed: 0, failed: 0, known: 0, review: 0, pages: '',
    }));
  });
  rules.forEach((row) => rows.push({
    ...row,
    status: ruleStatus(row),
    pages: [...row.pages].sort((a, b) => a - b).join(', '),
  }));
  // Judge an entry only if this run scanned a screen and variant it applies to.
  const applies = (issue, key) => {
    const [scenario, variant] = key.split('|');
    return issue.scenarios.includes(scenario)
      && (!issue.variants || issue.variants.includes(variant));
  };
  knownIssues.filter((issue) => [...scanned].some((key) => applies(issue, key))
    && !matched.has(knownIssueKey(issue))).forEach((issue) => rows.push({
    status: 'UNMATCHED', check: knownIssueKey(issue), scope: 'Known issue', passed: 0, failed: 0, known: 0, review: 0, pages: '',
  }));
  rows.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
    || a.check.localeCompare(b.check) || a.scope.localeCompare(b.scope));
  return {
    rows,
    urls,
    scans,
    violations,
    inapplicable: [...inapplicable].filter((id) => !rules.has(id)).length,
  };
}

export function formatSummary(summary) {
  const headers = ['Status', 'Rule / check', 'Scope', 'Pass', 'Fail', 'Known', 'Review', 'Pages'];
  const clean = (value) => String(value ?? '').replace(/\p{Cc}/gu, ' ').slice(0, 85);
  const body = summary.rows.map((row) => [row.status, row.check, row.scope,
    row.passed, row.failed, row.known, row.review, row.pages].map(clean));
  const widths = headers.map((header, index) => Math.max(
    header.length,
    ...body.map((row) => row[index].length),
  ));
  const line = (values) => `| ${values.map((value, index) => value.padEnd(widths[index])).join(' | ')} |`;
  const border = `+-${widths.map((width) => '-'.repeat(width)).join('-+-')}-+`;
  const output = ['', 'Accessibility results — failures first', border, line(headers), border,
    ...body.map(line), border,
    'Pass/Fail/Known/Review counts for axe rules are scanned checkpoints; test rows are journey outcomes.',
    'KNOWN rules match known-issues.js and do not fail; UNMATCHED entries were not seen on a scanned screen: remove them once fixed.',
    `${summary.scans} application axe scan(s); ${summary.inapplicable} rule(s) never applicable (not counted as passes).`,
  ];
  summary.urls.forEach((href, index) => output.push(`Page ${index + 1}: ${href}`));
  if (!summary.scans) output.push('No application axe scans completed. This is not a passed application audit.');
  return output.join('\n');
}

const RULE_SCOPES = ['WCAG A/AA', 'Best practice', 'Axe rule'];
const MAX_VIOLATION_DETAILS = 25;

// Markdown for the pull request comment: the outcome first, then only what needs attention.
export function formatMarkdown(summary) {
  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const text = (value) => String(value ?? '').replace(/\p{Cc}/gu, ' ');
  const cell = (value) => text(value).replace(/\|/g, '\\|');
  const code = (value) => `\`${text(value).replace(/`/g, "'")}\``;
  const rules = summary.rows.filter((row) => RULE_SCOPES.includes(row.scope));
  const ruleCount = (predicate) => rules.filter(predicate).length;
  const failedRules = ruleCount((row) => row.failed);
  const failedJourneys = summary.rows
    .filter((row) => row.status === 'FAILED' && ['Test journey', 'Runner'].includes(row.scope)).length;

  let headline = 'no new violations';
  if (!summary.scans) headline = 'no scans completed';
  else if (failedRules) headline = `${plural(failedRules, 'rule')} with new violations`;
  const output = [`### Accessibility audit: ${headline}`, ''];
  if (failedJourneys && !failedRules) {
    output.push(`**${plural(failedJourneys, 'journey')} failed without new violations, so part of the audit did not run.** Check the run log.`, '');
  }
  output.push(`${plural(summary.scans, 'scan')} on ${plural(summary.urls.length, 'page')}: `
    + `${plural(ruleCount((row) => row.status === 'PASSED'), 'rule')} passed, `
    + `${ruleCount((row) => row.known)} with known issues, `
    + `${ruleCount((row) => row.review)} needing manual review. Findings never block merging.`);

  const attention = summary.rows.filter((row) => !['PASSED', 'SKIPPED'].includes(row.status));
  if (attention.length) {
    output.push('', '| Status | Rule / check | Scope | Fail | Known | Review | Pages |', '| --- | --- | --- | --- | --- | --- | --- |');
    attention.forEach((row) => output.push(`| ${[row.status, row.check, row.scope, row.failed,
      row.known, row.review, row.pages].map(cell).join(' | ')} |`));
  }
  if (summary.violations.length) {
    output.push('', '#### New violations', '');
    summary.violations.slice(0, MAX_VIOLATION_DETAILS).forEach((violation) => {
      const help = violation.helpUrl ? `[${text(violation.help || violation.rule)}](${violation.helpUrl})` : text(violation.help);
      output.push(`- **${text(violation.rule)}** on page ${violation.page}: ${help}. `
        + `Targets: ${violation.targets.map(code).join(', ') || 'none reported'}`);
    });
    const more = summary.violations.length - MAX_VIOLATION_DETAILS;
    if (more > 0) output.push(`- …and ${more} more in the report artifact.`);
  }
  if (summary.urls.length) {
    output.push('', 'Pages:', '', ...summary.urls.map((href, index) => `${index + 1}. ${text(href)}`));
  }
  return output.join('\n');
}
