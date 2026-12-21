import { LitElement, html, nothing } from 'da-lit';
import { getNx, getNx2, sanitizeName } from '../../../scripts/utils.js';
import getSheet from '../../shared/sheet.js';
import { getPreviewOrigin, fetchWysiwygCookie } from '../editor-utils/editor-utils.js';
import { initIms as loadIms } from '../../shared/utils.js';
import { toolbarController } from '../editor-utils/toolbar-controller.js';
import { MESSAGE_TYPES } from '../utils/quick-edit-messages.js';
import { canvasBus } from '../utils/canvas-bus.js';
import { VIEWPORTS } from './constants.js';
import { isLocalUploadDisabled } from '../utils/local-upload.js';

const { loadStyle } = await import(`${getNx()}/utils/utils.js`);

const [style, buttons] = await Promise.all([
  loadStyle(import.meta.url),
  getSheet(`${getNx2()}/styles/buttons.css`),
]);

const QUICK_EDIT_INIT_INTERVAL_MS = 400;
const QUICK_EDIT_INIT_MAX_ATTEMPTS = 25;
const DEVICE_PREVIEW_CONNECTION_TIMEOUT_MS = 30000;
const DEVICE_PREVIEW_RENDER_TIMEOUT_MS = 60000;

const WYSIWYG_PORT_READY_ATTR = 'data-nx-wysiwyg-port-ready';

function buildQuickEditInitPayload({
  org, repo, path, branch = 'main', canWrite = false, disableLocalUpload = false,
}) {
  const pathWithoutOrgRepo = path.split('/').slice(2).join('/');
  const pathname = pathWithoutOrgRepo ? `/${pathWithoutOrgRepo}` : '/';
  return {
    config: {
      mountpoint: `${getPreviewOrigin(org, repo, branch)}/${org}/${repo}`,
      canWrite,
      disableLocalUpload,
    },
    location: { pathname },
  };
}

