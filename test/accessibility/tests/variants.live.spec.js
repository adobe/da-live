import { expect } from '@playwright/test';
import { test } from '../fixtures/canvas.js';
import { audit } from '../helpers/audit.js';
import { selectText } from '../helpers/canvas.js';
import { waitForPageReady } from '../helpers/readiness.js';
import { getLiveSettings, VARIANTS } from '../helpers/settings.js';

// Dark mode and a 320 px viewport, on top of the default light desktop scans in
// canvas.live.spec.js and targets.live.spec.js. Page scans only, plus the canvas
// selection toolbar under the document guard: never type, format, or save.
async function expectVariant(page, variant) {
  if (variant === 'dark') {
    await expect(page.locator('body'), 'The app must apply dark mode, not just the browser')
      .toHaveClass(/\bdark-scheme\b/);
  }
  const { viewport } = VARIANTS[variant].use;
  if (viewport) {
    expect(await page.evaluate(() => window.innerWidth), 'The narrow viewport must be active')
      .toBe(viewport.width);
  }
}

for (const [variant, { use, reflow }] of Object.entries(VARIANTS)) {
  for (const target of getLiveSettings().targets) {
    test.describe(`${target.id}: ${target.name}`, () => {
      const scanState = (page, testInfo, state, checkReflow = false) => audit({
        page,
        testInfo,
        variant,
        scenario: target.scenario,
        reflow: checkReflow,
        name: `${target.id}-${variant}-${state}`,
      });
      if (target.scenario === 'canvas') {
        test.use({ ...use, scanTarget: target });
        test(`${variant}: loaded document and selection toolbar`, async ({ page, protectedCanvas }, testInfo) => {
          const { editor, guard } = protectedCanvas;
          await expectVariant(page, variant);
          await guard.run('loaded document scan', () => scanState(page, testInfo, 'loaded', reflow));
          await guard.run('text selection', () => selectText({ page, editor }));
          await guard.run('toolbar scan', () => scanState(page, testInfo, 'toolbar-visible'));
        });
      } else {
        test.use(use);
        test(`${variant}: loaded page`, async ({ page }, testInfo) => {
          await page.goto(target.href, { waitUntil: 'domcontentloaded' });
          await waitForPageReady({ page, href: target.href });
          await expectVariant(page, variant);
          await scanState(page, testInfo, 'loaded', reflow);
        });
      }
    });
  }
}
