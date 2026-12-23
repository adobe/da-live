import { expect } from '@esm-bundle/chai';

const { setNx } = await import('../../../../scripts/utils.js');
setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { default: openRichTextDialog, isRichTextDialogOpen } = await import('../../../../blocks/sheet/utils/rich-text-dialog.js');

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = predicate();
    if (found) return found;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  throw new Error('Condition not met.');
}

const VALUE = '<p>Hi <strong>there</strong></p>';
const dialogs = () => [...document.querySelectorAll('da-dialog')];
const shownDialog = () => dialogs().find((d) => d.querySelector('ew-form-rich-text'));

async function open(value = VALUE) {
  const done = openRichTextDialog({ label: 'body', value });
  const dialog = await waitFor(shownDialog);
  return { done, dialog, field: dialog.querySelector('ew-form-rich-text') };
}

describe('openRichTextDialog', () => {
  afterEach(() => {
    dialogs().forEach((dialog) => dialog.remove());
  });

  it('opens the form rich text field with the value and label', async () => {
    const { done, dialog, field } = await open();
    expect([field.value, field.label, dialog.size]).to.deep.equal([VALUE, 'body', 'large']);
    dialog.close();
    await done;
  });

  it('resolves with the edited HTML on save', async () => {
    const { done, dialog, field } = await open();
    field.value = '<h2>Title</h2><p><u>Hi</u></p>';
    dialog.action.click();
    expect(await done).to.equal('<h2>Title</h2><p><u>Hi</u></p>');
  });

  it('resolves with nothing on save without a change', async () => {
    const { done, dialog } = await open();
    dialog.action.click();
    expect(await done).to.equal(undefined);
  });

  it('resolves with nothing on cancel', async () => {
    const { done, dialog, field } = await open();
    field.value = '<p>Changed</p>';
    dialog.close();
    expect(await done).to.equal(undefined);
  });

  it('opens one editor when asked again while it loads', async () => {
    const first = openRichTextDialog({ label: 'body', value: VALUE });
    expect(isRichTextDialogOpen()).to.equal(true);
    expect(await openRichTextDialog({ label: 'body', value: VALUE })).to.equal(undefined);
    const dialog = await waitFor(shownDialog);
    expect(dialogs()).to.have.lengthOf(1);
    dialog.close();
    await first;
  });

  it('opens again after a dialog was removed without closing, as when opening another file', async () => {
    // Never settles: the dialog is removed without a close event
    const { dialog: first } = await open();
    first.remove();
    expect(isRichTextDialogOpen()).to.equal(false);

    const { done, dialog } = await open();
    expect(dialog).to.not.equal(first);
    expect(dialogs()).to.have.lengthOf(1);
    dialog.close();
    await done;
  });

  it('stays open when a menu or the link dialog inside the field closes', async () => {
    const { done, dialog, field } = await open();
    field.dispatchEvent(new Event('close', { bubbles: true, composed: true }));
    expect(dialog.isConnected).to.equal(true);
    dialog.close();
    await done;
  });

  it('lets Escape close only an open menu of the field, not the dialog', async () => {
    const { done, dialog, field } = await open();
    const escape = () => {
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, cancelable: true });
      field.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(escape(), 'no menu open').to.equal(false);

    const host = document.createElement('div');
    host.attachShadow({ mode: 'open' }).innerHTML = '<nx-popover open></nx-popover>';
    field.shadowRoot.append(host);
    expect(escape(), 'menu open').to.equal(true);

    host.remove();
    dialog.close();
    await done;
  });
});
