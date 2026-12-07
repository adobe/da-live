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
      scanned.add(scan.scenario);
      (scan.knownIssues || []).forEach((key) => matched.add(key));
      if (!urls.includes(scan.href)) urls.push(scan.href);
      const page = urls.indexOf(scan.href) + 1;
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
          if (category === 'violations') row.failed += 1;
          else if (category === 'known') row.known += 1;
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
  // Judge an entry only if this run scanned a screen it applies to.
  knownIssues.filter((issue) => issue.scenarios.some((scenario) => scanned.has(scenario))
    && !matched.has(knownIssueKey(issue))).forEach((issue) => rows.push({
    status: 'UNMATCHED', check: knownIssueKey(issue), scope: 'Known issue', passed: 0, failed: 0, known: 0, review: 0, pages: '',
  }));
  rows.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
    || a.check.localeCompare(b.check) || a.scope.localeCompare(b.scope));
  return {
    rows,
    urls,
    scans,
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
