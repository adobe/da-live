// The DA source document behind a form: an `.html` document, or a `.json` document on a
// Helix 6 site. The site's Helix 6 check decides the format once, in `detailsFromContext`,
// and the details carry it as `hlx6` and as the `extension` of the source.

/** Matches the slashes a locator path starts with. */
const LEADING_SLASHES = /^\/+/;

/** The extension of the DA source document behind a form. */
export const HTML_EXTENSION = '.html';

/** The extension of the DA source document behind a form on a Helix 6 site. */
export const JSON_EXTENSION = '.json';

/** Matches a source extension at the end of a path. */
const SOURCE_EXTENSION = /\.(html|json)$/i;

/**
 * Derives the legacy `details` shape the form utils expect from the EW supplied `ctx`. The
 * DA source is the `.json` document at `ctx.path` on a Helix 6 site, and the `.html`
 * document elsewhere. A `.html` or `.json` extension in the path is replaced by the one of
 * the site. `parent` and `name` match the upload context Canvas uses.
 * @param {{ org?: string, repo?: string, path?: string }} [context] The editor context,
 *   where `path` is the full `org/site/path` locator.
 * @param {{ hlx6?: boolean }} [options] Whether the site is a Helix 6 site.
 * @returns {object|null} The document details, with `hlx6` and the `extension` of the
 *   source, or null when the context is incomplete.
 */
export function detailsFromContext(context, { hlx6 = false } = {}) {
  if (!context?.org || !context?.repo || !context?.path) {
    return null;
  }

  const path = `/${String(context.path).replace(LEADING_SLASHES, '').replace(SOURCE_EXTENSION, '')}`;
  const extension = hlx6 ? JSON_EXTENSION : HTML_EXTENSION;
  const fullpath = `${path}${extension}`;
  const separatorIndex = fullpath.lastIndexOf('/');
  return {
    owner: context.org,
    repo: context.repo,
    parent: fullpath.slice(0, separatorIndex),
    name: fullpath.slice(separatorIndex + 1, -extension.length),
    fullpath,
    sourceUrl: fullpath,
    extension,
    hlx6,
  };
}
