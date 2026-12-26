import { LitElement, html, nothing } from 'da-lit';
import { getNx, getNx2 } from '../../../scripts/utils.js';
import getSheet from '../../shared/sheet.js';
import { loadContentImage } from '../../shared/content-login.js';
import {
  fetchBlocks,
  fetchItems,
  insertLibraryBlock,
  insertText,
  insertTemplate,
  getPreviewStatus,
  ensureItemPreviewAccess,
  LIBRARY_AUTH_MESSAGE,
} from './helpers.js';
import { getExtensionsBridge } from '../editor-utils/extensions-bridge.js';
import { canvasBus } from '../utils/canvas-bus.js';
import { startSession } from '../drop/session.js';
import { uploadContext } from '../drop/content.js';

const { loadStyle, hashChange } = await import(`${getNx()}/utils/utils.js`);
const [buttonsStyle, formStyle, style] = await Promise.all([
  getSheet(`${getNx2()}/styles/buttons.css`),
  getSheet(`${getNx2()}/styles/form.css`),
  loadStyle(import.meta.url),
]);

const SEARCH_ICON_SRC = '/img/icons/s2-icon-search-20-n.svg';
const CLEAR_ICON_SRC = '/img/icons/s2-icon-close-20-n.svg';
const CHEVRON_ICON_SRC = '/img/icons/s2-icon-chevronright-20-n.svg';

const iconAdd = () => html`<svg aria-hidden="true" viewBox="0 0 20 20"><use href="/img/icons/s2-icon-experienceadd-20-n.svg#icon"></use></svg>`;
const iconPreview = () => html`<svg aria-hidden="true" viewBox="0 0 20 20"><use href="/img/icons/s2-icon-experiencepreview-20-n.svg#icon"></use></svg>`;

function andMatch(query, target) {
  const terms = query.split(/\s+/).filter(Boolean);
  return terms.every((term) => target.includes(term));
}

/**
 * First-party library panel: blocks, templates, icons, placeholders (OOTB sheet-driven tools).
 */
class EwPanelLibrary extends LitElement {
  static properties = {
    extension: { attribute: false },
    _items: { state: true },
    _blockVariants: { state: true },
    _expandedBlock: { state: true },
    _selectedBlock: { state: true },
    _preview: { state: true },
    _tooltipOpen: { state: true },
    _hashState: { state: true },
    _search: { state: true },
    _actionError: { state: true },
    _canWrite: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [buttonsStyle, formStyle, style];
    this.shadowRoot.addEventListener('error', loadContentImage, true);
    this._unsubHash = hashChange.subscribe((state) => { this._hashState = state; });
    this._canWrite = !!getExtensionsBridge().view?.editable;
    this._unsubHtml = canvasBus.editorHtmlState.subscribe(() => {
      this._canWrite = !!getExtensionsBridge().view?.editable;
    });
    this._unsubBranch = canvasBus.branchState.subscribe((state) => {
      if (!state?.path) {
        this._previewRequest = null;
        this._preview = undefined;
        this._previewItem = undefined;
      } else if (this._previewItem) this._openPreview(this._previewItem);
    });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._unsubHash?.();
    this._unsubHtml?.();
    this._dragListeners?.abort();
    this._dragSession?.cancel();
    this._previewRequest = null;
    this._unsubBranch?.();
  }

  willUpdate(changed) {
    if (changed.has('extension') && this.extension) {
      this._items = undefined;
      this._blockVariants = new Map();
      this._expandedBlock = null;
      this._selectedBlock = null;
      this._preview = undefined;
      this._previewRequest = null;
      this._actionError = undefined;
      this._previewItem = undefined;
      this._tooltipOpen = null;
      this._search = '';
      this._loadItems();
    }
  }

  updated() {
    const dialog = this.shadowRoot.querySelector('dialog');
    if (dialog && !dialog.open) dialog.showModal();
  }

  async _loadItems() {
    const ext = this.extension;
    if (!ext) return;

    if (!ext.ootb) return;
    const context = {
      org: this._hashState?.org || ext.org,
      site: this._hashState?.site || ext.site,
    };

    if (ext.name === 'blocks') {
      const items = await fetchBlocks(ext.sources, context);
      if (this.extension === ext) {
        this._items = items;
        items.forEach(async (block) => {
          const variants = await block.loadVariants;
          if (this.extension !== ext) return;
          this._blockVariants = new Map(this._blockVariants).set(block.path, variants ?? []);
        });
      }
      return;
    }

    let defaultFormat = '';
    if (ext.name === 'icons') defaultFormat = ':<content>:';
    else if (ext.name === 'placeholders') defaultFormat = '{{<content>}}';
    const items = await fetchItems(ext.sources, ext.format || defaultFormat, context);
    if (this.extension === ext) this._items = items;
  }

