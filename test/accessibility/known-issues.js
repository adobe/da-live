// Violations the app already has. A listed finding is reported as KNOWN and does
// not fail the live audit; anything else does. `scenarios` limits an entry to the
// screens it occurs on (`canvas`, `editor`, `browse`); optional `variants` limits it
// to views (`default`, `dark`, `narrow`; see settings.js), otherwise it applies to all.
// `target` must match the start of axe's node target path (shadow hosts first). An
// entry that matches nothing on a scanned screen and view is reported as UNMATCHED:
// remove it once fixed.
export default [
  {
    rule: 'color-contrast',
    scenarios: ['canvas', 'editor', 'browse'],
    target: ['nx-toast'],
    reason: 'Toast text and action colors (nx-toast, da-nx).',
  },
  {
    rule: 'html-has-lang',
    scenarios: ['canvas', 'editor', 'browse'],
    target: ['html'],
    reason: 'DA Live pages have no lang attribute on <html>.',
  },
  {
    rule: 'label-content-name-mismatch',
    scenarios: ['canvas'],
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
    rule: 'aria-allowed-role',
    scenarios: ['browse'],
    target: ['da-browse', 'da-list', '.da-browse-header-cell-select > label'],
    reason: 'Browse select-all checkbox label has role="columnheader".',
  },
  {
    rule: 'aria-required-children',
    scenarios: ['browse'],
    target: ['da-browse', 'da-list', 'da-file-item'],
    reason: 'Browse rows (role="row") have no cell/gridcell children.',
  },
  {
    rule: 'page-has-heading-one',
    scenarios: ['browse'],
    target: ['html'],
    reason: 'The browse page has no level-one heading.',
  },
  {
    rule: 'reflow-horizontal-scroll',
    scenarios: ['canvas', 'editor', 'browse'],
    variants: ['narrow'],
    target: ['html'],
    reason: 'At 320 px wide every screen scrolls horizontally (canvas 624 px, editor 462 px, browse 401 px).',
  },
  {
    rule: 'scrollable-region-focusable',
    scenarios: ['canvas'],
    variants: ['narrow'],
    target: ['ew-editor-doc', '.ew-editor-doc'],
    reason: 'At 320 px wide the canvas document scrolls but cannot be reached by keyboard.',
  },
  {
    rule: 'target-size',
    scenarios: ['canvas', 'editor', 'browse'],
    target: ['nx-toast', '.close'],
    reason: 'The toast close button is smaller than 24 px (nx-toast, da-nx). Intermittent: only when a toast is showing during the scan, so UNMATCHED alone does not mean fixed.',
  },
  {
    rule: 'button-name',
    scenarios: ['editor'],
    variants: ['narrow'],
    target: ['da-title', 'da-prepare', '.da-prepare-toggle'],
    reason: 'At 320 px wide the prepare menu toggle has no accessible name. Intermittent (seen in 1 of 2 runs), so UNMATCHED alone does not mean fixed.',
  },
];

export function knownIssueKey({ rule, target, variants }) {
  return `${rule}: ${target.join(' > ')}${variants ? ` [${variants.join(', ')}]` : ''}`;
}
