import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { test } from '@playwright/test';
import { authenticate } from '../helpers/auth.js';
import { authFile, getLiveTargets } from '../helpers/settings.js';

test('authenticate without E2E content setup or cleanup', async ({ page, context }) => {
  const [{ href }] = getLiveTargets();
  await page.goto(href, { waitUntil: 'domcontentloaded' });
  await authenticate({ page, href });
  await mkdir(dirname(authFile), { recursive: true });
  await writeFile(authFile, JSON.stringify(await context.storageState()), { mode: 0o600 });
});