  async _toggleBlock(block) {
    this._selectedBlock = block.path;
    if (this._expandedBlock === block.path) {
      this._expandedBlock = null;
      return;
    }
    this._expandedBlock = block.path;
    if (!this._blockVariants.has(block.path)) {
      const variants = await block.loadVariants;
      const next = new Map(this._blockVariants);
      next.set(block.path, variants ?? []);
      this._blockVariants = next;
    }
  }

  _insertBlock(variant) {
    const { view } = getExtensionsBridge();
    if (!view) return;
    insertLibraryBlock(view, variant.dom);
  }

  async _openBlockLibrary(block) {
    this._selectedBlock = block.path;
    const blocks = this._items;
    const { openBlockLibraryModal } = await import('../ew-block-library-modal/ew-block-library-modal.js');
    if (!this.isConnected || this._items !== blocks) return;
    await openBlockLibraryModal({
      blocks,
      initialBlockPath: block.path,
      onInsert: this._canWrite ? (dom) => this._insertBlock({ dom }) : undefined,
    });
  }

  _onBlockPointerDown(event, variant) {
    if (event.button !== 0 || !variant.dom) return;
    this._dragListeners?.abort();
    const listeners = new AbortController();
    this._dragListeners = listeners;
    const { clientX, clientY } = event;
    const page = JSON.stringify(this._hashState);
    const { extension } = this;
    window.addEventListener('pointermove', (move) => {
      if (Math.hypot(move.clientX - clientX, move.clientY - clientY) < 5) return;
      listeners.abort();
      move.preventDefault();
      const getView = () => (this.isConnected && this.extension === extension
        && JSON.stringify(this._hashState) === page ? getExtensionsBridge().view : null);
      this._actionError = undefined;
      this._dragSession = startSession({
        payload: { kind: 'html', html: variant.dom.outerHTML },
        getView,
        getContext: () => uploadContext(this._hashState || {}),
        onEnd: (result) => {
          if (!['cancelled', 'invalid-target'].includes(result.error) && !result.ok) {
            this._actionError = 'Unable to drop block. Please try again.';
          }
        },
      });
      this._dragSession?.move({ x: move.clientX, y: move.clientY });
    }, { signal: listeners.signal, passive: false });
    const stop = () => listeners.abort();
    window.addEventListener('pointerup', stop, { signal: listeners.signal, once: true });
    window.addEventListener('pointercancel', stop, { signal: listeners.signal, once: true });
  }

  _insertText(item) {
    const { view } = getExtensionsBridge();
    if (!view) return;
    insertText(view, item.text);
  }

  async _insertTemplate(item) {
    const { view } = getExtensionsBridge();
    if (!view) return;
    this._actionError = undefined;
    try {
      await insertTemplate(view, item.path || item.value, this._hashState);
    } catch (error) {
      this._actionError = error.message;
    }
  }

  async _openPreview(item) {
    this._previewItem = item;
    const request = {};
    this._previewRequest = request;
    const { org, site } = this._hashState || {};
    if (!org || !site) return;
    const details = await ensureItemPreviewAccess(item, { org, site });
    if (this._previewRequest !== request) return;
    if (!details || details.error) {
      this._preview = {
        name: item.name || item.key || item.title,
        error: details?.error || 'Preview branch unavailable. Please try again once the editor preview is ready.',
      };
      return;
    }
    this._preview = {
      name: item.name || item.key || item.title,
      url: details.previewUrl,
    };
    const ok = details.org?.toLowerCase() === org.toLowerCase() ? await getPreviewStatus({
      org: details.org,
      site: details.site,
      pathname: details.pathname,
    }) : null;
    if (this._previewRequest === request) this._preview = { ...this._preview, ok };
  }

  async _closePreview() {
    this._previewRequest = null;
    this._preview = undefined;
    this._previewItem = undefined;
    await this.updateComplete;
    this.shadowRoot.querySelector('button')?.focus();
  }

  _toggleTooltip(key) {
    this._tooltipOpen = this._tooltipOpen === key ? null : key;
  }

  _onSearchInput = (e) => {
    this._search = e.target.value;
  };

  _onSearchClear = () => {
    const input = this.shadowRoot.querySelector('.ext-search-input');
    if (input) input.value = '';
    this._search = '';
  };

  _filteredItems() {
    const q = (this._search || '').trim().toLowerCase();
    if (!q) return this._items || [];
    return (this._items || []).filter((item) => {
      const text = [item.key, item.name, item.value].filter(Boolean).join(' ').toLowerCase();
      return andMatch(q, text);
    });
  }

