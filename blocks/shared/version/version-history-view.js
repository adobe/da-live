export const VERSION_HISTORY_VIEW_ID = 'versions';

const REQUIRED = [
  'subscribePath',
  'canWrite',
  'subscribeCanWrite',
  'loadVersion',
  'previewDom',
  'buildDiff',
  'restore',
  'getCompareArea',
];

/**
 * Throws when `adapter` lacks a required member of the version history adapter.
 * @param {import('./ew-canvas-versions.js').VersionAdapter} adapter
 */
export function assertVersionAdapter(adapter) {
  const missing = REQUIRED.filter((name) => typeof adapter?.[name] !== 'function');
  if (missing.length) {
    throw new TypeError(`Version history adapter is missing: ${missing.join(', ')}`);
  }
}

/**
 * The tool panel view that shows version history for an editor.
 * @param {{ loadAdapter: () => Promise<import('./ew-canvas-versions.js').VersionAdapter> }} options
 *   Loads the editor's adapter when the view first opens.
 */
export function createVersionHistoryView({ loadAdapter }) {
  return {
    id: VERSION_HISTORY_VIEW_ID,
    label: 'Versions',
    section: 'Editor',
    firstParty: true,
    load: async () => {
      const [adapter] = await Promise.all([loadAdapter(), import('./ew-canvas-versions.js')]);
      assertVersionAdapter(adapter);
      const versions = document.createElement('ew-canvas-versions');
      versions.adapter = adapter;
      return versions;
    },
  };
}
