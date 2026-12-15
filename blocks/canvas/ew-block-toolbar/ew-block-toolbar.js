import { LitElement, html, nothing } from 'da-lit';
import { NodeSelection } from 'da-y-wrapper';
import { getNx } from '../../../scripts/utils.js';
import { getBlocksExtension, loadBlockLibrary, getBlockEditor } from '../ew-panel-extensions/helpers.js';
import { replaceBlockRange, setTableBlockVariant, appendBlockRow, getFragmentHref } from '../editor-utils/blocks.js';
import { isMultiBlock, getMultiBlockTemplateRow } from '../editor-utils/multi-block.js';
import { requestComment } from '../editor-utils/command-helpers.js';
import { commentsDisabled } from '../editor-utils/comments-bridge.js';
import { canvasBus } from '../utils/canvas-bus.js';
import { toolbarController } from '../editor-utils/toolbar-controller.js';
import {
  clearKeyboardFocus,
  focusFirstItem,
  handleToolbarNavKey,
  returnFocusFromPopup,
  syncRovingTabindex,
} from '../editor-utils/toolbar-keyboard.js';
import { blockLabel } from '../ew-page-outline/drop-targets.js';

const nx = getNx();
const { loadStyle } = await import(`${nx}/utils/utils.js`);
const { PANEL_EVENT } = await import(`${nx}/utils/panel.js`);
await import(`${nx}/blocks/shared/picker/picker.js`);

const styles = await loadStyle(import.meta.url);

/** Normalize block names so `card-list`, `Card List` and `card_list` all compare equal. */
function normalizeBlockName(name) {
  return (name || '').toLowerCase().replace(/[\s_-]+/g, ' ').trim();
}

function parseVariants(variant) {
  return (variant || '').split(',').map((v) => v.trim()).filter(Boolean);
}

/** Variants the library offers for `blockName`, deduped loosely (first spelling wins). */
export function collectLibraryVariants(items, blockName) {
  const target = normalizeBlockName(blockName);
  const found = new Map();
  (items || []).forEach((item) => {
    (item?.identities || []).forEach(({ name, variants }) => {
      if (normalizeBlockName(name) !== target) return;
      variants.forEach((v) => {
        const key = normalizeBlockName(v);
        if (!found.has(key)) found.set(key, v);
      });
    });
  });
  return [...found.values()];
}

/** The header variant string after a picker `change` (no `values` = Clear all). */
export function nextVariants(current, { value, values, selected }) {
  if (!values) return '';
  const list = parseVariants(current);
  const next = selected
    ? [...list, value]
    : list.filter((v) => normalizeBlockName(v) !== normalizeBlockName(value));
  return next.join(', ');
}

export function fragmentPath({ href, org, site }) {
  if (!href || !org || !site) return null;
  let url;
  try {
    url = new URL(href, `https://main--${site}--${org}.aem.page`);
  } catch {
    return null;
  }
  if (!url.hostname.includes(`--${site}--${org}.`)) return null;
  return url.pathname.replace(/(\.plain)?\.html$/, '');
}

class EwBlockToolbar extends LitElement {
  static properties = {
    view: { attribute: false },
    org: { type: String },
    site: { type: String },
    _blockName: { state: true },
    _currentVariant: { state: true },
    _variantOptions: { state: true },
    _hasBlockLibrary: { state: true },
    _multiTemplateRow: { state: true },
    _blockEditor: { state: true },
    _pendingDelete: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [styles];
    this._unsubscribeSelection = canvasBus.toolbarSelectionState
      .subscribe((detail) => this._onSelectionState(detail));
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._unsubscribeSelection?.();
  }

  _selectedBlockPos() {
    const selection = this.view?.state.selection;
    return selection instanceof NodeSelection ? selection.from : null;
  }

