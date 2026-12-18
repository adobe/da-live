import { showDaDialog } from './utils.js';
import openRichTextDialog, { isRichTextDialogOpen } from './rich-text-dialog.js';

const NOT_SAVED = 'The sheet changed while you were editing, for example with someone else\'s changes, so your rich text change was not saved.';

const readCell = (sheet, x, y) => ({
  label: `${sheet.getValueFromCoords(x, 0) || 'Cell'}`,
  value: `${sheet.getValueFromCoords(x, y) ?? ''}`,
});

// The tabs hide every sheet but the one shown with `display: none`
const isShown = (sheet) => sheet.el.style.display !== 'none';

function restoreCell(sheet, x, y) {
  window.jspreadsheet.current = sheet;
  sheet.updateSelectionFromCoords(x, y, x, y);
  sheet.records[y]?.[x]?.focus();
}

export default async function editRichText(sheet, x, y) {
  // Leave the cell alone while another editor is open, so the keys stay with that editor
  if (isRichTextDialogOpen() || !sheet.el?.isConnected) return;
  const cell = readCell(sheet, x, y);
  const value = await openRichTextDialog(cell);
  if (value === undefined) {
    if (sheet.el.isConnected && isShown(sheet)) restoreCell(sheet, x, y);
    return;
  }
  // A reload replaces the grid, and rows added or removed before the dialog showed move the
  // cell, so only write when the cell still holds what the editor opened with
  const { label, value: current } = sheet.el.isConnected ? readCell(sheet, x, y) : {};
  if (label !== cell.label || current !== cell.value) {
    // The cell may have moved, so the grid only gets its keys back, not a selected cell
    showDaDialog({ title: 'Change not saved', body: NOT_SAVED, confirmLabel: 'OK' }).then(() => {
      if (sheet.el.isConnected && isShown(sheet)) window.jspreadsheet.current = sheet;
    });
    return;
  }
  sheet.setValueFromCoords(x, y, value);
  if (isShown(sheet)) restoreCell(sheet, x, y);
}
