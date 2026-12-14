import { expect } from '@esm-bundle/chai';

const { setNx } = await import('../../../../scripts/utils.js');
setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { default: editRichText } = await import('../../../../blocks/sheet/utils/rich-text.js');

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = predicate();
    if (found) return found;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  throw new Error('Condition not met.');
}

const VALUES = [['title', 'body'], ['Plain', '<p>Hi <strong>there</strong></p>']];

function mockSheet(container, values = VALUES) {
  const el = document.createElement('div');
  container.append(el);
  const records = values.map((row) => row.map(() => {
    const td = document.createElement('td');
    td.tabIndex = 0;
    el.append(td);
    return td;
  }));
  const writes = [];
  const selections = [];
  return {
    el,
    records,
    writes,
    selections,
    getValueFromCoords: (x, y) => values[y]?.[x],
    setValueFromCoords: (x, y, value) => writes.push([x, y, value]),
    updateSelectionFromCoords: (...coords) => selections.push(coords),
  };
}

const dialogs = () => [...document.querySelectorAll('da-dialog')];

async function openDialog(sheet, x, y) {
  const done = editRichText(sheet, x, y);
  const dialog = await waitFor(() => dialogs().at(-1));
  const field = await waitFor(() => dialog.querySelector('ew-form-rich-text'));
  return { done, dialog, field };
}

describe('editRichText', () => {
  let savedJspreadsheet;
  let container;
  let sheet;

  beforeEach(() => {
    savedJspreadsheet = window.jspreadsheet;
    container = document.createElement('div');
    container.className = 'da-sheet';
    document.body.append(container);
    sheet = mockSheet(container);
    window.jspreadsheet = { current: sheet };
  });

  afterEach(() => {
    window.jspreadsheet = savedJspreadsheet;
    container.remove();
    dialogs().forEach((dialog) => dialog.remove());
  });

  it('opens the form rich text field with the cell value and the column key as label', async () => {
    const { done, dialog, field } = await openDialog(sheet, 1, 1);
    expect(field.value).to.equal('<p>Hi <strong>there</strong></p>');
    expect(field.label).to.equal('body');
    expect(dialog.size).to.equal('large');
    dialog.close();
    await done;
  });

  it('opens one editor when asked again while it loads', async () => {
    const first = editRichText(sheet, 1, 1);
    await editRichText(sheet, 1, 1);
    const dialog = await waitFor(() => dialogs().at(-1)?.querySelector('ew-form-rich-text') && dialogs().at(-1));
    expect(dialogs()).to.have.lengthOf(1);
    dialog.close();
    await first;
  });

  it('opens again after a dialog was removed without closing, as when opening another file', async () => {
    // Never settles: the dialog is removed without a close event
    editRichText(sheet, 1, 1);
    const shownDialog = () => dialogs().find((d) => d.querySelector('ew-form-rich-text'));
    const first = await waitFor(shownDialog);
    first.remove();

    const second = editRichText(sheet, 1, 1);
    const dialog = await waitFor(shownDialog);
    expect(dialog).to.not.equal(first);
    expect(dialogs()).to.have.lengthOf(1);
    dialog.close();
    await second;
  });

  it('writes the edited HTML and gives the cell back its focus on save', async () => {
    const { done, dialog, field } = await openDialog(sheet, 1, 1);
    field.value = '<h2>Title</h2><p><u>Hi</u></p>';
    dialog.action.click();
    await done;

    expect(sheet.writes).to.deep.equal([[1, 1, '<h2>Title</h2><p><u>Hi</u></p>']]);
    expect(window.jspreadsheet.current).to.equal(sheet);
    expect(sheet.selections).to.deep.equal([[1, 1, 1, 1]]);
    expect(document.activeElement).to.equal(sheet.records[1][1]);
  });

  it('stays open when a menu or the link dialog inside the field closes', async () => {
    const { done, dialog, field } = await openDialog(sheet, 1, 1);
    field.dispatchEvent(new Event('close', { bubbles: true, composed: true }));
    expect(dialog.isConnected).to.equal(true);

    field.value = '<p>Changed</p>';
    dialog.action.click();
    await done;
    expect(sheet.writes).to.deep.equal([[1, 1, '<p>Changed</p>']]);
  });

  it('lets Escape close only an open menu of the field, not the dialog', async () => {
    const { done, dialog, field } = await openDialog(sheet, 1, 1);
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

  it('leaves the cell as it was on save without changes', async () => {
    const { done, dialog } = await openDialog(sheet, 1, 1);
    dialog.action.click();
    await done;

    expect(sheet.writes).to.deep.equal([]);
    expect(window.jspreadsheet.current).to.equal(sheet);
  });

  it('leaves the cell as it was on cancel', async () => {
    const { done, dialog, field } = await openDialog(sheet, 1, 1);
    field.value = '<p>Changed</p>';
    dialog.close();
    await done;

    expect(sheet.writes).to.deep.equal([]);
    expect(window.jspreadsheet.current).to.equal(sheet);
  });

  it('does not open when the grid was reloaded while the editor loaded', async () => {
    sheet.el.remove();
    await editRichText(sheet, 1, 1);
    expect(dialogs()).to.deep.equal([]);
  });

  it('tells the author the change was not saved when the grid was reloaded while open', async () => {
    const { done, dialog, field } = await openDialog(sheet, 1, 1);
    field.value = '<p>Changed</p>';
    sheet.el.remove();
    dialog.action.click();
    await done;

    const notice = await waitFor(() => dialogs().find((d) => d.title === 'Change not saved'));
    notice.action.click();
    expect(sheet.writes).to.deep.equal([]);
  });

  it('closes quietly when the grid was reloaded and nothing changed', async () => {
    const { done, dialog } = await openDialog(sheet, 1, 1);
    sheet.el.remove();
    dialog.action.click();
    await done;
    expect(dialogs()).to.deep.equal([]);
  });
});
