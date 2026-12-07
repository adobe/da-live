import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import KNOWN_ISSUES, { knownIssueKey } from '../known-issues.js';
import { DEFAULT_VARIANT } from './settings.js';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const STATUS = { violations: 'violation', known: 'known', incomplete: 'needs-review' };

// axe has no reflow rule; this reports page-level horizontal scrolling in its result shape.
const REFLOW_RULE = {
  id: 'reflow-horizontal-scroll',
  impact: 'serious',
  tags: ['wcag21aa', 'wcag1410'],
  help: 'Page must reflow without horizontal scrolling at 320 CSS pixels',
  helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/reflow.html',
};

export async function checkReflow(page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  if (scrollWidth <= clientWidth) return { violations: [], passes: [{ ...REFLOW_RULE, nodes: [{ target: ['html'] }] }] };
  const failureSummary = `The page is ${scrollWidth}px wide in a ${clientWidth}px viewport.`;
  const node = { target: ['html'], failureSummary, width: scrollWidth };
  return { violations: [{ ...REFLOW_RULE, nodes: [node] }], passes: [] };
}

// Splits violations into new and known nodes. A known issue applies only on its own
// screens (`scenarios`) and views (`variants`, when set); `matched` lists the entries
// seen, for UNMATCHED reports. An entry also caps how bad the issue may get: at most
// `maxNodes` matching nodes per scan (default 1) and, for reflow, a page no wider
// than `maxWidth`. Past a cap, the entry's nodes are new violations again, marked
// with `overLimit`, so a known issue that grows is not hidden.
export function partitionViolations(
  violations,
  { scenario, variant = DEFAULT_VARIANT },
  knownIssues = KNOWN_ISSUES,
) {
  const issueFor = (rule, node) => {
    const path = [node.target].flat(Infinity);
    return knownIssues.find((entry) => entry.rule === rule
      && entry.scenarios.includes(scenario)
      && (!entry.variants || entry.variants.includes(variant))
      && entry.target.every((selector, index) => path[index] === selector));
  };
  const issues = violations.map((violation) => violation.nodes
    .map((node) => issueFor(violation.id, node)));
  const counts = new Map();
  issues.flat().filter(Boolean).forEach((issue) => counts.set(issue, (counts.get(issue) || 0) + 1));
  const overLimit = (issue, node) => {
    const count = counts.get(issue);
    const maxNodes = issue.maxNodes ?? 1;
    if (count > maxNodes) return `${count} matching nodes, limit ${maxNodes}`;
    const maxWidth = issue.maxWidth?.[scenario];
    if (maxWidth && node.width > maxWidth) return `${node.width}px wide, limit ${maxWidth}px`;
    return '';
  };
  const matched = new Set();
  const unknown = [];
  const known = [];
  violations.forEach((violation, index) => {
    const nodes = { unknown: [], known: [] };
    violation.nodes.forEach((node, nodeIndex) => {
      const issue = issues[index][nodeIndex];
      if (!issue) {
        nodes.unknown.push(node);
        return;
      }
      matched.add(knownIssueKey(issue));
      const exceeded = overLimit(issue, node);
      if (exceeded) nodes.unknown.push({ ...node, overLimit: `known issue over its limit: ${exceeded}` });
      else nodes.known.push(node);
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
      overLimit: node.overLimit,
    }))
  )));
}

export async function scan({
  page, testInfo, name, scenario, variant, reflow = false, knownIssues,
}) {
  const raw = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  if (reflow) {
    const result = await checkReflow(page);
    raw.violations.push(...result.violations);
    raw.passes.push(...result.passes);
  }
  const context = { scenario, variant };
  const { matched, ...partition } = partitionViolations(raw.violations, context, knownIssues);
  const results = { ...raw, ...partition };
  const findings = formatFindings(results);
  await testInfo.attach(`${name}.json`, {
    body: JSON.stringify({
      name, scenario, variant, href: page.url(), knownIssues: matched, results, findings,
    }, null, 2),
    contentType: 'application/json',
  });
  console.info(`[accessibility] ${name}: ${results.violations.length} violated rules, `
    + `${results.known.length} known, ${results.incomplete.length} needing review`);
  const log = { violation: console.error, known: console.info, 'needs-review': console.warn };
  findings.forEach((finding) => {
    log[finding.status](`[${finding.status}] ${finding.rule} (${finding.impact}): ${finding.message}\n`
      + `  Target: ${JSON.stringify(finding.target)}\n`
      + `${finding.overLimit ? `  ${finding.overLimit}\n` : ''}  ${finding.helpUrl}`);
  });
  if (results.violations.length) {
    await testInfo.attach(`${name}.png`, { body: await page.screenshot(), contentType: 'image/png' });
  }
  return results;
}

export async function audit({
  page, testInfo, name, scenario, variant, reflow,
}) {
  const results = await scan({
    page, testInfo, name, scenario, variant, reflow,
  });
  // Every new violation fails, regardless of impact. Known issues are reported, and
  // incomplete findings stay marked for manual review instead of becoming passes.
  expect.soft(results.violations, `Accessibility violations in "${name}"`).toEqual([]);
  return results;
}
