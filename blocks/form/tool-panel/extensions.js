import { fetchConfiguredExtensions, isPreviewExtension } from '../../shared/extensions/config.js';
import { isFormExperience } from '../../shared/extensions/experiences.js';
import { createExtensionView } from '../../shared/extensions/panel-view.js';
import { normalizeBranch } from '../../shared/preview-url.js';

// The form has no branch picker: report the `?ref=` code branch like canvas does before it
// resolves one, `main` otherwise.
function getSiteBranch() {
  const ref = new URLSearchParams(window.location.search).get('ref');
  return normalizeBranch(ref && ref !== 'local' ? ref : 'main');
}

/**
 * The `previewSupport` answer of a preview app, `{ supported, schemaName? }`, or null for any
 * other message.
 */
export function toPreviewSupport({ action, supported, schemaName } = {}) {
  if (action !== 'previewSupport' || typeof supported !== 'boolean') return null;
  return { supported, schemaName: typeof schemaName === 'string' ? schemaName : undefined };
}

/**
 * Wires a form extension iframe to the shared extension channel, plus `liveData`: the form's
 * document data, pushed on every edit. With `onPreviewSupport`, the extension is a preview app
 * and may answer whether it shows the document's schema (`previewSupport`).
 */
export async function connectFormExtension({ iframe, hashState, onClose, onPreviewSupport }) {
  const { org, site } = hashState;
  if (!org || !site || !iframe.contentWindow) return () => { };
  const [{ createExtensionChannel }, { createLiveData }] = await Promise.all([
    import('../../shared/extensions/channel.js'),
    import('./live-data.js'),
  ]);
  const liveData = createLiveData({ path: hashState.path });
  const onMessage = (data, port) => {
    const support = onPreviewSupport && toPreviewSupport(data);
    if (support) {
      onPreviewSupport(support);
      return true;
    }
    return liveData.onMessage(data, port);
  };
  const { destroy } = await createExtensionChannel({
    iframe,
    hashState,
    getBranch: getSiteBranch,
    capabilities: onPreviewSupport ? { liveData: 1, previewSupport: 1 } : { liveData: 1 },
    onMessage,
    onClose,
  });
  return () => {
    liveData.destroy();
    destroy();
  };
}

/**
 * The configured extensions (`library` sheet plugin rows) of the form: only the rows with an
 * `sc-*` experience, so the document plugins and library content stay out of it.
 */
async function getFormExtensions({ org, site }) {
  if (!org || !site) return [];
  try {
    const { extensions } = await fetchConfiguredExtensions(org, site);
    return extensions.filter(isFormExperience);
  } catch {
    return [];
  }
}

/** The `sc-toolbar` extensions, as tool panel views. */
export async function getExtensionViews(context) {
  return (await getFormExtensions(context))
    .filter((ext) => !isPreviewExtension(ext))
    .map((ext) => createExtensionView(ext, { section: 'Extensions', connect: connectFormExtension }));
}

/** The `sc-live-preview` extensions, which the form shows as views of its own. */
export async function getPreviewExtensions(context) {
  return (await getFormExtensions(context)).filter(isPreviewExtension);
}
