import { LitElement, html, nothing } from 'da-lit';
import { getNx } from '../../../scripts/utils.js';
import { getPreviewOrigin, fetchWysiwygCookie } from '../editor-utils/editor-utils.js';
import { initIms as loadIms } from '../../shared/utils.js';
import { getDaRsLayoutPreview, isDaRsDemoEligible } from '../../shared/da-rs-bootstrap.js';
import { toolbarController } from '../editor-utils/toolbar-controller.js';
import { MESSAGE_TYPES } from '../utils/quick-edit-messages.js';
import { canvasBus } from '../utils/canvas-bus.js';

const { loadStyle } = await import(`${getNx()}/utils/utils.js`);

const style = await loadStyle(import.meta.url);

const QUICK_EDIT_INIT_INTERVAL_MS = 400;
const QUICK_EDIT_INIT_MAX_ATTEMPTS = 25;

const WYSIWYG_PORT_READY_ATTR = 'data-nx-wysiwyg-port-ready';

function buildQuickEditInitPayload({ org, repo, path, previewOrigin, canWrite = false }) {
  const pathWithoutOrgRepo = path.split('/').slice(2).join('/');
  const pathname = pathWithoutOrgRepo ? `/${pathWithoutOrgRepo}` : '/';
  return {
    config: {
      mountpoint: `${previewOrigin}/${org}/${repo}`,
      canWrite,
    },
    location: { pathname },
  };
}

