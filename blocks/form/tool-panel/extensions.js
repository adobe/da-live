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
 * Wires a form extension iframe to the shared extension channel, plus `liveData`: the form's
 * document data, pushed on every edit.
 */
export async function connectFormExtension({ iframe, hashState, onClose }) {
  const { org, site } = hashState;
  if (!org || !site || !iframe.contentWindow) return () => { };
  const [{ createExtensionChannel }, { createLiveData }] = await Promise.all([
    import('../../shared/extensions/channel.js'),
    import('./live-data.js'),
  ]);
  const liveData = createLiveData({ path: hashState.path });
  const { destroy } = await createExtensionChannel({
    iframe,
    hashState,
    getBranch: getSiteBranch,
    capabilities: { liveData: 1 },
    onMessage: liveData.onMessage,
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
