import { test } from '@playwright/test';
import { audit } from '../helpers/audit.js';
import { getLiveSettings } from '../helpers/settings.js';
import { openPage } from '../helpers/readiness.js';

for (const target of getLiveSettings().targets.filter((entry) => entry.scenario !== 'canvas')) {
  test(`${target.id}: ${target.name}`, async ({ page }, testInfo) => {
    // Each page must show real content first: browse rows, a loaded editor, sheet
    // data, form fields, or site cards. These are page scans only: never type,
    // format, create, or delete content.
    await openPage({ page, target });
    await audit({ page, testInfo, name: `${target.id}-loaded`, scenario: target.scenario });
  });
}
