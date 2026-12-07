import { test, expect } from '@playwright/test';
import { selectText, openLinkDialog, openBlockTypePicker } from '../helpers/canvas.js';
import { containsDeepFocus } from '../helpers/keyboard.js';

test('text-selection preparation uses real mouse input inside a shadow root without editing', async ({ page, context }) => {
  await context.route('**/*', (route) => route.abort());
  await page.setContent('<ew-editor-doc></ew-editor-doc><div role="toolbar" aria-label="Text formatting">Toolbar fixture</div>');
  await page.locator('ew-editor-doc').evaluate((host) => {
    host.attachShadow({ mode: 'open' }).innerHTML = '<div class="ProseMirror" contenteditable="true"><p>Existing fixture paragraph</p></div>';
  });
  const editor = page.locator('ew-editor-doc .ProseMirror');
  const originalHtml = await editor.innerHTML();
  await selectText({ page, editor });
  await expect(editor).toHaveJSProperty('innerHTML', originalHtml);
});

test('dialog readiness locates fields/actions slotted into a nested shadow dialog', async ({ page, context }) => {
  await context.route('**/*', (route) => route.abort());
  await page.setContent('<ew-selection-toolbar></ew-selection-toolbar>');
  await page.locator('ew-selection-toolbar').evaluate((element) => {
    const root = element.attachShadow({ mode: 'open' });
    root.innerHTML = '<div role="toolbar" aria-label="Text formatting"><button>Create link</button></div><da-link-dialog></da-link-dialog>';
    const host = root.querySelector('da-link-dialog');
    const fields = host.attachShadow({ mode: 'open' });
    fields.innerHTML = '<nx-dialog><form><label>URL<input autofocus></label></form><button>Cancel</button></nx-dialog>';
    const container = fields.querySelector('nx-dialog');
    const containerRoot = container.attachShadow({ mode: 'open' });
    containerRoot.innerHTML = '<dialog aria-label="Edit link"><slot></slot></dialog>';
    const modal = containerRoot.querySelector('dialog');
    root.querySelector('button').onclick = () => {
      host.setAttribute('open', '');
      modal.showModal();
      fields.querySelector('input').focus();
    };
    fields.querySelector('button').onclick = () => {
      modal.close();
      host.removeAttribute('open');
    };
  });
  const toolbar = page.getByRole('toolbar', { name: 'Text formatting', exact: true });
  const { host, dialog } = await openLinkDialog({ page, toolbar });
  // A role locator scoped to the native dialog cannot find its slotted controls.
  expect(await dialog.getByRole('textbox').count()).toBe(0);
  await expect(host.getByRole('textbox', { name: 'URL' })).toBeFocused();
  expect(await dialog.evaluate(containsDeepFocus)).toBe(true);
  await page.keyboard.press('Tab');
  expect(await dialog.evaluate(containsDeepFocus)).toBe(true);
  await host.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).not.toBeVisible();
});

async function pickerFixture({ page, context }) {
  await context.route('**/*', (route) => route.abort());
  await page.setContent('<ew-selection-toolbar></ew-selection-toolbar>');
  await page.locator('ew-selection-toolbar').evaluate((host) => {
    const root = host.attachShadow({ mode: 'open' });
    // Deliberately put a formatting command first to cover toolbar reordering.
    root.innerHTML = '<div role="toolbar" aria-label="Text formatting"><button>Bold</button><nx-picker class="toolbar-block-type"></nx-picker></div>';
    root.querySelector('button').onclick = () => { window.formattingActivated = true; };
    const picker = root.querySelector('nx-picker').attachShadow({ mode: 'open' });
    picker.innerHTML = '<button aria-haspopup="listbox">Paragraph</button><div role="listbox" hidden>Options</div>';
    picker.querySelector('button').onclick = () => { picker.querySelector('[role="listbox"]').hidden = false; };
  });
  return page.getByRole('toolbar', { name: 'Text formatting', exact: true });
}

test('picker activation refuses Enter when a formatting command holds focus', async ({ page, context }) => {
  const toolbar = await pickerFixture({ page, context });
  await toolbar.getByRole('button', { name: 'Bold', exact: true }).focus();
  await expect(openBlockTypePicker({ page, toolbar, timeout: 100 })).rejects.toThrow(/Enter may only activate/);
  expect(await page.evaluate(() => window.formattingActivated === true)).toBe(false);
  await expect(toolbar.getByRole('listbox')).not.toBeVisible();
});

test('picker activation identifies the focused listbox trigger instead of the first button', async ({ page, context }) => {
  const toolbar = await pickerFixture({ page, context });
  await toolbar.getByRole('button', { name: 'Paragraph', exact: true }).focus();
  const picker = await openBlockTypePicker({ page, toolbar });
  await expect(picker.getByRole('listbox')).toBeVisible();
  expect(await page.evaluate(() => window.formattingActivated === true)).toBe(false);
});

test('picker activation refuses an unsupported trigger before pressing Enter', async ({ page, context }) => {
  const toolbar = await pickerFixture({ page, context });
  const trigger = toolbar.getByRole('button', { name: 'Paragraph', exact: true });
  await trigger.evaluate((element) => element.setAttribute('aria-haspopup', 'menu'));
  await trigger.focus();
  await expect(openBlockTypePicker({ page, toolbar, timeout: 100 })).rejects.toThrow(/aria-haspopup/);
  await expect(toolbar.getByRole('listbox')).not.toBeVisible();
});