async function tryLoadWysiwygPreviewCookies({ org, repo, path, branch, getCurrentCtx }) {
  try {
    const token = (await loadIms())?.accessToken?.token;
    if (!token) {
      // eslint-disable-next-line no-console
      console.warn('[ew-editor-wysiwyg] Preview cookies: no auth token, proceeding without cookies');
    } else {
      await fetchWysiwygCookie({ org, repo, token, branch }).catch((e) => {
        // eslint-disable-next-line no-console
        console.warn('[ew-editor-wysiwyg] Preview cookies failed, proceeding without cookies', e);
      });
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[ew-editor-wysiwyg] Preview cookie setup failed, proceeding without cookies', e);
  }
  const cur = getCurrentCtx();
  return cur?.org === org && cur?.repo === repo && cur?.path === path;
}

export class EwEditorWysiwyg extends LitElement {
  static properties = {
    ctx: { type: Object },
    canWrite: { type: Boolean },
    _cookieReady: { state: true },
    _previewError: { state: true },
    _devicePreviewReady: { state: true },
    previewActive: { type: Boolean },
    previewBody: { attribute: false },
    _device: { state: true },
    _rotated: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style, buttons];
    this._unsubscribeEditorActive = canvasBus.editorViewState.subscribe(({ view }) => {
      this._canvasActiveView = view;
      this._syncCanvasVisibility();
    });
    this._syncCanvasVisibility();
    this._syncDevicePreviewSize();
  }

  disconnectedCallback() {
    this._unsubscribeEditorActive?.();
    this._clearQuickEditRetry();
    this._previewResizeObserver?.disconnect();
    cancelAnimationFrame(this._previewResizeFrame);
    this._previewArea = undefined;
    super.disconnectedCallback();
  }

  get _iframeSrc() {
    const { org, repo, path } = this.ctx ?? {};
    if (!org || !repo || !path || !this._cookieReady) return null;
    const segments = path.split('/');
    const pathWithoutOrgRepo = segments.slice(2).join('/');
    const encodedPath = pathWithoutOrgRepo.split('/').map(encodeURIComponent).join('/');
    const base = `${getPreviewOrigin(org, repo, this._wysiwygBranch ?? 'main')}/${encodedPath}?rum=off&consent=disabled`;
    if (this.previewActive) return `${base}&dapreview=on`;
    const params = new URLSearchParams(window.location.search);
    const quickEdit = params.get('quick-edit') || sanitizeName(params.get('nx')) || 'on';
    return `${base}&quick-edit=${encodeURIComponent(quickEdit)}&controller=parent`;
  }

  _disposeQuickEditLocalPort() {
    if (!this._quickEditLocalPort) return;
    try {
      this._quickEditLocalPort.onmessage = null;
      this._quickEditLocalPort.close();
    } catch {
      /* ignore */
    }
    this._quickEditLocalPort = null;
  }

  _clearQuickEditRetry() {
    if (this._quickEditInitRetryId) {
      clearInterval(this._quickEditInitRetryId);
      this._quickEditInitRetryId = null;
    }
    clearTimeout(this._devicePreviewTimeoutId);
    this._devicePreviewTimeoutId = null;
    this._disposeQuickEditLocalPort();
  }

  _syncCanvasVisibility() {
    const view = this._canvasActiveView ?? 'layout';
    const showWysiwyg = view === 'layout' || view === 'split';
    this.hidden = !showWysiwyg;
  }

  _resetCookieStateForCtxChange() {
    this._clearQuickEditRetry();
    this._cookieReady = false;
    this._devicePreviewReady = false;
    this._previewError = false;
  }

  willUpdate(changed) {
    if (changed.has('previewActive')) {
      this._clearQuickEditRetry();
      this._devicePreviewReady = false;
      this._previewError = false;
      this.removeAttribute(WYSIWYG_PORT_READY_ATTR);
      toolbarController.setIframe(null);
      canvasBus.toolbarSurfaceRequest.emit({ surface: 'wysiwyg', active: false });
    }
  }

  updated(changed) {
    super.updated(changed);
    this._syncDevicePreviewSize();
    if (!changed.has('ctx')) return;
    this.removeAttribute(WYSIWYG_PORT_READY_ATTR);
    this._resetCookieStateForCtxChange();
    this._syncCanvasVisibility();
    const { ctx } = this;
    const { org, repo, path, branchPromise } = ctx ?? {};
    if (!org || !repo || !path || !branchPromise) return;

    // Fetched alongside the cookie, so it is known before the iframe renders and sends INIT.
    const noUpload = isLocalUploadDisabled({ org, site: repo });
    branchPromise.then((branch) => {
      if (this.ctx !== ctx || !this.isConnected) return false;
      this._wysiwygBranch = branch;
      return tryLoadWysiwygPreviewCookies({
        org,
        repo,
        path,
        branch,
        getCurrentCtx: () => this.ctx,
      });
    }).then(async (ok) => {
      const disableLocalUpload = await noUpload;
      if (!ok || this.ctx !== ctx || !this.isConnected) return;
      this._disableLocalUpload = disableLocalUpload;
      this._cookieReady = true;
      this.requestUpdate();
    }).catch(() => {
      if (this.ctx === ctx && this.isConnected) this._previewError = true;
    });
  }

  _dispatchWysiwygPortReady(port) {
    this._clearQuickEditRetry();
    this.setAttribute(WYSIWYG_PORT_READY_ATTR, '');
    this._syncCanvasVisibility();
    const iframe = this.shadowRoot?.querySelector('iframe');
    canvasBus.wysiwygPortReady.emit({ port, iframe });
  }

  _scheduleQuickEditInitRetries(send) {
    let attempts = 0;
    this._quickEditInitRetryId = setInterval(() => {
      attempts += 1;
      if (attempts >= QUICK_EDIT_INIT_MAX_ATTEMPTS) {
        this._clearQuickEditRetry();
        return;
      }
      send();
    }, QUICK_EDIT_INIT_INTERVAL_MS);
  }

  _postQuickEditInitToIframe({ iframe, config, location, onReady }) {
    this._disposeQuickEditLocalPort();
    const { port1, port2 } = new MessageChannel();
    this._quickEditLocalPort = port1;
    port1.onmessage = (ev) => {
      // @deprecated flat `ready` — prefer `type === MESSAGE_TYPES.READY` (da-nx now sends both).
      const isReady = ev.data?.type === MESSAGE_TYPES.READY || ev.data?.ready === true;
      if (!isReady) return;
      this._quickEditLocalPort = null;
      onReady(port1);
    };
    try {
      // @deprecated top-level init/location — prefer type/payload. Kept so the quick-edit
      // iframe script (da-nx) keeps working until it migrates.
      iframe.contentWindow.postMessage({
        init: config,
        location,
        type: MESSAGE_TYPES.INIT,
        payload: { config, location },
      }, '*', [port2]);
    } catch (err) {
      this._disposeQuickEditLocalPort();
      // eslint-disable-next-line no-console
      console.error('[ew-editor-wysiwyg] Error posting init to iframe', err);
    }
  }

  _loadDevicePreview(iframe) {
    let ready = false;
    const resetTimeout = () => {
      clearTimeout(this._devicePreviewTimeoutId);
      this._devicePreviewTimeoutId = setTimeout(() => {
        this._clearQuickEditRetry();
        this._previewError = ready ? 'rendering' : 'connection';
      }, ready ? DEVICE_PREVIEW_RENDER_TIMEOUT_MS : DEVICE_PREVIEW_CONNECTION_TIMEOUT_MS);
    };
    const send = () => {
      if (ready) return;
      this._disposeQuickEditLocalPort();
      const { port1, port2 } = new MessageChannel();
      this._quickEditLocalPort = port1;
      port1.onmessage = ({ data }) => {
        if (data.ready && !ready) {
          ready = true;
          clearInterval(this._quickEditInitRetryId);
          this._quickEditInitRetryId = null;
          resetTimeout();
          port1.postMessage({ set: 'body', body: this.previewBody });
        }
        if (data.updated && ready) {
          this._devicePreviewReady = true;
          this._clearQuickEditRetry();
        }
      };
      iframe.contentWindow.postMessage({ ready: true }, new URL(iframe.src).origin, [port2]);
    };
    send();
    this._quickEditInitRetryId = setInterval(send, QUICK_EDIT_INIT_INTERVAL_MS);
    resetTimeout();
  }

  _onIframeLoad(e) {
    const iframe = e?.target;
    const { org, repo, path } = this.ctx ?? {};
    if (!iframe?.contentWindow || !org || !repo || !path) return;
    if (this.previewActive) {
      this._clearQuickEditRetry();
      this._devicePreviewReady = false;
      this._loadDevicePreview(iframe);
      return;
    }

    toolbarController.setIframe(iframe);
    this.removeAttribute(WYSIWYG_PORT_READY_ATTR);
    this._clearQuickEditRetry();
    this._syncCanvasVisibility();

    const { config, location } = buildQuickEditInitPayload({
      org,
      repo,
      path,
      branch: this._wysiwygBranch ?? 'main',
      canWrite: this.canWrite === true,
      disableLocalUpload: this._disableLocalUpload === true,
    });
    const send = () => this._postQuickEditInitToIframe({
      iframe,
      config,
      location,
      onReady: (port) => this._dispatchWysiwygPortReady(port),
    });

    send();
    this._scheduleQuickEditInitRetries(send);
  }

  _onIframeFocus() {
    if (this.previewActive) return;
    const iframe = this.shadowRoot?.querySelector('iframe');
    canvasBus.toolbarSurfaceRequest.emit({ surface: 'wysiwyg', active: true, iframeEl: iframe });
  }

  _onIframeBlur() {
    if (this.previewActive) return;
    // Defer so focus can settle. If it landed on a toolbar (button/menu/dialog), keep
    // the wysiwyg surface active; otherwise the user has left the pane.
    setTimeout(() => {
      if (toolbarController.isFocusInToolbar()) return;
      canvasBus.toolbarSurfaceRequest.emit({ surface: 'wysiwyg', active: false });
    }, 0);
  }

  get _viewport() {
    const device = VIEWPORTS.find(({ value }) => value === (this._device ?? 'desktop'));
    const { width, height } = device;
    return this._rotated && device.value !== 'desktop'
      ? { ...device, width: height, height: width } : device;
  }

  _onDeviceChange({ detail }) {
    if (!VIEWPORTS.some(({ value }) => value === detail.value)) return;
    this._device = detail.value;
    this._rotated = false;
  }

  _syncDevicePreviewSize() {
    if (!this.isConnected) return;
    const area = this.shadowRoot.querySelector('.device-preview-area');
    if (area !== this._previewArea) {
      this._previewResizeObserver?.disconnect();
      cancelAnimationFrame(this._previewResizeFrame);
      this._previewArea = area;
      if (area) {
        this._previewResizeObserver = new ResizeObserver(() => {
          cancelAnimationFrame(this._previewResizeFrame);
          this._previewResizeFrame = requestAnimationFrame(() => this._syncDevicePreviewSize());
        });
        this._previewResizeObserver.observe(area);
      }
    }
    if (!area?.clientWidth || !area.clientHeight) return;
    const viewport = area.querySelector('.device-preview-viewport');
    const { offsetWidth: width, offsetHeight: height } = viewport;
    const scale = Math.min(1, area.clientWidth / width, area.clientHeight / height);
    const stage = viewport.parentElement;
    stage.style.width = `${width * scale}px`;
    stage.style.height = `${height * scale}px`;
    stage.style.setProperty('--device-preview-scale', scale);
  }

  _renderDevicePreview(body) {
    const { value, width, height } = this._viewport;
    return html`
      <div class="device-preview">
        <div class="device-preview-toolbar" role="group" aria-label="Device preview controls">
          <nx-segmented-btn label="Device" .items=${VIEWPORTS}
            .value=${value} @change=${this._onDeviceChange}></nx-segmented-btn>
          <span class="device-preview-dimensions" role="status">${width}px x ${height}px</span>
          <button type="button" class="nx-action-btn-icon" aria-label="Rotate device"
            title="Rotate device" ?disabled=${value === 'desktop'}
            @click=${() => { this._rotated = !this._rotated; }}>
            <svg aria-hidden="true" viewBox="0 0 20 20">
              <use href="/img/icons/s2-icon-rotateorientation-20-n.svg#icon"></use>
            </svg>
          </button>
        </div>
        <div class="device-preview-area">
          <div class="device-preview-stage">
            <div class="ew-editor-wysiwyg-surface device-preview-viewport"
              style="width: ${width}px; height: ${height}px;">
              ${this._cookieReady && this.previewBody && !this._devicePreviewReady && !this._previewError
    ? html`<div class="ew-editor-wysiwyg-placeholder device-preview-loading">Loading preview…</div>` : nothing}
              ${body}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  render() {
    const { org, repo, path } = this.ctx ?? {};
    const hasPath = org && repo && path;
    let body;
    if (!hasPath) {
      body = html`
        <div class="ew-editor-wysiwyg-placeholder">Select an HTML file for WYSIWYG preview.</div>
      `;
    } else if (this._previewError) {
      body = html`<div class="ew-editor-wysiwyg-placeholder">
        ${this._previewError === 'connection'
    ? html`<span>Could not connect to live preview. Check your network connection or
            <a href="https://docs.da.live/authors/reference/live-preview" target="_blank" rel="noopener noreferrer">site setup</a>.</span>`
    : 'Unable to load preview. Reload the editor to retry.'}
      </div>`;
    } else if (!this._cookieReady || (this.previewActive && !this.previewBody)) {
      body = html`<div class="ew-editor-wysiwyg-placeholder">Loading preview…</div>`;
    } else {
      const src = this._iframeSrc;
      body = html`
        <iframe
          title=${this.previewActive ? 'Device preview' : 'WYSIWYG preview'}
          aria-keyshortcuts=${this.previewActive ? nothing : 'Alt+F10'}
          src="${src}"
          style=${this.previewActive && !this._devicePreviewReady ? 'visibility: hidden' : nothing}
          allow="local-network-access"
          class="ew-editor-wysiwyg-iframe"
          @load=${this._onIframeLoad}
          @focus=${this._onIframeFocus}
          @blur=${this._onIframeBlur}
        ></iframe>
      `;
    }
    if (this.previewActive) return this._renderDevicePreview(body);
    return html`
      <div class="ew-editor-wysiwyg-surface">
        ${body}
      </div>
    `;
  }
}

customElements.define('ew-editor-wysiwyg', EwEditorWysiwyg);
