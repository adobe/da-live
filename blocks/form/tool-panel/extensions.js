import { formEvents } from '../events.js';
import { appliesTo, fetchFormExtensions, isView } from '../utils/extensions-config.js';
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

/** The panel extensions of the `structured-content-extensions` sheet, as tool panel views. */
export async function getExtensionViews(context) {
  return (await fetchFormExtensions(context))
    .filter((ext) => !isView(ext))
    .map((ext) => {
      const view = createExtensionView(ext, { section: 'Extensions', connect: connectFormExtension });
      if (!ext.schemas.length) return view;
      const { load } = view;
      view.load = async () => Object.assign(document.createElement('ew-form-schema-gate'), {
        extension: ext,
        content: await load(),
      });
      return view;
    });
}

/** The view extensions, which the form shows in its header switch. */
export async function getPreviewExtensions(context) {
  return (await fetchFormExtensions(context)).filter(isView);
}
