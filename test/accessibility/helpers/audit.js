import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import KNOWN_ISSUES, { knownIssueKey } from '../known-issues.js';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const STATUS = { violations: 'violation', known: 'known', incomplete: 'needs-review' };

// Splits violations into new and known nodes. A known issue applies only on its
// own screens (`scenarios`); `matched` lists the entries seen, for UNMATCHED reports.
export function partitionViolations(violations, scenario, knownIssues = KNOWN_ISSUES) {
  const matched = new Set();
  const unknown = [];
  const known = [];
  violations.forEach((violation) => {
    const nodes = { unknown: [], known: [] };
    violation.nodes.forEach((node) => {
      const path = [node.target].flat(Infinity);
      const issue = knownIssues.find((entry) => entry.rule === violation.id
        && entry.scenarios.includes(scenario)
        && entry.target.every((selector, index) => path[index] === selector));
      if (issue) matched.add(knownIssueKey(issue));
      nodes[issue ? 'known' : 'unknown'].push(node);
    });
    if (nodes.unknown.length) unknown.push({ ...violation, nodes: nodes.unknown });
    if (nodes.known.length) known.push({ ...violation, nodes: nodes.known });
  });
  return { violations: unknown, known, matched: [...matched] };
}

export function formatFindings(results) {
  return Object.keys(STATUS).flatMap((category) => (results[category] || []).flatMap((finding) => (
    finding.nodes.map((node) => ({
      status: STATUS[category],
      rule: finding.id,
      impact: finding.impact,
      message: finding.help,
      helpUrl: finding.helpUrl,
      target: node.target,
      failureSummary: node.failureSummary,
    }))
  )));
}

export async function scan({ page, testInfo, name, scenario, knownIssues }) {
  const raw = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const { matched, ...partition } = partitionViolations(raw.violations, scenario, knownIssues);
  const results = { ...raw, ...partition };
  const findings = formatFindings(results);
  await testInfo.attach(`${name}.json`, {
    body: JSON.stringify({
      name, scenario, href: page.url(), knownIssues: matched, results, findings,
    }, null, 2),
    contentType: 'application/json',
  });
  console.info(`[accessibility] ${name}: ${results.violations.length} violated rules, `
    + `${results.known.length} known, ${results.incomplete.length} needing review`);
  const log = { violation: console.error, known: console.info, 'needs-review': console.warn };
  findings.forEach((finding) => {
    log[finding.status](`[${finding.status}] ${finding.rule} (${finding.impact}): ${finding.message}\n`
      + `  Target: ${JSON.stringify(finding.target)}\n  ${finding.helpUrl}`);
  });
  if (results.violations.length) {
    await testInfo.attach(`${name}.png`, { body: await page.screenshot(), contentType: 'image/png' });
  }
  return results;
}

export async function audit({ page, testInfo, name, scenario }) {
  const results = await scan({ page, testInfo, name, scenario });
  // Every new violation fails, regardless of impact. Known issues are reported, and
  // incomplete findings stay marked for manual review instead of becoming passes.
  expect.soft(results.violations, `Accessibility violations in "${name}"`).toEqual([]);
  return results;
}
