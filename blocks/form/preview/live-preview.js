import { LitElement, html, nothing, repeat } from 'da-lit';
import { getNx2 } from '../../../scripts/utils.js';
import '../fields/picker.js';
import { spriteIcon } from '../icons.js';
import { resolveChannelUrl, DEVICES } from './channels.js';
import { draftMessage, isPreviewMessage, readyProtocol } from './messages.js';

const { loadStyle } = await import(`${getNx2()}/utils/utils.js`);
const [buttons, style] = await Promise.all([
  loadStyle(`${getNx2()}/styles/buttons.css`),
  loadStyle(import.meta.url),
]);

class LivePreview extends LitElement {
  static properties = {
    context: { attribute: false },
    channels: { attribute: false },
    data: { attribute: false },
    active: { type: Boolean },
    error: { type: String },
    loading: { type: Boolean },
    _index: { state: true },
    _url: { state: true },
    _status: { state: true },
    _generation: { state: true },
  };

  constructor() {
    super();
    this.channels = [];
    this.active = true;
    this._index = 0;
    this._generation = 0;
    this._status = '';
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [buttons, style];
    window.addEventListener('message', this._receive);
    if (this._url) this._navigate();
    this.requestUpdate();
  }

  disconnectedCallback() {
    window.removeEventListener('message', this._receive);
    this._resizeObserver?.disconnect();
    this._viewport = null;
    this._clearTimers();
    this._protocol = null;
    super.disconnectedCallback();
  }

  _clearTimers() {
    clearTimeout(this._draftTimer);
    clearTimeout(this._readyTimer);
  }

  _waitForReady() {
    clearTimeout(this._readyTimer);
    this._readyTimer = setTimeout(() => {
      this._status = 'Live updates unavailable. The app must allow embedding and connect a draft receiver. Try Reload or Open in new tab.';
    }, 12000);
  }

  willUpdate(changed) {
    if (changed.has('context') || changed.has('channels')) {
      this._index = 0;
      this._navigate();
    } else if (changed.has('data') || changed.has('active')) {
      this._scheduleDraft();
    }
  }

  updated(changed) {
    const viewport = this.shadowRoot.querySelector('.viewport');
    const changedViewport = viewport !== this._viewport;
    if (changedViewport) {
      this._resizeObserver?.disconnect();
      this._viewport = viewport;
      if (viewport) {
        this._resizeObserver = new ResizeObserver(() => this._fitDevice());
        this._resizeObserver.observe(viewport);
      }
    }
    if (changedViewport || changed.has('channels') || changed.has('_index')) this._fitDevice();
  }

  _fitDevice() {
    const viewport = this._viewport;
    const frame = viewport?.querySelector('.device-frame');
    const channel = this.channels?.[this._index];
    if (!frame || !channel) return;
    const device = DEVICES[channel.device] ?? DEVICES.phone;
    const padding = getComputedStyle(viewport);
    const border = getComputedStyle(frame);
    const width = viewport.clientWidth - parseFloat(padding.paddingLeft)
      - parseFloat(padding.paddingRight) - parseFloat(border.borderLeftWidth)
      - parseFloat(border.borderRightWidth);
    const height = viewport.clientHeight - parseFloat(padding.paddingTop)
      - parseFloat(padding.paddingBottom) - parseFloat(border.borderTopWidth)
      - parseFloat(border.borderBottomWidth);
    if (width <= 0 || height <= 0) return;
    viewport.style.setProperty('--preview-scale', String(Math.min(width / device.width, height / device.height, 1)));
  }

  _navigate() {
    this._clearTimers();
    this._protocol = null;
    this._connecting = false;
    this._generation += 1;
    this._url = '';
    this._status = '';
    const channel = this.channels?.[this._index];
    if (!channel || !this.context) return;
    try {
      this._url = resolveChannelUrl(channel, this.context);
      this._status = 'Loading preview…';
      this._waitForReady();
    } catch (error) {
      this._status = `Unable to open preview: ${error.message}`;
    }
  }

  _receive = (event) => {
    const frame = this.shadowRoot.querySelector('iframe');
    if (!isPreviewMessage(event, frame, this._url)) return;
    const message = event.data;
    const acknowledged = this._connecting && message?.v === 1
      && ((message.type === 'sc:page' && message.site === `${this.context.org}/${this.context.site}`)
        || (message.type === 'sc:connected' && message.org === this.context.org
          && message.site === this.context.site && message.path === this.context.path));
    const protocol = acknowledged ? 'sc' : readyProtocol(message);
    if (!protocol || (this._protocol && this._protocol !== protocol)) return;
    if (protocol === 'sc' && !acknowledged) {
      clearTimeout(this._draftTimer);
      this._protocol = null;
      this._connecting = true;
      this._status = 'Connecting live updates…';
      this._waitForReady();
      frame.contentWindow.postMessage({ v: 1, type: 'sc:connect', edit: false, accepts: false }, new URL(this._url).origin);
      return;
    }
    this._protocol = protocol;
    this._connecting = false;
    clearTimeout(this._readyTimer);
    this._status = 'Draft updates connected';
    this._scheduleDraft();
  };

  _scheduleDraft() {
    clearTimeout(this._draftTimer);
    if (!this.active || !this._protocol) return;
    this._draftTimer = setTimeout(() => {
      if (!this.isConnected || !this.active || !this._protocol || !this.data) return;
      const frame = this.shadowRoot.querySelector('iframe');
      frame?.contentWindow?.postMessage(
        draftMessage(this._protocol, this.context, this.data),
        new URL(this._url).origin,
      );
    }, 250);
  }

  _select(event) {
    this._index = Number(event.target.value);
    this._navigate();
  }

  render() {
    if (this.error) return html`<p role="alert">${this.error}</p>`;
    if (this.loading) return html`<p role="status">Loading preview channels…</p>`;
    if (!this.channels?.length) {
      return html`<div class="empty" role="status"><h2>No preview channel</h2>
        <p>Add a matching or generic channel in the site's Channels configuration.</p></div>`;
    }
    const channel = this.channels[this._index];
    const device = DEVICES[channel.device] ?? DEVICES.phone;
    return html`
      <header class="toolbar">
        <ew-form-picker class="channel-picker" label="Preview channel"
          @change=${this._select} .value=${String(this._index)}>
          ${this.channels.map((item, index) => html`
            <option value=${index}>${item.label}</option>`)}
        </ew-form-picker>
        <div class="actions" role="group" aria-label="Preview actions">
          <span class="device">${channel.device}</span>
          ${this._url ? html`<a class="nx-action-btn-icon" href=${this._url}
            target="_blank" rel="noopener noreferrer" aria-label="Open preview in a new tab"
            title="Open preview in a new tab">${spriteIcon('openin')}</a>` : nothing}
          <button class="nx-action-btn-icon" type="button" aria-label="Reload preview"
            title="Reload preview" @click=${this._navigate}>${spriteIcon('refresh')}</button>
        </div>
      </header>
      <p class="status" role="status">${this._status}</p>
      <div class="viewport">
        ${this._url ? html`
          <div class="device-frame"
            style=${`--preview-width: ${device.width}px; --preview-height: ${device.height}px`}>
            ${repeat([this._generation], (generation) => generation, () => html`
              <iframe title=${`${channel.label} preview`}
                src=${this._url}
                sandbox="allow-scripts allow-same-origin allow-forms"
                referrerpolicy="no-referrer"
                @error=${() => { this._status = 'Unable to load preview. Try Reload or Open in new tab.'; }}
              ></iframe>`)}
          </div>` : nothing}
      </div>`;
  }
}

customElements.define('ew-form-live-preview', LivePreview);