  /** Clicks in the cross-origin iframe never reach the picker's outside-click
   * handler, so close it when the user's selection leaves this block instead.
   * Our own toggles keep the same block selected, so they don't close it. */
  _onSelectionState({ surface, block }) {
    this.requestUpdate();
    if (surface !== 'wysiwyg') return;
    const pos = this._selectedBlockPos();
    const moved = !block || pos === null || pos !== this._blockPos;
    if (pos !== null) this._blockPos = pos;
    const picker = this.shadowRoot?.querySelector('nx-picker');
    if (moved && picker?.open) {
      picker.close();
      toolbarController.refresh();
    }
  }

  updated(changed) {
    if (changed.has('org') || changed.has('site')) {
      this._checkBlockLibrary();
      this._loadBlockEditor(this._blockName);
    }
    syncRovingTabindex(this._wrap, this._rovingItem);
  }

  get _wrap() { return this.shadowRoot?.querySelector('.toolbar-wrap'); }

  /** Alt+F10 lands here (via toolbarController.focusToolbar). */
  async focusFirst() {
    await this.updateComplete;
    return focusFirstItem(this._wrap);
  }

  _onToolbarFocusIn(e) {
    this._rovingItem = e.target;
  }

  _onToolbarKeydown(e) {
    // An open picker owns its keys (it also prevents the Escape that closes it).
    if (e.defaultPrevented || this.isInteracting) return;
    if (handleToolbarNavKey(e, this._wrap)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      toolbarController.restoreFocus();
    }
  }

  async _checkBlockLibrary() {
    const { org, site } = this;
    if (!org || !site) {
      this._hasBlockLibrary = false;
      return;
    }
    const ext = await getBlocksExtension(org, site);
    if (this.org !== org || this.site !== site) return;
    this._hasBlockLibrary = ext !== null;
  }

  async _loadVariants(blockName) {
    this._variantOptions = [];
    if (!this.org || !this.site || !blockName) return;
    const { blocks } = await loadBlockLibrary(this.org, this.site);
    const items = (await Promise.all((blocks || []).map((block) => block.loadVariants)))
      .flatMap((variants) => variants || []);
    if (this._blockName !== blockName) return;
    this._variantOptions = collectLibraryVariants(items, blockName);
  }

  async _loadMultiBlock(blockName) {
    this._multiTemplateRow = null;
    if (!this.org || !this.site || !blockName) return;
    const [multi, row] = await Promise.all([
      isMultiBlock(this.org, this.site, blockName),
      getMultiBlockTemplateRow(this.org, this.site, blockName),
    ]);
    if (this._blockName !== blockName) return;
    this._multiTemplateRow = (multi && row) ? row : null;
  }

  async _loadBlockEditor(blockName) {
    this._blockEditor = null;
    const { org, site } = this;
    if (!org || !site || !blockName) return;
    const editor = await getBlockEditor(org, site, blockName);
    if (this.org !== org || this.site !== site || this._blockName !== blockName) return;
    this._blockEditor = editor;
  }

  _onEditBlock() {
    if (!this.view || this.view.editable === false || !this._blockEditor) return;
    document.dispatchEvent(new CustomEvent(PANEL_EVENT.OPEN, { detail: { section: 'tools', id: this._blockEditor } }));
  }

  _onAddItem() {
    if (!this.view || !this._multiTemplateRow) return;
    const { from } = this.view.state.selection;
    appendBlockRow(this.view, from, this._multiTemplateRow);
    this.view.focus();
  }

  /** Library options plus any current variant the library doesn't list; `values` uses
   * the option spelling so the picker's exact-match checkmarks line up. */
  _variantState() {
    const options = [...(this._variantOptions || [])];
    const values = parseVariants(this._currentVariant).map((v) => {
      const match = options.find((o) => normalizeBlockName(o) === normalizeBlockName(v));
      if (match) return match;
      options.push(v);
      return v;
    });
    return { options, values };
  }

  _variantPickerItems(options) {
    return [
      { section: 'Variants' },
      ...options.map((v) => ({ value: v, label: v })),
      { divider: true },
      { value: '', label: 'Clear all', action: true },
    ];
  }

