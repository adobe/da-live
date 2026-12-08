// The DA source document behind a form: an `.html` document, or a `.json` document on a
// Helix 6 site. The format is resolved once, in `detailsFromContext`, and carried on the
// details as their `extension`.

/** Matches the slashes a locator path starts with. */
const LEADING_SLASHES = /^\/+/;

/** The extension of the DA source document behind a form. */
export const HTML_EXTENSION = '.html';

/** The extension of the DA source document behind a form on a Helix 6 site. */
export const JSON_EXTENSION = '.json';

/**
 * Returns the source extension a path names.
 * @param {string} path The document path.
 * @returns {string|undefined} `.html` or `.json`, or undefined when the path names neither.
 */
function getSourceExtension(path) {
  const lowerPath = path.toLowerCase();
  return [HTML_EXTENSION, JSON_EXTENSION].find((extension) => lowerPath.endsWith(extension));
}

/**
 * Answers whether the source of the context depends on the Helix version of its site,
 * because its path names no extension.
 * @param {{ org?: string, repo?: string, path?: string }} [context] The editor context.
 * @returns {boolean} Whether the site must be checked for Helix 6.
 */
export function needsHelixCheck(context) {
  return Boolean(context?.org && context?.repo && context?.path)
    && !getSourceExtension(String(context.path));
}

/**
 * Derives the legacy `details` shape the form utils expect from the EW supplied `ctx`. The
 * DA source is the `.html` document at `ctx.path`, or the `.json` document on a Helix 6
 * site. A path that names its `.html` or `.json` extension keeps it. `parent` and `name`
 * match the upload context Canvas uses.
 * @param {{ org?: string, repo?: string, path?: string }} [context] The editor context,
 *   where `path` is the full `org/site/path` locator.
 * @param {{ hlx6?: boolean }} [options] Whether the site is a Helix 6 site.
 * @returns {object|null} The document details, with the `extension` of the source, or null
 *   when the context is incomplete.
 */
export function detailsFromContext(context, { hlx6 = false } = {}) {
  if (!context?.org || !context?.repo || !context?.path) {
    return null;
  }

  const absolutePath = `/${String(context.path).replace(LEADING_SLASHES, '')}`;
  const namedExtension = getSourceExtension(absolutePath);
  const extension = namedExtension ?? (hlx6 ? JSON_EXTENSION : HTML_EXTENSION);
  const fullpath = namedExtension ? absolutePath : `${absolutePath}${extension}`;
  const separatorIndex = fullpath.lastIndexOf('/');
  return {
    owner: context.org,
    repo: context.repo,
    parent: fullpath.slice(0, separatorIndex),
    name: fullpath.slice(separatorIndex + 1, -extension.length),
    fullpath,
    sourceUrl: fullpath,
    extension,
  };
}
