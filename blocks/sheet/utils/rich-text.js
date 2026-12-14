import { showDaDialog } from './utils.js';

const NOT_SAVED = 'The sheet was reloaded while you were editing, for example with someone else\'s changes, so your rich text change was not saved.';

function restoreCell(sheet, x, y) {
  window.jspreadsheet.current = sheet;
  sheet.updateSelectionFromCoords(x, y, x, y);
  sheet.records[y]?.[x]?.focus();
}

const hasOpenMenu = (root) => [...root.querySelectorAll('*')]
  .some((el) => el.matches('nx-popover[open]') || (el.shadowRoot && hasOpenMenu(el.shadowRoot)));

// The field's menus close themselves on Escape, but the browser would also close this dialog
// with them, so Escape only closes the menu while one is open.
function keepDialogOnMenuEscape(e) {
  if (e.key === 'Escape' && hasOpenMenu(e.currentTarget.shadowRoot)) e.preventDefault();
}

// Both load before the dialog is built, so it shows a few frames after it is added
const loadEditor = () => Promise.all([
  import('../../form/fields/rich-text.js'),
  import('../../shared/da-dialog/da-dialog.js'),
]);

// One editor at a time: `opening` is set from the request until the editor's dialog is on the
// page, and from then the dialog itself shows that an editor is open.
let opening = false;
const isOpen = () => opening || !!document.querySelector('da-dialog ew-form-rich-text');

// The dialog shows a few frames after it is added, and only then can the field take the focus.
async function focusWhenShown(field) {
  for (let frame = 0; frame < 60 && !field.matches(':focus-within'); frame += 1) {
    field.focus();
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { requestAnimationFrame(resolve); });
  }
}

export default async function editRichText(sheet, x, y) {
  if (isOpen()) return;
  opening = true;
  let field;
  let original;
  let result;
  let shown;
  try {
    await loadEditor();
    // The grid was reloaded while the editor loaded
    if (!sheet.el?.isConnected) return;
    original = `${sheet.getValueFromCoords(x, y) ?? ''}`;

    field = document.createElement('ew-form-rich-text');
    field.label = `${sheet.getValueFromCoords(x, 0) || 'Cell'}`;
    field.value = original;
    // The field's menus and link dialog send `close` when they close; it must not close this dialog
    field.addEventListener('close', (e) => e.stopPropagation());
    field.addEventListener('keydown', keepDialogOnMenuEscape, true);

    // Clear `opening` as soon as the dialog, which holds the field, is added to the page
    shown = new MutationObserver(() => {
      if (!field.isConnected) return;
      opening = false;
      shown.disconnect();
    });
    shown.observe(document.body, { childList: true });
    focusWhenShown(field);
    result = await showDaDialog({
      title: 'Edit as rich text',
      body: field,
      confirmLabel: 'Save',
      size: 'large',
    });
  } finally {
    shown?.disconnect();
    opening = false;
  }

  // The field keeps the cell value as it was until the author changes the text
  const changed = result === 'confirm' && field.value !== original;
  // A reload replaces the grid, and the edited row may have moved or changed, so nothing is written
  if (!sheet.el?.isConnected) {
    if (changed) showDaDialog({ title: 'Change not saved', body: NOT_SAVED, confirmLabel: 'OK' });
    return;
  }
  if (changed) sheet.setValueFromCoords(x, y, field.value);
  restoreCell(sheet, x, y);
}
