/**
 * The meta tags of the /form page that point the workspace preview and live links at the
 * da-sc worker, which converts an `.html` document to JSON. A `.json` document is
 * delivered as is, so its links are the plain `.aem.page` and `.aem.live` ones.
 */
const DA_SC_URL_METAS = ['preview-url', 'live-url'];

/** The meta tags removed while a `.json` document is open, kept to restore them. */
const removedUrlMetas = new Map();

/**
 * Removes the da-sc preview and live meta tags while a `.json` document is open, and
 * restores them otherwise.
 * @param {boolean} isJson Whether the open document is a `.json` document.
 */
export function syncDeliveryUrlMetas(isJson) {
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