  _onVariantChange(e) {
    if (!this.view) return;
    if (!e.detail.values && !parseVariants(this._currentVariant).length) return;
    const next = nextVariants(this._currentVariant, e.detail);
    this._currentVariant = next;
    setTableBlockVariant(this.view, next);
    if (toolbarController.activeSurface === 'wysiwyg') {
      const block = { name: this._blockName, variant: next };
      canvasBus.toolbarSelectionState.emit({ surface: 'wysiwyg', showable: false, block });
    }
    if (!e.detail.values) this.view.focus();
  }

  show(blockName, variant = '') {
    const main = document.querySelector('main');
    if (main) {
      const { left, width } = main.getBoundingClientRect();
      this.style.setProperty('--toolbar-anchor-x', `${left + width / 2}px`);
    }
    const sameBlock = this.open && this._blockName === blockName;
    this._blockPos = this._selectedBlockPos();
    this._blockName = blockName;
    this._currentVariant = variant;
    if (!sameBlock) {
      this._loadVariants(blockName);
      this._loadMultiBlock(blockName);
      this._loadBlockEditor(blockName);
    }
    this.classList.add('open');
    this.requestUpdate();
  }

  hide() {
    this.classList.remove('open');
  }

  get open() {
    return this.classList.contains('open');
  }

  /** Read by toolbarController to tell an unchanged re-render from a new block. */
  get blockName() { return this._blockName ?? ''; }

  get blockVariant() { return this._currentVariant ?? ''; }

  /** A picker left open is the single source of truth for "is interacting", so a
   * re-render can't close it underneath the user. */
  get isInteracting() {
    return (this.shadowRoot?.querySelector('nx-picker')?.open ?? false) || !!this._pendingDelete;
  }

  _icon(name) {
    return html`<svg aria-hidden="true" class="icon" viewBox="0 0 20 20"><use href="/img/icons/s2-icon-${name}-20-n.svg#icon"></use></svg>`;
  }

  get _selectedNode() {
    const selection = this.view?.state.selection;
    return selection instanceof NodeSelection ? selection.node : null;
  }

  _onOpenFragment(path) {
    const { origin, pathname, search } = window.location;
    window.open(`${origin}${pathname}${search}#/${this.org}/${this.site}${path}`, '_blank');
    window.addEventListener('focus', () => canvasBus.wysiwygRerenderRequest.emit(), { once: true });
  }

  _renderOpenFragment() {
    const href = getFragmentHref(this._selectedNode);
    const path = fragmentPath({ href, org: this.org, site: this.site });
    if (!path) return nothing;
    return html`
        <span class="toolbar-sep" aria-hidden="true"></span>
        <button
          type="button"
          class="toolbar-btn block-open-fragment icon-only"
          aria-label="Open fragment ${path}"
          title="Open fragment in a new tab"
          @click=${() => this._onOpenFragment(path)}
        >${this._icon('openin')}</button>`;
  }

  _onComment() {
    if (!this.view) return;
    requestComment(this.view);
    this.hide();
  }

  async _onDeleteBlock() {
    await import('../../shared/da-confirm-dialog/da-confirm-dialog.js');
    this._pendingDelete = true;
  }

  _cancelDelete() {
    this._pendingDelete = false;
    toolbarController.restoreFocus();
  }

  async _confirmDelete() {
    this._pendingDelete = false;
    const { view } = this;
    if (!view) return;
    const { from } = view.state.selection;
    const node = view.state.doc.nodeAt(from);
    if (!node) return;
    view.dispatch(view.state.tr.delete(from, from + node.nodeSize));
    this.hide();
    // The confirm dialog stays modal (everything outside it inert) until it re-renders away.
    await this.updateComplete;
    toolbarController.restoreFocus();
  }

  async _onReplaceBlock() {
    if (!this.view || !this._hasBlockLibrary) return;
    const { from, to } = this.view.state.selection;
    const { view } = this;
    const { openBlockLibraryModal } = await import('../ew-block-library-modal/ew-block-library-modal.js');
    openBlockLibraryModal({
      heading: 'Replace block',
      onInsert: (dom) => {
        replaceBlockRange(view, from, to, dom);
        view.focus();
      },
    });
  }

