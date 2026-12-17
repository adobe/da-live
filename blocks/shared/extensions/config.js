import { getNx, sanitizeName } from '../../../scripts/utils.js';

const { fetchDaConfigs } = await import(`${getNx()}/utils/daConfig.js`);

const ref = new URLSearchParams(window.location.search).get('ref') || 'main';
const branch = sanitizeName(ref, false, false) || 'main';

export const OOTB_PLUGINS = new Set(['blocks', 'templates', 'icons', 'placeholders']);

/** First-party library tools + AEM Assets (not flagged `ootb` in plugin metadata). */
const LIBRARY_PLUGIN_NAMES = new Set([...OOTB_PLUGINS, 'aem-assets', 'aem-assets-panel']);

export function isLibraryExtension(ext) {
  return LIBRARY_PLUGIN_NAMES.has(ext.name);
}

/** The `experience` of extensions that only the form shows, as a view next to its fields. */
export const PREVIEW_EXPERIENCE = 'preview';

export function isPreviewExtension(ext) {
  return ext.experience === PREVIEW_EXPERIENCE;
}

function getIsPluginAllowed(plugRef) {
  const pluginRef = plugRef || 'main';
  if (pluginRef === 'main') return true;
  if (ref === 'local') return true;
  return pluginRef === ref;
}

function calculateSources(org, site, sheetPath) {
  return sheetPath.split(',').map((p) => {
    const trimmed = p.trim();
    if (!trimmed.startsWith('/')) return trimmed;
    if (ref === 'local') return `http://localhost:3000${trimmed}`;
    return `https://${branch}--${site}--${org}.aem.live${trimmed}`;
  });
}

// A config with only a "library" sheet keeps its rows at the top level.
function getLibraryRows(conf) {
  if (conf?.library?.data) return conf.library.data;
  return conf?.[':sheetname'] === 'library' ? conf.data || [] : [];
}

/**
 * The extensions configured in the org and site `library` sheets; site rows come first so they
 * win by name. `configs` are the loaded configs, site first, for callers that read more keys.
 * @returns {Promise<{ extensions: object[], configs: object[] }>}
 */
export async function fetchConfiguredExtensions(org, site) {
  const configs = await Promise.all(fetchDaConfigs({ org, site }));
  const validConfigs = configs.filter((conf) => !conf?.error).reverse();
  if (!validConfigs.length) return { extensions: [], configs: [] };

  const seen = new Set();
  const extensions = validConfigs.flatMap(getLibraryRows).reduce((acc, row) => {
    if (!row.title || !getIsPluginAllowed(row.ref)) return acc;
    const name = row.title.trim().toLowerCase().replaceAll(' ', '-');
    if (seen.has(name)) return acc;
    seen.add(name);
    acc.push({
      name,
      title: row.title.trim(),
      sources: calculateSources(org, site, row.path),
      experience: row.experience || 'inline',
      format: row.format || '',
      icon: row.icon || '',
      ootb: OOTB_PLUGINS.has(name),
      org,
    });
    return acc;
  }, []);

  return { extensions, configs: validConfigs };
}