  _matchesBlock(block, variant) {
    const query = (this._search || '').trim().toLowerCase();
    const text = [block.name, variant?.name, variant?.variants, variant?.description, variant?.tags]
      .filter(Boolean).join(' ').toLowerCase();
    return andMatch(query, text);
  }

  _renderVariants(block) {
    if (this._expandedBlock !== block.path && !this._search?.trim()) return nothing;
    const variants = this._blockVariants.get(block.path);
    if (variants === undefined) {
      return html`<div class="ext-variants-loading">Loading variants…</div>`;
    }
    if (!variants.length) {
      return html`<div class="ext-variants-loading">${variants.authError ? LIBRARY_AUTH_MESSAGE : 'No variants found.'}</div>`;
    }
    return html`
      <ul class="ext-variant-list">
        ${variants.filter((v) => this._matchesBlock(block, v)).map((v) => html`
          <li class="ext-variant-item">
            <div class="ext-variant-header">
              <button class="ext-variant-title" ?disabled=${!this._canWrite}
                @pointerdown=${(event) => this._onBlockPointerDown(event, v)}>
                <span class="ext-variant-name">${v.name}${v.variants
    ? html` <span class="ext-variant-subtitle">${v.variants}</span>` : nothing}</span>
              </button>
              <div class="ext-variant-actions">
                ${v.description ? html`
                  <button class="nx-action-btn-icon nx-btn-sm ext-variant-info"
                    aria-label="Show description" aria-expanded=${this._tooltipOpen === v}
                    @click=${() => this._toggleTooltip(v)}>
                    <svg aria-hidden="true" viewBox="0 0 20 20"><use href="/img/icons/s2-icon-infocircle-20-n.svg#icon"></use></svg>
                  </button>` : nothing}
                ${this._canWrite ? html`
                <button class="nx-action-btn-icon nx-btn-sm" aria-label="Add ${v.name} to page"
                  @pointerdown=${(event) => this._onBlockPointerDown(event, v)}
                  @click=${() => this._insertBlock(v)}>
                  <svg aria-hidden="true" viewBox="0 0 20 20"><use href="/img/icons/s2-icon-addcircle-20-n.svg#icon"></use></svg>
                </button>` : nothing}
              </div>
            </div>
            ${v.description && this._tooltipOpen === v
              ? html`<div class="ext-description">${v.description}</div>` : nothing}
          </li>
        `)}
      </ul>
    `;
  }

  _renderEmpty(message) {
    return html`<div class="ext-state">${this._items?.authError ? LIBRARY_AUTH_MESSAGE : message}</div>`;
  }

  _renderBlocks() {
    if (this._items === undefined) return html`<div class="ext-state">Loading…</div>`;
    if (!this._items.length) return this._renderEmpty('No blocks found.');
    const blocks = this._items.filter((block) => this._matchesBlock(block)
      || (this._blockVariants.get(block.path) || []).some((v) => this._matchesBlock(block, v)));
    return html`
      <div class="ext-block-library">
        ${this._renderSearchInput('blocks')}
        <div class="ext-scroll">
          ${!blocks.length ? html`<div class="ext-state">${this._blockVariants.size < this._items.length ? 'Searching variants…' : 'No matching blocks.'}</div>` : nothing}
          <ul class="ext-list">
            ${blocks.map((block) => html`
              <li class="ext-group">
                <div class="ext-group-header ${this._selectedBlock === block.path ? 'is-selected' : ''}">
                  <button class="ext-group-title"
                    aria-expanded=${this._expandedBlock === block.path || !!this._search?.trim()}
                    @click=${() => this._toggleBlock(block)}>
                    <svg aria-hidden="true"
                      class="ext-expand-icon ${this._expandedBlock === block.path || this._search?.trim() ? 'is-expanded' : ''}"
                      viewBox="0 0 20 20"><use href="${CHEVRON_ICON_SRC}#icon"></use></svg>
                    <span class="ext-item-name">${block.name}</span>
                  </button>
                  <button type="button" class="nx-action-btn-icon nx-btn-sm ext-block-preview"
                    aria-label="Open ${block.name} in block library"
                    title="Open ${block.name} in block library" aria-haspopup="dialog"
                    @click=${() => this._openBlockLibrary(block)}>${iconPreview()}</button>
                </div>
                ${this._renderVariants(block)}
              </li>
            `)}
          </ul>
        </div>
      </div>
    `;
  }