async function tryLoadWysiwygPreviewCookies({ org, repo, path, branch, getCurrentCtx }) {
  if (getDaRsLayoutPreview(org, repo)) return true;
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
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
    this._unsubscribeEditorActive = canvasBus.editorViewState.subscribe(({ view }) => {
      this._canvasActiveView = view;
      this._syncCanvasVisibility();
    });
    this._syncCanvasVisibility();
  }

  disconnectedCallback() {
    this._unsubscribeEditorActive?.();
    this._clearQuickEditRetry();
    super.disconnectedCallback();
  }

  get _iframeSrc() {
    const { org, repo, path, layoutPreviewOrigin } = this.ctx ?? {};
    if (!org || !repo || !path || !this._cookieReady) return null;
    const segments = path.split('/');
    const pathWithoutOrgRepo = segments.slice(2).join('/');
    const encodedPath = pathWithoutOrgRepo.split('/').map(encodeURIComponent).join('/');
    const quickEdit = layoutPreviewOrigin ? 'on' : new URLSearchParams(window.location.search).get('quick-edit') || 'on';
    const origin = layoutPreviewOrigin ?? getPreviewOrigin(org, repo, this._wysiwygBranch ?? 'main');
    const base = `${origin}/${encodedPath}?rum=off&consent=disabled&quick-edit=${encodeURIComponent(quickEdit)}`;
    const preview = layoutPreviewOrigin ?? getDaRsLayoutPreview(org, repo);
    const url = new URL(`${base}&controller=parent`);
    if (preview && isDaRsDemoEligible(new URL(preview))) {
      url.searchParams.set('da-layout-site', `${org}/${repo}`);
    }
    return url.href;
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
    this._disposeQuickEditLocalPort();
  }

  _syncCanvasVisibility() {
    const view = this._canvasActiveView ?? 'layout';
    const showWysiwyg = view === 'layout' || view === 'split';
    this.hidden = !this.ctx?.layoutPreviewOrigin && !showWysiwyg;
  }

  _resetCookieStateForCtxChange() {
    this._clearQuickEditRetry();
    this._cookieReady = false;
    this._previewError = false;
  }

  updated(changed) {
    super.updated(changed);
    if (!changed.has('ctx')) return;
    this.removeAttribute(WYSIWYG_PORT_READY_ATTR);
    this._resetCookieStateForCtxChange();
    this._syncCanvasVisibility();
    const { ctx } = this;
    const { org, repo, path, branchPromise, layoutPreviewOrigin } = ctx ?? {};
    if (!org || !repo || !path || !branchPromise) return;

    branchPromise.then((branch) => {
      if (this.ctx !== ctx || !this.isConnected) return false;
      this._wysiwygBranch = branch;
      return Boolean(layoutPreviewOrigin) || tryLoadWysiwygPreviewCookies({
        org,
        repo,
        path,
        branch,
        getCurrentCtx: () => this.ctx,
      });
    }).then((ok) => {
      if (!ok || this.ctx !== ctx || !this.isConnected) return;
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
    const channel = this.ctx?.layoutPreviewOrigin
      ? canvasBus.readonlyLayoutPortReady : canvasBus.wysiwygPortReady;
    channel.emit({ port, iframe });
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
      const targetOrigin = new URL(config.mountpoint).origin;
      // @deprecated top-level init/location — prefer type/payload. Kept so the quick-edit
      // iframe script (da-nx) keeps working until it migrates.
      iframe.contentWindow.postMessage({
        init: config,
        location,
        type: MESSAGE_TYPES.INIT,
        payload: { config, location },
      }, targetOrigin, [port2]);
    } catch (err) {
      this._disposeQuickEditLocalPort();
      // eslint-disable-next-line no-console
      console.error('[ew-editor-wysiwyg] Error posting init to iframe', err);
    }
  }

  _onIframeLoad(e) {
    const iframe = e?.target;
    const { org, repo, path, layoutPreviewOrigin } = this.ctx ?? {};
    if (!iframe?.contentWindow || !org || !repo || !path) return;

    if (!layoutPreviewOrigin) toolbarController.setIframe(iframe);
    this.removeAttribute(WYSIWYG_PORT_READY_ATTR);
    this._clearQuickEditRetry();
    this._syncCanvasVisibility();

    const { config, location } = buildQuickEditInitPayload({
      org,
      repo,
      path,
      previewOrigin: layoutPreviewOrigin ?? getPreviewOrigin(org, repo, this._wysiwygBranch ?? 'main'),
      canWrite: !layoutPreviewOrigin && this.canWrite === true,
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
    if (this.ctx?.layoutPreviewOrigin) return;
    const iframe = this.shadowRoot?.querySelector('iframe');
    canvasBus.toolbarSurfaceRequest.emit({ surface: 'wysiwyg', active: true, iframeEl: iframe });
  }

  _onIframeBlur() {
    if (this.ctx?.layoutPreviewOrigin) return;
    // Defer so focus can settle. If it landed on the toolbar (button/dialog), keep
    // the wysiwyg surface active; otherwise the user has left the pane.
    setTimeout(() => {
      const tb = toolbarController.ensureToolbar();
      const active = document.activeElement;
      if (active && (active === tb || tb.contains(active))) return;
      canvasBus.toolbarSurfaceRequest.emit({ surface: 'wysiwyg', active: false });
    }, 0);
  }

  render() {
    const { org, repo, path, layoutPreviewOrigin } = this.ctx ?? {};
    const hasPath = org && repo && path;
    const sameOrigin = layoutPreviewOrigin
      && new URL(layoutPreviewOrigin).origin === window.location.origin;
    let body;
    if (!hasPath) {
      body = html`
        <div class="ew-editor-wysiwyg-placeholder">Select an HTML file for WYSIWYG preview.</div>
      `;
    } else if (sameOrigin) {
      body = html`<div class="ew-editor-wysiwyg-placeholder">Layout preview unavailable</div>`;
    } else if (this._previewError) {
      body = html`<div class="ew-editor-wysiwyg-placeholder">Unable to load preview. Reload the editor to retry.</div>`;
    } else if (!this._cookieReady) {
      body = html`<div class="ew-editor-wysiwyg-placeholder">Loading preview…</div>`;
    } else {
      const src = this._iframeSrc;
      body = html`
        <iframe
          title="WYSIWYG preview"
          src="${src}"
          ?credentialless=${Boolean(layoutPreviewOrigin)}
          referrerpolicy="${layoutPreviewOrigin ? 'no-referrer' : nothing}"
          sandbox="${layoutPreviewOrigin ? 'allow-scripts allow-same-origin allow-popups' : nothing}"
          allow="${layoutPreviewOrigin ? nothing : 'local-network-access'}"
          class="ew-editor-wysiwyg-iframe"
          @load=${this._onIframeLoad}
          @focus=${this._onIframeFocus}
          @blur=${this._onIframeBlur}
        ></iframe>
      `;
    }
    return html`
      <div class="ew-editor-wysiwyg-surface">
        ${body}
      </div>
    `;
  }
}

customElements.define('ew-editor-wysiwyg', EwEditorWysiwyg);
