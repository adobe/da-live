import { test as base } from '@playwright/test';
import { openCanvas } from '../helpers/canvas.js';
import { protectDocument } from '../helpers/document-guard.js';

export const test = base.extend({
  scanTarget: [undefined, { option: true }],
  protectedCanvas: async ({ page, scanTarget }, use) => {
    if (scanTarget?.scenario !== 'canvas') {
      throw new Error('A protected canvas journey requires a canvas test URL.');
    }
    const editor = await openCanvas({ page, href: scanTarget.href });
    const guard = await protectDocument({ page, editor });
    try {
      await use({ editor, guard });
    } finally {
      try {
        await guard.check('journey teardown, including failed assertions');
      } finally {
        await guard.dispose();
      }
    }
  },
});
