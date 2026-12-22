// Violations the app already has. A listed finding is reported as KNOWN and does
// not fail the live audit; anything else does. `scenarios` limits an entry to the
// screens it occurs on (`canvas`, `editor`, `browse`); optional `variants` limits it
// to views (`default`, `dark`, `narrow`; see settings.js), otherwise it applies to all.
// `target` must match the start of axe's node target path (shadow hosts first).
//
// Each entry also caps how bad the issue may get, so it cannot grow unnoticed:
// `maxNodes` is the most matching nodes in one scan (default 1), and reflow entries
// set `maxWidth`, the widest each screen's page may be in px. Set both to what the
// app does today. Past a cap the nodes are new violations again, marked "over its limit".
//
// An entry that matches nothing on a scanned screen and view is reported as
// UNMATCHED: remove it once fixed.

// Screens that share app-wide chrome such as the toast.
const ALL_SCREENS = ['canvas', 'editor', 'browse', 'sheet', 'form', 'sites'];

export default [
  {
    rule: 'color-contrast',
    scenarios: ALL_SCREENS,
    target: ['nx-toast'],
    maxNodes: 2,
    reason: 'Toast text and action colors (nx-toast, da-nx).',
  },
  {
    rule: 'label-content-name-mismatch',
    scenarios: ['canvas', 'form'],
    target: ['nx-nav', 'nx-ew-actions', '.send-btn'],
    reason: 'Send button aria-label does not contain its visible text (da-nx).',
  },
  {
    rule: 'region',
    scenarios: ['canvas'],
    target: ['ew-selection-toolbar'],
    reason: 'The floating selection toolbar is outside any landmark.',
  },
  {
    rule: 'aria-input-field-name',
    scenarios: ['canvas'],
    target: ['ew-selection-toolbar', 'nx-picker'],
    reason: 'The block-type picker listbox has no accessible name (nx-picker, da-nx).',
  },
  {
    // axe names the label by attribute or class depending on the DOM, so match the list.
    rule: 'aria-allowed-role',
    scenarios: ['browse'],
    target: ['da-browse', 'da-list'],
    reason: 'Browse select-all checkbox label has role="columnheader".',
  },
  {
    // One node per row: the ew-a11y-test folder lists 4 items. Raise it with the folder.
    rule: 'aria-required-children',
    scenarios: ['browse'],
    target: ['da-browse', 'da-list'],
    maxNodes: 4,
    reason: 'Browse rows (role="row") have no cell/gridcell children.',
  },
  {
    rule: 'aria-required-children',
    scenarios: ['sites'],
    target: ['da-sites', 'da-recent-files', 'da-list'],
    reason: 'Recent-file rows (role="row") have no cell/gridcell children. Intermittent: only when the recent files load before the scan, so UNMATCHED alone does not mean fixed.',
  },
  {
    rule: 'reflow-horizontal-scroll',
    scenarios: ALL_SCREENS,
    variants: ['narrow'],
    target: ['html'],
    maxWidth: {
      canvas: 624, editor: 462, browse: 401, sheet: 395, form: 560, sites: 370,
    },
    reason: 'At 320 px wide every screen scrolls horizontally.',
  },
  {
    rule: 'scrollable-region-focusable',
    scenarios: ['canvas'],
    target: ['ew-editor-doc', '.ew-editor-doc'],
    reason: 'The canvas document scrolls but cannot be reached by keyboard: at 320 px wide, and in every view for documents taller than the window (a11y-rich).',
  },
  {
    rule: 'target-size',
    scenarios: ALL_SCREENS,
    target: ['nx-toast', '.close'],
    reason: 'The toast close button is smaller than 24 px (nx-toast, da-nx). Intermittent: only when a toast is showing during the scan, so UNMATCHED alone does not mean fixed.',
  },
  {
    rule: 'button-name',
    scenarios: ['editor', 'sheet'],
    target: ['da-title', 'da-prepare', '.da-prepare-toggle'],
    reason: 'The prepare menu toggle has no accessible name. Always on sheet; intermittent on the editor (seen in dark and narrow), so UNMATCHED alone does not mean fixed.',
  },
  {
    rule: 'color-contrast',
    scenarios: ['form'],
    target: ['ew-form-editor', 'ew-form-fields', 'legend'],
    reason: 'A form field group legend (ew-form-fields) is too light.',
  },
  {
    rule: 'empty-table-header',
    scenarios: ['sheet'],
    target: ['.jexcel_selectall'],
    reason: 'The sheet select-all corner header cell has no text (jexcel).',
  },
  {
    rule: 'label',
    scenarios: ['sheet'],
    target: ['#jexcel_textarea'],
    reason: 'The sheet hidden clipboard textarea has no label (jexcel).',
  },
  {
    rule: 'page-has-heading-one',
    scenarios: ['form'],
    target: ['html'],
    reason: 'The form page has no level-one heading.',
  },
];

export function knownIssueKey({ rule, target, variants }) {
  return `${rule}: ${target.join(' > ')}${variants ? ` [${variants.join(', ')}]` : ''}`;
}
