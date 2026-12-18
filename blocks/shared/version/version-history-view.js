export const VERSION_HISTORY_VIEW_ID = 'versions';

const REQUIRED_ADAPTER_METHODS = [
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
function assertVersionAdapter(adapter) {
  const missing = REQUIRED_ADAPTER_METHODS.filter((name) => typeof adapter?.[name] !== 'function');
  if (missing.length) {
    throw new TypeError(`Version history adapter is missing: ${missing.join(', ')}`);
  }
}

/**
 * The tool panel view that shows version history for an editor.
 * @param {{ loadAdapter: () => Promise<import('./ew-canvas-versions.js').VersionAdapter> }} options
 *   Loads the editor's adapter when the view first opens.
 */
export function createVersionHistoryView({ loadAdapter } = {}) {
  if (typeof loadAdapter !== 'function') {
    throw new TypeError('createVersionHistoryView needs a loadAdapter function');
  }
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
