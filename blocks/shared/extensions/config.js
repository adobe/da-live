import { sanitizeName } from '../../../scripts/utils.js';

const ref = new URLSearchParams(window.location.search).get('ref') || 'main';
const branch = sanitizeName(ref, false, false) || 'main';

/** Whether a row's `ref` lets it show with the editor's `?ref=`; empty means always. */
export function getIsPluginAllowed(plugRef) {
  const pluginRef = plugRef || 'main';
  if (pluginRef === 'main') return true;
  if (ref === 'local') return true;
  return pluginRef === ref;
}

/** The URLs of a row's comma-separated paths; a site path resolves on the site's branch. */
export function calculateSources(org, site, sheetPath) {
  return sheetPath.split(',').map((p) => {
    const trimmed = p.trim();
    if (!trimmed.startsWith('/')) return trimmed;
    if (ref === 'local') return `http://localhost:3000${trimmed}`;
    return `https://${branch}--${site}--${org}.aem.live${trimmed}`;
  });
}
