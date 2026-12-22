const IS_MAC = /Mac|iP(hone|[oa]d)/.test(navigator.platform);
const SHORTCUT = IS_MAC ? '⌥ + Enter' : 'Alt + Enter';

const richTextSheets = new WeakSet();
let loading = false;

export const hasRichText = (sheet) => richTextSheets.has(sheet);

// Row 0 holds the column keys, so it is never rich text.
const isDataCell = (x, y) => x != null && y != null && Number(y) > 0;

// Covers loading rich-text.js; rich-text.js keeps one editor open at a time from there.
async function openRichText(sheet, x, y) {
  if (loading) return;
  // jspreadsheet acts on keys anywhere on the page while a sheet is current
  const lib = window.jspreadsheet;
  if (lib.current === sheet) lib.current = null;
  loading = true;
  try {
    const { default: editRichText } = await import('./rich-text.js')
      .finally(() => { loading = false; });
    await editRichText(sheet, Number(x), Number(y));
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('Could not open the rich text editor', e);
    if (sheet.el?.isConnected) lib.current = sheet;
  }
}

function onRichTextKey(e) {
  if (e.key !== 'Enter' || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat) return;
  const sheet = window.jspreadsheet?.current;
  if (!hasRichText(sheet) || sheet.edition) return;
  if (e.target !== document.body && !sheet.el.contains(e.target)) return;
  const [x, y] = sheet.selectedCell ?? [];
  if (!isDataCell(x, y)) return;
  // jspreadsheet handles keys on the document, so stop the key before it gets there
  e.preventDefault();
  e.stopPropagation();
  openRichText(sheet, x, y);
}

export function addRichText(sheet) {
  if (hasRichText(sheet)) return;
  // The browser adds the same listener only once
  document.addEventListener('keydown', onRichTextKey, true);
  richTextSheets.add(sheet);
  const getMenu = sheet.options.contextMenu;
  sheet.options.contextMenu = (...args) => {
    const items = getMenu?.(...args) ?? [];
    const [, x, y] = args;
    if (!isDataCell(x, y)) return items;
    return [
      ...items,
      { type: 'line' },
      { title: 'Edit as rich text', shortcut: SHORTCUT, onclick: () => openRichText(sheet, x, y) },
    ];
  };
}
