import { LitElement, html, nothing, repeat } from 'da-lit';
import { getNx } from '../../../scripts/utils.js';
import { ensurePreviewProxySession, toPreviewProxyUrl } from '../preview-proxy.js';
import { getPreviewOrigin } from '../preview-url.js';

const { loadStyle, hashChange } = await import(`${getNx()}/utils/utils.js`);
const { PANEL_EVENT } = await import(`${getNx()}/utils/panel.js`);

const style = await loadStyle(import.meta.url);

function pageContextKey(source, { org, site, path } = {}) {
  if (!org || !site) return null;
  return JSON.stringify([org, site, path || '', source || '']);
}

/**
 * Hosts one configured extension in an editor panel. The editor supplies `connect`, which wires
 * the extension's message channel once its iframe loads and resolves to a teardown function.
 * Out-of-the-box library extensions render `<ew-panel-library>`, which the editor registers.
 */
class EwPanelExtension extends LitElement {
  static properties = {
    extension: { attribute: false },
    connect: { attribute: false },
    _hashState: { state: true },
    _iframeSrc: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
    this._unsubHash = hashChange.subscribe((state) => {
      const source = this.extension?.sources?.[0];
      const previousKey = pageContextKey(source, this._hashState);
      const nextKey = pageContextKey(source, state);
      if (previousKey && previousKey !== nextKey && !this.extension?.ootb) {
        this._resetChannel();
        const iframe = this.shadowRoot.querySelector('.ext-iframe');
        if (iframe) iframe.style.display = 'none';
      }
      this._hashState = state;
    });
    this._prepareIframeSrc();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._unsubHash?.();
    this._resetChannel();
  }

  updated(changed) {
    if (changed.has('extension')) this._prepareIframeSrc();
  }

  _resetChannel() {
    this._channelGeneration = (this._channelGeneration || 0) + 1;
    this._destroyChannel?.();
    this._destroyChannel = undefined;
  }

  async _prepareIframeSrc() {
    const source = this.extension?.sources?.[0];
    if (!source || this.extension?.ootb) {
      this._iframeSrc = source;
      return;
    }
    const proxyOpts = { getUrl: getPreviewOrigin, currentOrg: this.extension?.org };
    const iframeSrc = toPreviewProxyUrl(source, proxyOpts);
    await ensurePreviewProxySession(iframeSrc, proxyOpts);
    if (source === this.extension?.sources?.[0]) this._iframeSrc = iframeSrc;
  }

  async _handlePluginLoad({ target }) {
    const generation = (this._channelGeneration || 0) + 1;
    this._channelGeneration = generation;
    this._destroyChannel?.();
    this._destroyChannel = undefined;
    if (!this.connect) return;
    const hashState = this._hashState || {};
    const destroy = await this.connect({
      iframe: target,
      hashState,
      onClose: () => this.dispatchEvent(
        new CustomEvent(PANEL_EVENT.CLOSE, { bubbles: true, composed: true }),
      ),
    });
    if (generation !== this._channelGeneration
      || target !== this.shadowRoot.querySelector('.ext-iframe')) {
      destroy();
      return;
    }
    this._destroyChannel = destroy;
  }

  render() {
    const ext = this.extension;
    if (!ext) return nothing;

    if (ext.ootb) {
      return html`<ew-panel-library .extension=${ext}></ew-panel-library>`;
    }

    const contextKey = pageContextKey(ext.sources?.[0], this._hashState);
    if (!contextKey || !this._iframeSrc) return nothing;

    return repeat([contextKey], (key) => key, () => html`
      <iframe
        class="ext-iframe"
        src=${this._iframeSrc}
        title=${ext.title}
        allow="clipboard-write *"
        @load=${this._handlePluginLoad}
      ></iframe>
    `);
  }
}

if (!customElements.get('ew-panel-extension')) {
  customElements.define('ew-panel-extension', EwPanelExtension);
}
