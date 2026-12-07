import { readFileSync, writeFileSync } from 'node:fs';
import { buildSummary, formatMarkdown, formatSummary } from './helpers/summary.js';
import KNOWN_ISSUES from './known-issues.js';

export default class AccessibilitySummaryReporter {
  constructor() {
    this.results = new Map();
    this.errors = [];
  }

  onTestEnd(test, result) {
    // Keep only the last attempt; an earlier retry must not contaminate final rules.
    this.results.set(test.id, { test, result });
  }

  onError(error) {
    this.errors.push(error.message?.split('\n')[0] || 'Runner error');
  }

  getSummary() {
    const records = [...this.results.values()].map(({ test, result }) => {
      const project = test.parent.project()?.name;
      const scans = [];
      const unavailable = [];
      if (project !== 'fixtures') {
        result.attachments.filter((attachment) => attachment.contentType === 'application/json')
          .forEach((attachment) => {
            try {
              const body = attachment.body?.toString('utf8')
                || (attachment.path && readFileSync(attachment.path, 'utf8'));
              const scan = JSON.parse(body);
              if (scan.name && scan.scenario && scan.href && scan.results) {
                const keys = ['violations', 'incomplete', 'passes', 'inapplicable'];
                if (scan.results.known) keys.push('known');
                if (!keys.every((key) => Array.isArray(scan.results[key])
                    && scan.results[key].every((finding) => typeof finding?.id === 'string'
                      && (!finding.tags || Array.isArray(finding.tags))))) {
                  throw new Error('Invalid axe rule evidence.');
                }
                scans.push(scan);
              }
            } catch {
              unavailable.push(attachment.name);
            }
          });
      }
      const parent = test.parent.title.match(/^([a-z]+-\d+): /)?.[1];
      const title = /^([a-z]+-\d+): https?:/.test(test.title)
        ? `${test.title.split(':')[0]}: loaded page` : test.title;
      return {
        title: parent ? `${parent}: ${title}` : title,
        project,
        status: result.status,
        expectedStatus: test.expectedStatus,
        outcome: test.outcome(),
        scans,
        unavailable,
      };
    });
    this.errors.forEach((title) => records.push({ title, project: 'runner', status: 'failed' }));
    return buildSummary(records, KNOWN_ISSUES);
  }

  onEnd() {
    const summary = this.getSummary();
    console.info(formatSummary(summary));
    // CI posts this file as the pull request comment.
    if (process.env.A11Y_SUMMARY_FILE) {
      writeFileSync(process.env.A11Y_SUMMARY_FILE, formatMarkdown(summary));
    }
  }

  printsToStdio() {
    return true;
  }
}
