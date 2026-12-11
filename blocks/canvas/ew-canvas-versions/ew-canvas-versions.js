import { LitElement, html, nothing, repeat } from 'da-lit';
import { DOMParser as PMDOMParser } from 'da-y-wrapper';
import { getNx, getNx2 } from '../../../scripts/utils.js';
import { initIms } from '../../shared/utils.js';
import {
  fetchVersions,
  newVersionEntry,
  createVersion,
  fetchVersionHtml,
  getVersionId,
} from '../../shared/version/version-actions.js';
import { buildDisplayItems, entryKey, formatUser } from '../../shared/version/helpers.js';
import { docToHtml, domToHtml, buildCompareDom } from '../../shared/version/compare.js';
import { getExtensionsBridge } from '../editor-utils/extensions-bridge.js';
import { canvasBus } from '../utils/canvas-bus.js';
import { trackingPluginKey } from '../editor-utils/prose-diff.js';
import { initVersionBridge } from '../editor-utils/version-bridge.js';
import { REFRESH_ICON_HTML, REFRESH_SPINNER_HTML } from './constants.js';
import '../ew-comparison/ew-canvas-compare.js';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iP(hone|[oa]d)/.test(navigator.platform);
const SHORTCUT_HINT = IS_MAC ? '⌘ + ⌥ + S' : 'Ctrl + Alt + S';

const ICON_ADD = '/img/icons/s2-icon-addcircle-20-n.svg';
const ICON_MORE = '/img/icons/s2-icon-more-20-n.svg';
const ICON_CHEVRON = '/img/icons/s2-icon-chevrondown-20-n.svg';
const ICON_CLOSE = '/img/icons/s2-icon-close-20-n.svg';

const { loadStyle, hashChange } = await import(`${getNx()}/utils/utils.js`);
await import(`${getNx()}/blocks/shared/menu/menu.js`);
await import(`${getNx()}/blocks/shared/dialog/dialog.js`);
const style = await loadStyle(import.meta.url);
const form = await loadStyle(`${getNx2()}/styles/form.css`);
const buttons = await loadStyle(`${getNx2()}/styles/buttons.css`);
const hints = await loadStyle(new URL('../../shared/styles/hints.css', import.meta.url).href);

export function buildDocPath(state) {
  const { org, site, path } = state ?? {};
  return org && site && path ? `/${org}/${site}/${path}.html` : '';
}

let toastPromise;
function loadToast() {
  toastPromise ??= import(`${getNx()}/blocks/shared/toast/toast.js`);
  return toastPromise;
}

async function showError(text) {
  const { showToast } = await loadToast();
  showToast({ text, variant: 'error' });
}

/**
 * Connects the version history to the editor it serves. A snapshot is whatever
 * `loadVersion` returns for an entry; the element only passes it back to the adapter.
 * @typedef {object} VersionAdapter
 * @property {(callback: (path: string) => void) => (() => void)} subscribePath
 * @property {() => boolean} canWrite
 * @property {(callback: () => void) => (() => void)} subscribeCanWrite
 * @property {(callback: ({ path: string }) => void) => (() => void)} subscribeVersionCreated
 * @property {(path: string, entry: object) => Promise<*>} loadVersion Null when it fails.
 * @property {(snapshot: *) => Node} previewDom
 * @property {(snapshot: *) => Promise<{ dom: Node, cleanup: () => void }|null>} buildDiff
 * @property {() => boolean} canRestore
 * @property {(snapshot: *) => (void|Promise<void>)} restore
 * @property {string} [shortcutHint]
 * @property {() => Element[]} [compareAnchors] `[section, chat]` the compare popover covers.
 */