  _renderDeleteDialog() {
    const label = blockLabel({ name: this._blockName || 'block', variant: this._currentVariant });
    const action = { style: 'negative', label: 'Delete', click: () => this._confirmDelete() };
    return html`
      <da-confirm-dialog title="Delete block" .action=${action} @close=${() => this._cancelDelete()}>
        <span>Are you sure you want to delete the <strong>${label}</strong> block?</span>
      </da-confirm-dialog>`;
  }

  _renderEditActions() {
    const name = this._blockName || 'Block';
    const { options, values } = this._variantState();
    const hasVariants = options.length > 0;
    return html`
        <button
          type="button"
          class="toolbar-btn block-replace"
          aria-label="Replace block"
          title="Replace block"
          ?disabled=${!this._hasBlockLibrary}
          @click=${() => this._onReplaceBlock()}
        >
          ${this._icon('tableadd')}
          <span class="block-name">${name}</span>
        </button>
        ${hasVariants ? html`
          <span class="toolbar-sep" aria-hidden="true"></span>
          <span class="toolbar-variant-wrap">
            <nx-picker
              class="toolbar-variant"
              placement="above"
              .multiple=${true}
              placeholder="No variant"
              .items=${this._variantPickerItems(options)}
              .values=${values}
              @change=${(e) => this._onVariantChange(e)}
            ></nx-picker>
          </span>` : nothing}
        ${this._multiTemplateRow ? html`
          <span class="toolbar-sep" aria-hidden="true"></span>
          <button
            type="button"
            class="toolbar-btn block-add-item"
            aria-label="Add item"
            title="Add item"
            @click=${() => this._onAddItem()}
          >${this._icon('addcircle')}<span>Add item</span></button>` : nothing}
        ${this._blockEditor ? html`
          <span class="toolbar-sep" aria-hidden="true"></span>
          <button
            type="button"
            class="toolbar-btn block-edit icon-only"
            aria-label="Edit block"
            title="Edit block"
            @click=${() => this._onEditBlock()}
          >${this._icon('edit')}</button>` : nothing}
        <span class="toolbar-sep" aria-hidden="true"></span>
        <button
          type="button"
          class="toolbar-btn block-delete icon-only"
          aria-label="Delete block"
          title="Delete block"
          @click=${() => this._onDeleteBlock()}
        >${this._icon('delete')}</button>`;
  }

  _renderReadOnlyLabel() {
    const label = blockLabel({ name: this._blockName || 'Block', variant: this._currentVariant });
    return html`
        <span class="toolbar-label block-name">${label}</span>`;
  }

  render() {
    const readOnly = this.view?.editable === false;
    return html`
      <div class="toolbar-wrap" role="toolbar" aria-label="Block actions"
        aria-orientation="horizontal"
        @pointerdown=${() => clearKeyboardFocus(this._wrap)}
        @mousedown=${(e) => e.preventDefault()}
        @focusin=${(e) => this._onToolbarFocusIn(e)}
        @keydown=${(e) => this._onToolbarKeydown(e)}
        @close=${(e) => returnFocusFromPopup(e, this._wrap)}>
        ${readOnly ? this._renderReadOnlyLabel() : this._renderEditActions()}
        ${this._renderOpenFragment()}
        ${commentsDisabled() ? nothing : html`
        <span class="toolbar-sep" aria-hidden="true"></span>
        <button
          type="button"
          class="toolbar-btn block-comment ${readOnly ? '' : 'icon-only'}"
          aria-label="Comment"
          title="Comment"
          @click=${() => this._onComment()}
        >${this._icon('comment')}${readOnly ? html`<span>Comment</span>` : nothing}</button>`}
      </div>
      ${this._pendingDelete ? this._renderDeleteDialog() : nothing}
    `;
  }
}

customElements.define('ew-block-toolbar', EwBlockToolbar);

export default EwBlockToolbar;
