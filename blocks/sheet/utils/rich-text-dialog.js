import { showDaDialog } from './utils.js';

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
export const isRichTextDialogOpen = () => opening
  || !!document.querySelector('da-dialog ew-form-rich-text');

// The dialog shows a few frames after it is added, and only then can the field take the focus.
async function focusWhenShown(field) {
  for (let frame = 0; frame < 60 && !field.matches(':focus-within'); frame += 1) {
    field.focus();
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { requestAnimationFrame(resolve); });
  }
}

// Resolves with the edited HTML when the author saves a change, and with `undefined` when they
// cancel, save without a change, or another editor is already open.
export default async function openRichTextDialog({ label, value }) {
  if (isRichTextDialogOpen()) return undefined;
  opening = true;
  let field;
  let result;
  let shown;
  try {
    await loadEditor();
    field = document.createElement('ew-form-rich-text');
    field.label = label;
    field.value = value;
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
  // The field keeps the value as it was until the author changes the text
  return result === 'confirm' && field.value !== value ? field.value : undefined;
}
