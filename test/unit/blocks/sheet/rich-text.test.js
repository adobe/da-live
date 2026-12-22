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

const VALUES = [['title', 'body'], ['Plain', '<p>Hi <strong>there</strong></p>'], ['Next', '<p>Next row</p>']];

function mockSheet(container, values = VALUES.map((row) => [...row])) {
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
    values,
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

  it('opens the editor with the cell value and the column key as label', async () => {
    const { done, dialog, field } = await openDialog(sheet, 1, 1);
    expect([field.value, field.label]).to.deep.equal(['<p>Hi <strong>there</strong></p>', 'body']);
    dialog.close();
    await done;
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

  it('leaves the cell as it was on cancel', async () => {
    const { done, dialog, field } = await openDialog(sheet, 1, 1);
    field.value = '<p>Changed</p>';
    dialog.close();
    await done;

    expect(sheet.writes).to.deep.equal([]);
    expect(window.jspreadsheet.current).to.equal(sheet);
  });

  it('leaves the cell and the keys alone while another editor is open', async () => {
    const { done, dialog } = await openDialog(sheet, 1, 1);
    window.jspreadsheet.current = null;
    await editRichText(sheet, 1, 1);
    expect(dialogs()).to.have.lengthOf(1);
    expect([window.jspreadsheet.current, sheet.selections]).to.deep.equal([null, []]);
    dialog.close();
    await done;
  });

  it('does not open when the grid was already reloaded', async () => {
    sheet.el.remove();
    await editRichText(sheet, 1, 1);
    expect(dialogs()).to.deep.equal([]);
  });

  [
    ['the cell was edited', (values) => { values[1][1] = '<p>Edited inline</p>'; }],
    ['a row above it was removed', (values) => { values.splice(1, 1); }],
    ['its column key changed', (values) => { values[0][1] = 'text'; }],
  ].forEach(([what, change]) => {
    it(`does not write when ${what} before the dialog showed`, async () => {
      const { done, dialog, field } = await openDialog(sheet, 1, 1);
      change(sheet.values);
      field.value = '<p>Changed</p>';
      dialog.action.click();
      await done;

      const notice = await waitFor(() => dialogs().find((d) => d.title === 'Change not saved'));
      notice.action.click();
      expect(sheet.writes).to.deep.equal([]);
    });
  });

  it('gives the keys back to the grid once the author closes "Change not saved"', async () => {
    window.jspreadsheet.current = null;
    const { done, dialog, field } = await openDialog(sheet, 1, 1);
    sheet.values[1][1] = '<p>Edited inline</p>';
    field.value = '<p>Changed</p>';
    dialog.action.click();
    await done;

    const notice = await waitFor(() => dialogs().find((d) => d.title === 'Change not saved'));
    expect(window.jspreadsheet.current, 'while the notice is open').to.equal(null);
    notice.action.click();
    await waitFor(() => window.jspreadsheet.current === sheet);
    expect(sheet.selections).to.deep.equal([]);
  });

  it('writes but leaves the keys alone when its tab was hidden while open', async () => {
    window.jspreadsheet.current = null;
    const { done, dialog, field } = await openDialog(sheet, 1, 1);
    sheet.el.style.display = 'none';
    field.value = '<p>Changed</p>';
    dialog.action.click();
    await done;

    expect(sheet.writes).to.deep.equal([[1, 1, '<p>Changed</p>']]);
    expect([window.jspreadsheet.current, sheet.selections]).to.deep.equal([null, []]);
  });

  it('leaves the keys alone on cancel when its tab was hidden while open', async () => {
    window.jspreadsheet.current = null;
    const { done, dialog } = await openDialog(sheet, 1, 1);
    sheet.el.style.display = 'none';
    dialog.close();
    await done;

    expect([window.jspreadsheet.current, sheet.selections]).to.deep.equal([null, []]);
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
    // A notice would be added once showDaDialog's import resolves; this import resolves after it
    await import('../../../../blocks/shared/da-dialog/da-dialog.js');
    expect(dialogs()).to.deep.equal([]);
  });
});