/** @type {VersionAdapter} */
const canvasVersionAdapter = {
  shortcutHint: SHORTCUT_HINT,

  subscribePath(callback) {
    return hashChange?.subscribe((state) => callback(buildDocPath(state)));
  },

  canWrite() {
    return getExtensionsBridge().view?.editable ?? false;
  },

  subscribeCanWrite(callback) {
    return canvasBus.editorHtmlState.subscribe(() => callback());
  },

  subscribeVersionCreated(callback) {
    initVersionBridge();
    return canvasBus.versionCreatedState.subscribe(callback);
  },

  loadVersion(path, entry) {
    return fetchVersionHtml(path, entry);
  },

  previewDom(versionBody) {
    return versionBody;
  },

  async buildDiff(versionBody) {
    const { view } = getExtensionsBridge();
    if (!view) return null;
    return buildCompareDom({
      htmlA: docToHtml(view),
      htmlB: domToHtml(versionBody),
      closeOnOutsideClick: false,
    });
  },

  canRestore() {
    return !!getExtensionsBridge().view;
  },

  restore(versionBody) {
    const { view } = getExtensionsBridge();
    if (!view) return;
    const newDoc = PMDOMParser.fromSchema(view.state.schema).parse(versionBody);
    const { doc } = view.state;
    const tr = view.state.tr
      .replaceWith(0, doc.content.size, newDoc.content)
      .setMeta(trackingPluginKey, true);
    view.dispatch(tr);
  },
};

class EwCanvasVersions extends LitElement {
  static properties = {
    path: { type: String },
    adapter: { attribute: false },
    _filter: { state: true },
    _imsEmail: { state: true },
    _versions: { state: true },
    _refreshing: { state: true },
    _loadError: { state: true },
    _newVersion: { state: true },
    _savingVersion: { state: true },
    _restoreEntry: { state: true },
    _compareCtx: { state: true },
    _compareSplit: { state: true },
    _canWrite: { state: true },
  };

  constructor() {
    super();
    this.adapter = canvasVersionAdapter;
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [form, buttons, hints, style];
    this._filter = 'all';
    const { adapter } = this;
    this._canWrite = adapter.canWrite();
    this._unsubHtml = adapter.subscribeCanWrite(() => {
      this._canWrite = adapter.canWrite();
    });
    initIms().then((ims) => { this._imsEmail = ims?.email ?? null; });
    this._unsubVersion = adapter.subscribeVersionCreated(({ path }) => {
      if (path === this.path) this._refreshVersions();
    });
    this._unsubHash = adapter.subscribePath((next) => {
      if (next !== this.path) {
        this.path = next;
        this.handleCloseCompare();
        this.handleRestoreCancel();
        this.handleCancel();
        if (next) this._load();
      } else if (next && this._versions === undefined) {
        this._load();
      }
    });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._unsubHash?.();
    this._unsubHtml?.();
    this._unsubVersion?.();
    this._loadRequest = (this._loadRequest ?? 0) + 1;
    this._refreshing = false;
    this._syncHeaderRefreshButton();
  }

  updated(changed) {
    this._syncHeaderRefreshButton();
    if (changed.has('_newVersion') && this._newVersion) {
      const input = this.shadowRoot.querySelector('.nx-input');
      input?.focus();
      input?.select();
    }
  }

  async _load({ showLoading = true } = {}) {
    const { path } = this;
    if (!path) return;
    const request = (this._loadRequest ?? 0) + 1;
    this._loadRequest = request;
    if (showLoading) this._versions = undefined;
    this._refreshing = true;
    this._loadError = false;
    const versions = await fetchVersions(path);
    if (request !== this._loadRequest || path !== this.path || !this.isConnected) return;
    this._refreshing = false;
    if (versions === null) {
      this._loadError = true;
      await showError('Could not load version history. Please try again.');
      return;
    }

    this._versions = versions;
    await this.updateComplete;
  }

  _refreshVersions() {
    return this._load({ showLoading: false });
  }

  _syncHeaderRefreshButton() {
    if (!this._headerRefreshBtn) return;
    this._headerRefreshBtn.setAttribute('aria-disabled', this._refreshing || !this.path ? 'true' : 'false');
    this._headerRefreshBtn.setAttribute('aria-label', this._refreshing ? 'Refreshing version history' : 'Refresh version history');
    this._headerRefreshBtn.innerHTML = this._refreshing
      ? REFRESH_SPINNER_HTML : REFRESH_ICON_HTML;
  }

