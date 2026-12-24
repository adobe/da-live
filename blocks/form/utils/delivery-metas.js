/**
 * The meta tags of the /form page that point the workspace preview and live links at the
 * da-sc worker, which converts an `.html` document to JSON. A `.json` document is
 * delivered as is, so its links are the plain `.aem.page` and `.aem.live` ones.
 */
const DA_SC_URL_METAS = ['preview-url', 'live-url'];

/** The meta tags removed while a `.json` document is open, kept to restore them. */
const removedUrlMetas = new Map();

/**
 * The meta tags pointed at the site's own pages, with the content to restore: a tag the
 * form added has none and is removed instead.
 */
const openUrlMetas = new Map();

/** Puts back the meta tags `applyOpenUrls` changed or added. */
function restoreOpenUrls() {
  openUrlMetas.forEach(({ meta, content }) => {
    if (content === undefined) meta.remove();
    else meta.content = content;
  });
  openUrlMetas.clear();
}

/**
 * Removes the da-sc preview and live meta tags while a `.json` document is open, and
 * restores them otherwise. Pages set by `applyOpenUrls` are reset first.
 * @param {boolean} isJson Whether the open document is a `.json` document.
 */
export function syncDeliveryUrlMetas(isJson) {
  restoreOpenUrls();
  DA_SC_URL_METAS.forEach((name) => {
    const meta = document.head.querySelector(`meta[name="${name}"]`);
    if (isJson && meta) {
      removedUrlMetas.set(name, meta);
      meta.remove();
    } else if (!isJson && !meta && removedUrlMetas.has(name)) {
      document.head.append(removedUrlMetas.get(name));
      removedUrlMetas.delete(name);
    }
  });
}

/**
 * Points the preview and live meta tags at the site's own pages, so the Send button opens
 * the page an author changed instead of its JSON. A tag without a URL is left as it is.
 * @param {Object<string, string>} urls The URLs, by meta tag name (`preview-url`, `live-url`).
 */
export function applyOpenUrls(urls) {
  restoreOpenUrls();
  DA_SC_URL_METAS.filter((name) => urls[name]).forEach((name) => {
    let meta = document.head.querySelector(`meta[name="${name}"]`);
    const content = meta?.content;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = name;
      document.head.append(meta);
    }
    openUrlMetas.set(name, { meta, content });
    meta.content = urls[name];
  });
}
