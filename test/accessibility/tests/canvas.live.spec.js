import { expect } from '@playwright/test';
import { test } from '../fixtures/canvas.js';
import { audit } from '../helpers/audit.js';
import { selectText, openLinkDialog, openBlockTypePicker } from '../helpers/canvas.js';
import { getToolbarButtons, getFocusStyles, hasVisibleFocusChange, containsDeepFocus } from '../helpers/keyboard.js';
import { getLiveSettings } from '../helpers/settings.js';

const auditCanvas = (page, testInfo, name) => audit({ page, testInfo, name, scenario: 'canvas' });

async function scanCanvasStates({ page, protectedCanvas }, testInfo) {
  const { editor, guard } = protectedCanvas;
  await guard.run('loaded document scan', () => auditCanvas(page, testInfo, 'canvas-document-loaded'));

  const toolbar = await guard.run('text selection', () => selectText({ page, editor }));
  await expect(toolbar.getByRole('button', { name: 'Bold', exact: true }))
    .toHaveAttribute('aria-pressed', /^(true|false)$/);
  await guard.run('toolbar scan', () => auditCanvas(page, testInfo, 'canvas-text-selected-toolbar-visible'));

  const { host, dialog } = await guard.run('open link dialog', () => openLinkDialog({ page, toolbar }));
  await guard.run('link dialog scan', () => auditCanvas(page, testInfo, 'canvas-link-dialog-open'));
  await guard.run('cancel link dialog', () => host.getByRole('button', { name: 'Cancel', exact: true }).click());
  await expect(dialog).not.toBeVisible();
}

async function scanCanvasKeyboard({ page, protectedCanvas }, testInfo) {
  const { editor, guard } = protectedCanvas;
  const press = (key) => guard.run(`keyboard ${key}`, () => page.keyboard.press(key));
  const toolbar = await guard.run('text selection', () => selectText({ page, editor }));

  // Controls in rendered order, including the nested picker trigger.
  let controls = await getToolbarButtons({ toolbar });
  expect(controls.length).toBeGreaterThan(1);
  const first = controls[0].button;
  const beforeFocus = await first.evaluate(getFocusStyles);
  await press('Alt+F10');
  await expect(first).toBeFocused();
  // Focus awaits the component's render; refresh the control list after that.
  controls = await getToolbarButtons({ toolbar });
  const buttons = controls.map(({ button }) => button);
  await expect(buttons[0]).toBeFocused();
  const last = buttons.at(-1);
  await expect(first).toHaveJSProperty('tabIndex', 0);
  await expect.poll(async () => {
    const tabIndices = await Promise.all(buttons.map((button) => button
      .evaluate((element) => element.tabIndex)));
    return tabIndices.filter((tabIndex) => tabIndex === 0).length;
  }).toBe(1);

  // Roving focus must change the real focused control, not just tabindex attributes.
  await press('ArrowRight');
  await expect(buttons[1]).toBeFocused();
  await press('ArrowLeft');
  await expect(first).toBeFocused();
  await press('End');
  await expect(last).toBeFocused();
  await press('ArrowRight');
  await expect(first).toBeFocused();
  await press('ArrowLeft');
  await expect(last).toBeFocused();
  await press('Home');
  await expect(first).toBeFocused();
  await expect(first).toBeVisible();
  await expect.poll(async () => hasVisibleFocusChange({
    before: beforeFocus,
    after: await first.evaluate(getFocusStyles),
  }), { message: 'Keyboard focus must change the visible outline or shadow, not just keep the toolbar shadow' }).toBe(true);

  await press('Escape');
  await expect(editor).toBeFocused();
  await press('Alt+F10');
  await expect(first).toBeFocused();

  // Arrow to a control rather than using focus() or click() to bypass navigation.
  const moveFocus = async (from, to) => {
    const key = to > from ? 'ArrowRight' : 'ArrowLeft';
    for (let step = 0; step < Math.abs(to - from); step += 1) await press(key);
    await expect(buttons[to]).toBeFocused();
  };

  // Open the block-type picker by keyboard, then dismiss it without changing content.
  const pickerIndex = (await Promise.all(buttons.map((button) => button.evaluate((element) => {
    for (let node = element; node; node = node.parentElement || node.getRootNode().host) {
      if (node.matches('nx-picker.toolbar-block-type')) return true;
    }
    return false;
  })))).indexOf(true);
  expect(pickerIndex, 'The toolbar must include the block-type picker').toBeGreaterThanOrEqual(0);
  await moveFocus(0, pickerIndex);
  const picker = await guard.run('open block-type picker', () => openBlockTypePicker({ page, toolbar }));
  await guard.run('picker scan', () => auditCanvas(page, testInfo, 'canvas-toolbar-picker-open'));
  await press('Escape');
  await expect(picker.getByRole('listbox')).not.toBeVisible();
  await expect(buttons[pickerIndex]).toBeFocused();

  const linkIndex = controls.findIndex(({ name }) => /^(Create|Edit) link$/.test(name));
  expect(linkIndex, 'The toolbar must include a link control').toBeGreaterThanOrEqual(0);
  await moveFocus(pickerIndex, linkIndex);
  await press('Enter');
  const dialogHost = page.locator('ew-selection-toolbar da-link-dialog[open]');
  const dialog = page.getByRole('dialog', { name: 'Edit link', exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialogHost.getByRole('textbox', { name: 'URL', exact: true })).toBeFocused();
  // Native dialog wrapping can visit browser chrome, but never the background page.
  for (let index = 0; index < 16; index += 1) {
    await press(index < 8 ? 'Tab' : 'Shift+Tab');
    await expect.poll(() => dialog.evaluate(containsDeepFocus, { allowBrowserChrome: true }))
      .toBe(true);
  }
  await expect(dialogHost.getByRole('textbox', { name: 'URL', exact: true })).toBeFocused();
  await press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(editor).toBeFocused();
}

for (const target of getLiveSettings().targets.filter((entry) => entry.scenario === 'canvas')) {
  test.describe(`${target.id}: ${target.name}`, () => {
    test.use({ scanTarget: target });
    test('canvas: loaded document, selection toolbar, and link dialog', scanCanvasStates);
    test('canvas: toolbar and dialog keyboard focus', scanCanvasKeyboard);
  });
}
