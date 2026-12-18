import { getNx } from '../../../scripts/utils.js';
import { calculateSources, getIsPluginAllowed } from '../../shared/extensions/config.js';

const { fetchDaConfigs } = await import(`${getNx()}/utils/daConfig.js`);

/**
 * The config sheet of the structured content editor's extensions. Its rows use the columns of the
 * `library` sheet plus schemas and group; `experience` also says how a header view shows.
 * Canvas never reads it.
 */
export const EXTENSIONS_SHEET = 'sc-library';

/** Where an extension opens: the tools panel, or a view of the header switch. */
export const EXPERIENCE = Object.freeze({ PANEL: 'panel', VIEW: 'view' });

/** The `experience` values of header views, by the layout they show in. */
export const VIEW_EXPERIENCES = Object.freeze({ 'split-view': 'split', 'full-view': 'full' });

/** How a view shows: next to the fields, or in place of them. */
export const LAYOUT = Object.freeze({ FULL: 'full', SPLIT: 'split' });

const nameOf = (title) => title.trim().toLowerCase().replaceAll(' ', '-');
const list = (value) => String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
const text = (value) => String(value ?? '').trim();

// A config with only this sheet keeps its rows at the top level.
function getRows(conf) {
  if (Array.isArray(conf?.[EXTENSIONS_SHEET]?.data)) return conf[EXTENSIONS_SHEET].data;
  return conf?.[':sheetname'] === EXTENSIONS_SHEET && Array.isArray(conf.data) ? conf.data : [];
}

/**
 * One sheet row as an extension, or null when it has no title or path, or its `ref` doesn't match
 * the editor's. Unknown experiences fall back to the tools panel, so a typo never hides
 * the app.
 */
export function toExtension(row, { org, site }) {
  const title = text(row?.title);
  const path = text(row?.path);
  if (!title || !path || !getIsPluginAllowed(text(row.ref))) return null;
  const layout = VIEW_EXPERIENCES[text(row.experience)];
  const view = Boolean(layout);
  const ext = {
    name: nameOf(title),
    title,
    sources: calculateSources(org, site, path),
    icon: text(row.icon),
    // Panels load inline in the tools panel, like the inline plugins of the document editors.
    experience: view ? EXPERIENCE.VIEW : 'inline',
    schemas: list(row.schemas),
    org,
  };
  if (!view) return ext;
  return { ...ext, layout, group: text(row.group) };
}

/** Whether the extension is offered for documents of `schemaName`; no schemas means all. */
export function appliesTo(ext, schemaName) {
  return !ext.schemas?.length || ext.schemas.includes(schemaName);
}

/** Whether the extension is a header view, as opposed to a tools panel app. */
export const isView = (ext) => ext.experience === EXPERIENCE.VIEW;

/**
 * The extensions of the org and site `sc-library` sheets. A site row replaces the org row
 * with the same title. An unreadable config yields no extensions.
 * @returns {Promise<object[]>}
 */
export async function fetchFormExtensions({ org, site } = {}) {
  if (!org || !site) return [];
  try {
    const configs = await Promise.all(fetchDaConfigs({ org, site }));
    const seen = new Set();
    // fetchDaConfigs resolves org first: read the site first so it wins by name.
    return configs.filter((conf) => conf && !conf.error).reverse()
      .flatMap(getRows)
      .map((row) => toExtension(row, { org, site }))
      .filter((ext) => {
        if (!ext || seen.has(ext.name)) return false;
        seen.add(ext.name);
        return true;
      });
  } catch {
    return [];
  }
}
