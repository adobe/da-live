import getSheet from '../../shared/sheet.js';
import { docToHtml, domToHtml, buildCompareDom, renderCompareModal } from '../../shared/version/compare.js';

let compareSheetsPromise;
function loadCompareSheets() {
  compareSheetsPromise ??= Promise.all([
    getSheet('/blocks/shared/version/diff-marks.css'),
    getSheet('/blocks/shared/version/compare.css'),
  ]);
  return compareSheetsPromise;
}

export async function compare({ shadowRoot, versionDom, onClose, onResult }) {
  const [{ dom, cleanup }, sheets] = await Promise.all([
    buildCompareDom({
      htmlA: docToHtml(window.view),
      htmlB: versionDom ? domToHtml(versionDom) : '',
      onClose,
    }),
    loadCompareSheets(),
  ]);
  const missing = sheets.filter((sheet) => !shadowRoot.adoptedStyleSheets.includes(sheet));
  if (missing.length) {
    shadowRoot.adoptedStyleSheets = [...shadowRoot.adoptedStyleSheets, ...missing];
  }
  onResult(dom, cleanup);
}

export function renderModal(versionLabel, compareDom, onClose) {
  return renderCompareModal({
    title: 'Compare with current document',
    labelA: 'Current Document',
    labelB: `Version: ${versionLabel || ''}`,
    compareDom,
    onClose,
  });
}