  getHeaderActions() {
    if (!this._headerRefreshBtn) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nx-action-btn-icon nx-btn-sm';
      btn.title = 'Refresh version history';
      btn.addEventListener('click', () => {
        if (!this._refreshing && this.path) this._refreshVersions();
      });
      this._headerRefreshBtn = btn;
    }
    this._syncHeaderRefreshButton();
    return this._headerRefreshBtn;
  }

  _setFilter(val) {
    this._filter = val;
  }

  handleNew() {
    if (!this._canWrite) return;
    this._newVersion = newVersionEntry();
  }

  async handleNewSubmit(e) {
    e.preventDefault();
    if (this._savingVersion) return;
    const label = e.target.elements.label?.value || '';
    const { path } = this;
    this._savingVersion = true;
    const ok = await createVersion(path, label);
    this._savingVersion = false;
    if (path !== this.path || !this.isConnected) return;
    if (!ok) {
      showError('Could not save version. Please try again.');
      return;
    }
    this._newVersion = null;
    this._refreshVersions();
  }

  handleCancel() {
    this._newVersion = null;
  }

  handleNewKeydown(e) {
    if (e.key === 'Escape') this.handleCancel();
  }

  handleRestoreClick(entry) {
    this._restoreEntry = entry;
  }

  handleRestoreCancel() {
    this._restoreEntry = null;
  }

  async handleRestoreConfirm() {
    const entry = this._restoreEntry;
    this._restoreEntry = null;
    if (!this.adapter.canRestore()) return;
    const { path } = this;
    const snapshot = await this.adapter.loadVersion(path, entry);
    if (path !== this.path) return;
    if (!snapshot) {
      showError('Could not load the selected version.');
      return;
    }
    await this.adapter.restore(snapshot);
    this.handleCloseCompare();
  }

  get _focusTrigger() {
    const active = this.shadowRoot.activeElement;
    return active?.closest('[tabindex], button, a[href]') ?? active;
  }

  async _openCompare(entry, { forceSplit = false } = {}) {
    const trigger = this._focusTrigger;
    const snapshot = await this.adapter.loadVersion(this.path, entry);
    if (!snapshot) {
      showError('Could not load the selected version.');
      return;
    }

    const wantsSplit = forceSplit || this._compareSplit;
    let diffDom = null;
    let cleanup = () => { };
    if (wantsSplit) {
      const diff = await this._buildDiff(snapshot);
      if (!diff) return;
      ({ dom: diffDom, cleanup } = diff);
    }

    this.handleCloseCompare();
    this._compareTrigger = trigger;
    if (forceSplit) this._compareSplit = true;
    const dateTime = `${entry.date}, ${entry.time}`;
    const label = entry.label ? `${entry.label} (${dateTime})` : dateTime;
    this._compareCtx = {
      snapshot, previewDom: this.adapter.previewDom(snapshot), diffDom, cleanup, label, entry,
    };
  }

  async handleCompare(e, entry) {
    e.stopPropagation();
    await this._openCompare(entry, { forceSplit: true });
  }

  async handlePreview(e, entry) {
    await this._openCompare(entry);
  }

  handleRestoreFromCompare() {
    const { entry } = this._compareCtx ?? {};
    this.handleRestoreClick(entry);
  }

  handleCloseCompare() {
    this._compareCtx?.cleanup?.();
    this._compareCtx = null;
    this._compareTrigger?.focus?.();
    this._compareTrigger = null;
  }

  handleCurrentClick(e) {
    this._compareTrigger = null;
    this.handleCloseCompare();
    e.currentTarget.focus();
  }

  async _buildDiff(snapshot) {
    const diff = await this.adapter.buildDiff(snapshot);
    if (!diff) showError('Could not build the comparison. Please try again.');
    return diff;
  }

  async handleToggleCompareSplit() {
    if (!this._compareCtx) return;
    if (!this._compareCtx.diffDom) {
      const { dom: diffDom, cleanup } = await this._buildDiff(this._compareCtx.snapshot) ?? {};
      if (!diffDom) return;
      this._compareCtx = { ...this._compareCtx, diffDom, cleanup };
    }
    this._compareSplit = !this._compareSplit;
  }

  get _comparingId() {
    return this._compareCtx ? getVersionId(this.path, this._compareCtx.entry) : null;
  }

  get _filteredVersions() {
    if (!this._versions) return [];
    if (this._filter === 'all' || !this._imsEmail) return this._versions;
    return this._versions.reduce((acc, entry) => {
      if (entry.isVersion) {
        if (entry.users?.some((u) => u.email === this._imsEmail)) acc.push(entry);
        return acc;
      }
      const audits = entry.audits?.filter((a) => a.users?.some((u) => u.email === this._imsEmail));
      if (audits?.length) acc.push({ ...entry, audits });
      return acc;
    }, []);
  }

  renderNewRow() {
    return html`
      <li class="versionentry is-new">
        <span class="versionicon"></span>
        <form class="ew-cv-new-row" @submit=${this.handleNewSubmit} @keydown=${this.handleNewKeydown}>
          <input type="text" name="label" placeholder="Version name"
            class="nx-input" .value=${`Version ${this._newVersion.date}`}
            ?readonly=${this._savingVersion} />
          <div class="ew-cv-new-actions">
            <button type="submit" class="ew-cv-save-btn nx-action-btn nx-btn-sm"
              ?disabled=${this._savingVersion}
              aria-label=${this._savingVersion ? 'Saving' : nothing}>
              ${this._savingVersion ? html`<span class="nx-loading-spinner" aria-hidden="true"></span>` : 'Save'}
            </button>
            <button type="button" class="nx-action-btn-icon nx-btn-sm" aria-label="Cancel"
              ?disabled=${this._savingVersion}
              @click=${this.handleCancel}>
              <svg class="icon" viewBox="0 0 20 20" aria-hidden="true">
                <use href="${ICON_CLOSE}#icon"></use>
              </svg>
            </button>
          </div>
        </form>
      </li>
    `;
  }

  renderCurrentRow() {
    return html`
      <li class="versionentry is-current" tabindex="0" role="button"
        @click=${(e) => this.handleCurrentClick(e)}
        @keydown=${(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        this.handleCurrentClick(e);
      }}>
        <span class="versionicon">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <use href="/img/icons/s2-icon-targetsmall-20-n.svg#icon"></use>
        </svg>
        </span>
        <span class="versionname">Current</span>
      </li>
    `;
  }

  renderVersion(entry) {
    const users = entry.users?.map(formatUser).join(', ');
    const menuItems = [
      { section: 'Actions' },
      ...(this._canWrite ? [{ id: 'restore', label: 'Restore' }] : []),
      { id: 'compare', label: 'Compare' },
    ];
    const isComparing = !!this._comparingId && getVersionId(this.path, entry) === this._comparingId;
    return html`
      <li class="versionentry is-version${isComparing ? ' is-comparing' : ''}">
        <span class="versionicon">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <use href="/img/icons/s2-icon-targetsmall-20-n.svg#icon"></use>
          </svg>
        </span>
        <div class="version-row" tabindex="0" role="button"
          @click=${(e) => this.handlePreview(e, entry)}
          @keydown=${(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        this.handlePreview(e, entry);
      }}>
          <div class="version-info">
            <span class="versionname">${entry.label || entry.date}</span>
            <span class="meta">${entry.date}, ${entry.time}</span>
            ${users ? html`<span class="user">${users}</span>` : nothing}
          </div>
          <nx-menu .items=${menuItems} placement="auto"
            @click=${(e) => e.stopPropagation()}
            @keydown=${(e) => e.stopPropagation()}
            @select=${(e) => {
        if (e.detail.id === 'restore') this.handleRestoreClick(entry);
        else this.handleCompare(e, entry);
      }}>
            <button slot="trigger" type="button" class="version-more-btn" aria-label="More actions">
              <svg class="icon" viewBox="0 0 20 20" aria-hidden="true">
                <use href="${ICON_MORE}#icon"></use>
              </svg>
            </button>
          </nx-menu>
        </div>
      </li>
    `;
  }

  renderAudits(entry) {
    const auditLength = entry.audits.length;
    return html`
      <li class="versionentry is-audit">
        <details>
          <summary>
            <span class="versionicon">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <use href="${ICON_CHEVRON}#icon"></use>
              </svg>
            </span>
            <span class="versionname">${auditLength} change${auditLength > 1 ? 's' : ''}</span>
          </summary>
          <ul class="auditlist">
            ${entry.audits.map((a) => html`
              <li class="audititem">
                <span class="meta">${a.date}, ${a.time}${a.action ? ` · ${a.action}` : ''}</span>
                ${a.users?.length ? html`<span class="user">${a.users.map(formatUser).join(', ')}</span>` : nothing}
              </li>
            `)}
          </ul>
        </details>
      </li>
    `;
  }

  renderRestoreDialog() {
    const label = this._restoreEntry?.label || this._restoreEntry?.date || 'this version';
    return html`
      <nx-dialog class="ew-cv-restore" title="Restore version"
        @close=${this.handleRestoreCancel}>
        <span>Replace the current document with the content from <strong>${label}</strong>?</span>
        <button slot="actions" class="nx-form-btn-secondary"
          @click=${this.handleRestoreCancel}>Cancel</button>
        <button slot="actions" class="nx-form-btn-primary"
          @click=${this.handleRestoreConfirm}>Restore</button>
      </nx-dialog>
    `;
  }

  render() {
    if (!this.path) {
      return html`
        <div class="ew-canvas-versions">
          <p class="placeholder">Select a page to see its version history.</p>
        </div>
      `;
    }

    const loading = html`<p class="loading" role=${this._loadError ? 'alert' : nothing}>
      ${this._loadError ? 'Could not load version history. Use Refresh to try again.' : 'Loading…'}
    </p>`;

    return html`
      <div class="ew-canvas-versions" aria-busy=${this._refreshing ? 'true' : 'false'}>
        <div class="toolbar">
          <div class="segment" role="group" aria-label="Filter versions">
            <button type="button"
              class="seg-btn${this._filter === 'all' ? ' is-selected' : ''}"
              aria-pressed=${this._filter === 'all'}
              @click=${() => this._setFilter('all')}>All</button>
            <button type="button"
              class="seg-btn${this._filter === 'me' ? ' is-selected' : ''}"
              aria-pressed=${this._filter === 'me'}
              @click=${() => this._setFilter('me')}>Only me</button>
          </div>
          ${this._canWrite ? html`
            <button type="button" class="nx-action-btn-icon nx-btn-sm" aria-label="Create version"
              ?disabled=${!!this._newVersion} @click=${this.handleNew}>
              <svg class="icon" viewBox="0 0 20 20" aria-hidden="true">
                <use href="${ICON_ADD}#icon"></use>
              </svg>
            </button>` : nothing}
        </div>
        ${this._canWrite && this.adapter.shortcutHint ? html`<p class="da-hint">Press <kbd class="da-kbd">${this.adapter.shortcutHint}</kbd> to add to version history while editing.</p>` : nothing}
        ${this._versions === undefined
        ? loading
        : html`<ul class="versionlist">
              ${this._newVersion ? this.renderNewRow() : nothing}
              ${this.renderCurrentRow()}
              ${repeat(buildDisplayItems(this._filteredVersions), entryKey, (entry) => (
          entry.isVersion ? this.renderVersion(entry) : this.renderAudits(entry)
        ))}
            </ul>`}
      </div>
      ${this._restoreEntry ? this.renderRestoreDialog() : nothing}
      ${this._compareCtx ? html`
        <ew-canvas-compare
          .dom=${this._compareCtx.previewDom}
          .diffDom=${this._compareCtx.diffDom}
          .path=${this.path}
          label=${this._compareCtx.label}
          ?canWrite=${this._canWrite}
          ?split=${this._compareSplit}
          .anchors=${this.adapter.compareAnchors && (() => this.adapter.compareAnchors())}
          @close=${this.handleCloseCompare}
          @restore=${this.handleRestoreFromCompare}
          @toggle-split=${this.handleToggleCompareSplit}>
        </ew-canvas-compare>
      ` : nothing}
    `;
  }
}

customElements.define('ew-canvas-versions', EwCanvasVersions);
