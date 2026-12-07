import { test } from '@playwright/test';
import { audit } from '../helpers/audit.js';
import { getLiveSettings } from '../helpers/settings.js';
import { waitForPageReady } from '../helpers/readiness.js';

for (const target of getLiveSettings().targets.filter((entry) => entry.scenario !== 'canvas')) {
  test(`${target.id}: ${target.name}`, async ({ page }, testInfo) => {
    const { href } = target;
    await page.goto(href, { waitUntil: 'domcontentloaded' });
    // Browse requires real file rows; editor requires loaded non-empty content.
    // These are page scans only: never type, format, create, or delete content.
    await waitForPageReady({ page, href });
    await audit({ page, testInfo, name: `${target.id}-loaded`, scenario: target.scenario });
  });
}