  _renderTemplates() {
    if (this._items === undefined) return html`<div class="ext-state">Loading…</div>`;
    if (!this._items.length) return this._renderEmpty('No templates found.');
    return html`
      <ul class="ext-list">
        ${this._items.map((item) => html`
          <li class="ext-item">
            <button class="ext-item-title" ?disabled=${!this._canWrite} @click=${() => this._insertTemplate(item)}>
              <span class="ext-item-name">${item.name ?? item.key ?? item.title ?? item.value}</span>
            </button>
            <div class="ext-item-actions">
              <button class="nx-action-btn-icon nx-btn-sm" aria-label="Preview"
                @click=${() => this._openPreview(item)}>${iconPreview()}</button>
              ${this._canWrite ? html`<button class="nx-action-btn-icon nx-btn-sm" aria-label="Add"
                @click=${() => this._insertTemplate(item)}>${iconAdd()}</button>` : nothing}
            </div>
          </li>
        `)}
      </ul>
    `;
  }

  _renderSearchInput(label) {
    return html`
      <div class="ext-search ${label === 'blocks' ? 'ext-search-blocks' : ''}">
        <svg class="ext-search-icon" viewBox="0 0 20 20" aria-hidden="true"><use href="${SEARCH_ICON_SRC}#icon"></use></svg>
        <input type="search" class="ext-search-input ${label === 'blocks' ? 'nx-input' : ''}"
          placeholder=${label === 'blocks' ? 'Search blocks' : 'Search'}
          aria-label="Search ${label}"
          .value=${this._search || ''}
          @input=${this._onSearchInput}>
        <button type="button" class="ext-search-clear" aria-label="Clear search" @click=${this._onSearchClear}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><use href="${CLEAR_ICON_SRC}#icon"></use></svg>
        </button>
      </div>
    `;
  }

  _renderKeyValueItems(label) {
    if (this._items === undefined) return html`<div class="ext-state">Loading…</div>`;
    if (!this._items.length) return this._renderEmpty(`No ${label} found.`);

    const isIcons = this.extension.name === 'icons';
    const items = this._filteredItems();

    return html`
      ${this._renderSearchInput(label)}
      <div class="ext-scroll">
        ${items.length ? html`
          <ul class="ext-list">
            ${items.map((item) => {
              const iconSrc = isIcons ? item.icon : null;
              return html`
                <li class="ext-item">
                  <button class="ext-item-title" ?disabled=${!this._canWrite} @click=${() => this._insertText(item)}>
                    ${iconSrc ? html`
                      <img class="ext-item-icon" src=${iconSrc} alt=""
                        @load=${(e) => { e.target.style.display = ''; }}
                        @error=${(e) => { e.target.style.display = 'none'; }} />` : nothing}
                    <span class="ext-item-name">${item.key || item.name || item.value}</span>
                    ${item.value && item.value !== item.key
                      ? html`<span class="ext-item-value">${item.value}</span>` : nothing}
                  </button>
                  <div class="ext-item-actions">
                    ${this._canWrite ? html`<button class="nx-action-btn-icon nx-btn-sm" aria-label="Add"
                      @click=${() => this._insertText(item)}>${iconAdd()}</button>` : nothing}
                  </div>
                </li>
              `;
            })}
          </ul>
        ` : html`<div class="ext-state">No ${label} match “${this._search}”.</div>`}
      </div>
    `;
  }

  _renderPreviewDialog() {
    if (!this._preview) return nothing;
    const { ok, name, url } = this._preview;
    const hideIframe = ok === undefined || ok === false ? 'hide-iframe' : '';
    const error = this._preview.error || (ok === false
      ? `It appears ${name} has not been previewed.`
      : undefined);

    return html`
      <dialog class="ext-preview-dialog" @close=${() => this._closePreview()}>
        <div class="ext-preview-header">
          <p class="ext-preview-title">${name} preview</p>
          <button class="nx-action-btn-icon nx-btn-sm" aria-label="Close" @click=${() => this._closePreview()}>✕</button>
        </div>
        <div class="ext-preview-body">
          ${error ? html`<div class="ext-preview-error"><p>${error}</p></div>` : nothing}
          ${url ? html`<iframe class="ext-preview-frame ${hideIframe}" src=${url}
            allow="clipboard-write *"></iframe>` : nothing}
        </div>
      </dialog>
    `;
  }

  render() {
    const ext = this.extension;
    if (!ext) {
      return html`<div class="ext-state">No extension.</div>`;
    }

    const body = (() => {
      if (ext.name === 'blocks') return this._renderBlocks();
      if (ext.name === 'templates') return this._renderTemplates();
      return this._renderKeyValueItems(ext.name);
    })();

    return html`
      ${this._actionError ? html`<div class="ext-state" role="alert">${this._actionError}</div>` : nothing}
      ${body}${this._renderPreviewDialog()}`;
  }
}

customElements.define('ew-panel-library', EwPanelLibrary);
