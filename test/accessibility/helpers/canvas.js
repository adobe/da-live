import { expect } from '@playwright/test';
import { waitForPageReady } from './readiness.js';

export async function openCanvas({ page, href }) {
  await page.goto(href, { waitUntil: 'domcontentloaded' });
  return waitForPageReady({ page, href, editable: true });
}

export async function selectText({ page, editor }) {
  // Select existing text with real input. Never insert text or dispatch a PM transaction.
  const paragraph = editor.locator('p').filter({ hasText: /\S/ }).first();
  await expect(paragraph, 'Use a fixture with a plain-text paragraph').toBeVisible();
  await paragraph.scrollIntoViewIfNeeded();
  // A paragraph's center is often blank space, and in a view that does not reflow its
  // first glyphs can sit off-screen. Measure an on-screen glyph without changing DOM
  // selection, then double-click it using the browser's mouse API.
  const point = await paragraph.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      for (let offset = 0; offset < text.length; offset += 1) {
        if (/\S/.test(text.data[offset])) {
          range.setStart(text, offset);
          range.setEnd(text, offset + 1);
          const rect = range.getBoundingClientRect();
          if (rect.width && rect.height && rect.left >= 0 && rect.right <= window.innerWidth) {
            return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
          }
        }
      }
    }
    throw new Error('The fixture paragraph has no visible text to select.');
  });
  await page.mouse.dblclick(point.x, point.y);
  await expect.poll(() => editor.evaluate((element) => {
    const selection = element.getRootNode().getSelection?.() || document.getSelection();
    return selection?.toString().trim().length || 0;
  }), { message: 'A real text selection must exist before auditing the toolbar' }).toBeGreaterThan(0);
  const toolbar = page.getByRole('toolbar', { name: 'Text formatting', exact: true });
  await expect(toolbar).toBeVisible();
  return toolbar;
}

export async function openLinkDialog({ page, toolbar }) {
  const link = toolbar.getByRole('button', { name: /^(Create|Edit) link$/ });
  await expect(link).toBeEnabled();
  await link.click();
  // Inputs/actions are slotted into nx-dialog, not DOM descendants of its native
  // <dialog>. Locate them through da-link-dialog's host, not through the dialog role.
  const host = page.locator('ew-selection-toolbar da-link-dialog[open]');
  const dialog = page.getByRole('dialog', { name: 'Edit link', exact: true });
  await expect(dialog).toBeVisible();
  await expect(host.getByRole('textbox', { name: 'URL', exact: true })).toBeFocused();
  return { host, dialog };
}

export async function openBlockTypePicker({ page, toolbar, timeout = 15000 }) {
  const picker = toolbar.locator('nx-picker.toolbar-block-type');
  await expect(picker, 'Identify the block-type picker before activating any toolbar control')
    .toHaveCount(1, { timeout });
  const trigger = picker.getByRole('button');
  await expect(trigger).toHaveCount(1, { timeout });
  await expect(trigger).toBeEnabled({ timeout });
  await expect(trigger).toHaveAttribute('aria-haspopup', 'listbox', { timeout });
  // Do not call focus()/locator.press(): that would conceal broken keyboard
  // navigation. Refuse Enter unless the identified picker really holds focus.
  await expect(trigger, 'Enter may only activate the focused block-type picker')
    .toBeFocused({ timeout });
  await page.keyboard.press('Enter');
  await expect(picker.getByRole('listbox')).toBeVisible({ timeout });
  return picker;
}
