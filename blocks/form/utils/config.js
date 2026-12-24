import { getNx2 } from '../../../scripts/utils.js';

const { getConfigValue } = await import(`${getNx2()}/utils/daConfig.js`);

export const JSON_PREVIEW_KEY = 'editor.structuredContent.jsonPreview';

export async function isJsonPreviewEnabled({ org, site }) {
  const value = await getConfigValue({ org, site, key: JSON_PREVIEW_KEY });
  return String(value ?? '').trim().toLowerCase() !== 'false';
}

/** An absolute https URL without whitespace. */
export const HTTPS_URL = /^https:\/\/\S+$/i;

/** The keys of the pages the workspace Send button opens for a form, by meta tag name. */
export const OPEN_URL_KEYS = Object.freeze({
  'preview-url': 'editor.structuredContent.previewUrl',
  'live-url': 'editor.structuredContent.liveUrl',
});

/**
 * Fills the form placeholders of an open URL template. `${aemPath}` is left for the Send
 * button, which fills it with the deployed path.
 * @param {string} template The configured URL, e.g. `https://app.example/${schema}/${slug}`.
 * @param {{ path: string, slug: string, schema: string }} values The document's path in the
 *   site without its extension, its name and its schema name.
 * @returns {string} The URL with `${path}`, `${slug}` and `${schema}` filled in.
 */
export function fillOpenUrl(template, { path, slug, schema }) {
  const values = { path, slug, schema };
  return template.replace(/\$\{(path|slug|schema)\}/g, (_, name) => values[name] ?? '');
}

/**
 * The pages the Send button opens after a preview or a publish of a form, from the site's
 * config (site overrides org). A missing key keeps the default page, the record's JSON.
 * @param {object} options The document.
 * @param {string} options.org The org.
 * @param {string} options.site The site.
 * @param {{ path: string, slug: string, schema: string }} options.values The placeholders.
 * @returns {Promise<Object<string, string>>} The filled URLs, by meta tag name.
 */
export async function getOpenUrls({ org, site, values }) {
  const entries = await Promise.all(Object.entries(OPEN_URL_KEYS).map(async ([name, key]) => {
    const template = String(await getConfigValue({ org, site, key }) ?? '').trim();
    // Only an https:// page replaces the default, never a script or relative URL.
    return HTTPS_URL.test(template) ? [name, fillOpenUrl(template, values)] : null;
  }));
  return Object.fromEntries(entries.filter(Boolean));
}
