import { formEvents } from '../events.js';
import { appliesTo, fetchFormExtensions, isView } from '../utils/extensions-config.js';
import { toPreviewProxyUrl } from '../../shared/preview-proxy.js';
import { getPreviewOrigin, normalizeBranch } from '../../shared/preview-url.js';

// The form has no branch picker: report the `?ref=` code branch like canvas does before it
// resolves one, `main` otherwise.
function getSiteBranch() {
  const ref = new URLSearchParams(window.location.search).get('ref');
  return normalizeBranch(ref && ref !== 'local' ? ref : 'main');
}

/**
 * Wires a form extension iframe to the shared extension channel, plus `liveData`: the form's
 * document data and selection, pushed on every change, and the actions of `actions.js`. Panels
 * and header views connect the same way, and the handshake names the structured content editor.
 */
export async function connectFormExtension({ iframe, hashState, onClose }) {
  const { org, site } = hashState;
  if (!org || !site || !iframe.contentWindow) return () => { };
  const modules = await Promise.all([
    import('../../shared/extensions/channel.js'),
    import('./live-data.js'),
    import('./actions.js'),
  ]);
  const [{ createExtensionChannel }, { createLiveData }, { createFormActions }] = modules;
  const liveData = createLiveData({ path: hashState.path });
  const actions = createFormActions({ path: hashState.path, onWrite: liveData.markOwn });
  const { destroy } = await createExtensionChannel({
    iframe,
    hashState,
    getBranch: getSiteBranch,
    capabilities: { liveData: 1, setSelection: 1, setValue: 1 },
    editor: 'structured-content',
    onMessage: (data, port) => liveData.onMessage(data, port) || actions.onMessage(data, port),
    onClose,
  });
  return () => {
    liveData.destroy();
    destroy();
  };
}

const schemaOf = (state) => state?.document?.metadata?.schemaName;

/**
 * Shows a panel extension only while the open document's schema is one of its `schemas`. The
 * shared tool panel lists its views once per site, so the form gates the content instead.
 */
class SchemaGate extends HTMLElement {
  connectedCallback() {
    this._unsubscribe = formEvents.formState.subscribe((state) => this._show(schemaOf(state)));
  }

  disconnectedCallback() {
    this._unsubscribe?.();
    this.replaceChildren();
  }

  _show(schemaName) {
    if (schemaName && appliesTo(this.extension, schemaName)) {
      if (!this.content.isConnected) this.replaceChildren(this.content);
      return;
    }
    const note = document.createElement('p');
    note.className = 'ew-form-extension-note';
    note.textContent = schemaName
      ? `${this.extension.title} is not set up for the ${schemaName} schema.`
      : `Open a document to use ${this.extension.title}.`;
    this.replaceChildren(note);
  }
}
if (!customElements.get('ew-form-schema-gate')) customElements.define('ew-form-schema-gate', SchemaGate);

/** A panel extension as a tool panel view, shown in `<ew-panel-extension>` like canvas does. */
function toPanelView(ext) {
  const proxyOpts = { getUrl: getPreviewOrigin, currentOrg: ext.org };
  return {
    id: ext.name,
    label: ext.title,
    section: 'Extensions',
    cacheKey: JSON.stringify(ext.sources),
    experience: ext.experience,
    sources: ext.sources.map((source) => toPreviewProxyUrl(source, proxyOpts)),
    icon: toPreviewProxyUrl(ext.icon, proxyOpts),
    load: async () => {
      await import('../../shared/extensions/ew-panel-extension.js');
      return Object.assign(document.createElement('ew-panel-extension'), {
        extension: ext,
        connect: connectFormExtension,
      });
    },
  };
}

/** The panel extensions of the `sc-library` sheet, as tool panel views. */
export async function getExtensionViews(context) {
  return (await fetchFormExtensions(context))
    .filter((ext) => !isView(ext))
    .map((ext) => {
      const view = toPanelView(ext);
      if (!ext.schemas.length) return view;
      const { load } = view;
      view.load = async () => Object.assign(document.createElement('ew-form-schema-gate'), {
        extension: ext,
        content: await load(),
      });
      return view;
    });
}
