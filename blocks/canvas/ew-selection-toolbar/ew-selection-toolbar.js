import { LitElement, html } from 'da-lit';
import { getNx } from '../../../scripts/utils.js';
import { SUPPORTED_IMAGE_TYPES } from '../../shared/constants.js';
import { commandsFor, COMMAND_BY_ID } from '../editor-utils/command-defs.js';
import {
  getBlockTypePickerValue,
  getLinkInfoInSelection,
  applyLink,
  isImageNodeSelected,
} from '../editor-utils/command-helpers.js';
import { toolbarController } from '../editor-utils/toolbar-controller.js';
import { canvasBus } from '../utils/canvas-bus.js';
import {
  clearKeyboardFocus,
  focusFirstItem,
  handleToolbarNavKey,
  returnFocusFromPopup,
  syncRovingTabindex,
} from '../editor-utils/toolbar-keyboard.js';

const { loadStyle } = await import(`${getNx()}/utils/utils.js`);
const { PANEL_EVENT } = await import(`${getNx()}/utils/panel.js`);

await import(`${getNx()}/blocks/shared/popover/popover.js`);
await import(`${getNx()}/blocks/shared/picker/picker.js`);
await import(`${getNx()}/blocks/shared/menu/menu.js`);
await import('../../shared/da-link-dialog/da-link-dialog.js');
await import('../../shared/da-alt-dialog/da-alt-dialog.js');

const styles = await loadStyle(import.meta.url);

const MARK_ITEMS = commandsFor('toolbar-marks');
const STRUCTURE_ITEMS = commandsFor('toolbar-structure');
const TABLE_ITEMS = commandsFor('toolbar-table');
const PICKER_DEFS = commandsFor('toolbar-picker');
const LINK_ITEMS = commandsFor('toolbar-link');
const IMAGE_ITEMS = commandsFor('toolbar-image');
const COMMENT_ITEMS = commandsFor('toolbar-comment');

const BLOCK_TYPE_LABELS = new Map(PICKER_DEFS.map(({ id, label }) => [id, label]));

const BLOCK_TYPE_PICKER_ITEMS = [
  { section: 'Change into' },
  ...PICKER_DEFS.map(({ id, label }) => ({ value: id, label })),
];

function blockTypeLabelForRaw(raw) {
  if (raw === 'mixed') return 'Mixed';
  return BLOCK_TYPE_LABELS.get(raw)
    ?? raw.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

class EwSelectionToolbar extends LitElement {
  static properties = {
    view: { attribute: false },
    activeSurface: { attribute: false },
    org: { type: String },
    site: { type: String },
    sourceUrl: { type: String },
    _linkDialogOpen: { state: true },
    _linkHref: { state: true },
    _linkText: { state: true },
    _anchorTitle: { state: true },
    _linkPicking: { state: true },
    _altDialogOpen: { state: true },
    _altText: { state: true },
    _hasAemAssets: { state: true },
    _uploadDisabled: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [styles];
    const { linkPickState, toolPanelViewState } = canvasBus;
    this._unsubLinkPick = linkPickState.subscribe((detail) => this._onLinkPicked(detail));
    this._unsubToolPanelView = toolPanelViewState.subscribe((id) => this._onToolPanelView(id));
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._unsubLinkPick?.();
    this._unsubToolPanelView?.();
    document.removeEventListener('keydown', this._onLinkPickKeydown);
  }

  get _picker() { return this.shadowRoot?.querySelector('nx-picker'); }

  get _menus() { return [...(this.shadowRoot?.querySelectorAll('nx-menu') ?? [])]; }

  get _wrap() { return this.shadowRoot?.querySelector('.toolbar-wrap'); }

  show() {
    const main = document.querySelector('main');
    if (main) {
      const { left, width } = main.getBoundingClientRect();
      this.style.setProperty('--toolbar-anchor-x', `${left + width / 2}px`);
    }
    this.classList.add('open');
    this.requestUpdate();
  }

  hide() {
    this.classList.remove('open');
    this._menus.forEach((m) => m.close());
    this.requestUpdate();
  }

  // The toolbar box is a top-layer popover so it renders above a modal <dialog> (block
  // edit); keep its open state in sync with the `.open` class after each render.
  _syncPopover() {
    const wrap = this._wrap;
    if (!wrap?.showPopover) return;
    const isOpen = wrap.matches(':popover-open');
    if (this.open && !isOpen) {
      try { wrap.showPopover(); } catch { /* not yet connected */ }
    } else if (!this.open && isOpen) {
      try { wrap.hidePopover(); } catch { /* already hidden */ }
    }
  }

  get open() {
    return this.classList.contains('open');
  }

  get isInteracting() {
    return (this._picker?.open ?? false)
      || (this._altDialogOpen ?? false)
      || (this._linkPicking ?? false)
      || this._menus.some((m) => m.open);
  }

  /* ---- Keyboard ---- */

  /** Alt+F10 lands here (via toolbarController.focusToolbar). */
  async focusFirst() {
    await this.updateComplete;
    return focusFirstItem(this._wrap);
  }

  _onToolbarFocusIn(e) {
    this._rovingItem = e.target;
  }

  _onToolbarKeydown(e) {
    // An open picker/menu owns its keys (it also prevents the Escape that closes it).
    if (e.defaultPrevented || this.isInteracting) return;
    if (handleToolbarNavKey(e, this._wrap)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      toolbarController.restoreFocus();
    }
  }

  _icon(name) {
    return html`<svg aria-hidden="true" class="icon" viewBox="0 0 20 20"><use href="/img/icons/s2-icon-${name}-20-n.svg#icon"></use></svg>`;
  }

  /* ---- Block-type picker ---- */

  _syncBlockTypePicker() {
    const picker = this._picker;
    if (!picker || !this.view) return;
    const raw = getBlockTypePickerValue(this.view.state);
    if (BLOCK_TYPE_LABELS.has(raw)) {
      picker.value = raw;
      picker.labelOverride = '';
    } else {
      picker.value = '';
      picker.labelOverride = blockTypeLabelForRaw(raw);
    }
  }

  _onBlockTypeChange(e) {
    if (!this.view) return;
    const cmd = COMMAND_BY_ID.get(e.detail.value);
    if (cmd) {
      cmd.apply(this.view);
      this.requestUpdate();
      toolbarController.restoreFocus();
      toolbarController.refresh();
    }
  }

  /* ---- Command queries ---- */

  _isCommandActive(id) {
    if (!this.view) return false;
    return COMMAND_BY_ID.get(id)?.active?.(this.view.state) ?? false;
  }

  _isCommandVisible(id) {
    if (!this.view) return true;
    const cmd = COMMAND_BY_ID.get(id);
    return cmd?.visible ? cmd.visible(this.view.state) : true;
  }

  _isCommandDisabled(id) {
    if (!this.view) return false;
    const cmd = COMMAND_BY_ID.get(id);
    return cmd?.disabled ? cmd.disabled(this.view.state) : false;
  }

  _hasVisibleCommands(items) {
    return items.some(({ id }) => this._isCommandVisible(id));
  }

  /* ---- Toolbar button click ---- */

  _onToolbarClick(e) {
    e.preventDefault();
    if (!this.view) return;
    const btn = e.target instanceof Element ? e.target.closest('button') : null;
    if (!btn || btn.disabled) return;
    const { id } = btn.dataset;
    if (!id) return;
    COMMAND_BY_ID.get(id)?.apply(this.view);
    this.requestUpdate();
    if (!this._linkDialogOpen && !this._altDialogOpen) {
      toolbarController.restoreFocus();
      toolbarController.refresh();
    }
  }

  /* ---- Link dialog ---- */

  openLinkDialog(view) {
    if (view) this.view = view;
    if (!this.view) return;
    const info = getLinkInfoInSelection(this.view.state);
    if (info) {
      this._linkHref = info.href;
      this._linkText = info.text;
      this._anchorTitle = info.title;
    } else {
      const { from, to } = this.view.state.selection;
      this._linkHref = '';
      this._linkText = from !== to ? this.view.state.doc.textBetween(from, to) : '';
      this._anchorTitle = '';
    }
    this.hide();
    this._linkDialogOpen = true;
  }

  async _closeLinkDialog() {
    this._linkDialogOpen = false;
    await this._dialogClosed('da-link-dialog');
    toolbarController.restoreFocus();
    toolbarController.refresh();
  }

  _onLinkDialogSubmit(e) {
    const { href, text, title } = e.detail;
    this._closeLinkDialog();
    applyLink(this.view, { href, text, title });
  }

  get linkDialogOpen() { return this._linkDialogOpen ?? false; }

  /* ---- Link picking (Browse panel) ---- */

  // The dialog is modal, so it steps aside while the Browse panel is used to pick a page.
  _onLinkDialogBrowse(e) {
    const { href, text, title } = e.detail;
    this._linkHref = href;
    this._linkText = text;
    this._anchorTitle = title;
    const { state } = this.view;
    this._pickOrigin = { doc: state.doc, selection: state.selection };
    this._pickPanelShown = this._toolPanelView === 'files';
    this._linkDialogOpen = false;
    this._linkPicking = true;
    canvasBus.linkPickRequest.emit({});
    document.addEventListener('keydown', this._onLinkPickKeydown);
    document.dispatchEvent(new CustomEvent(
      PANEL_EVENT.OPEN,
      { detail: { section: 'tools', id: 'files' } },
    ));
  }

  // Closing the panel or switching away from Browse cancels the pick.
  _onToolPanelView(id) {
    this._toolPanelView = id;
    if (!this._linkPicking) return;
    if (id === 'files') this._pickPanelShown = true;
    else if (this._pickPanelShown) this._onLinkPicked({ cancelled: true });
  }

  // Skips Escapes already handled (e.g. clearing the panel's filter) or meant for a dialog.
  _onLinkPickKeydown = (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (e.composedPath().some((el) => el.tagName === 'DIALOG')) return;
    e.preventDefault();
    this._onLinkPicked({ cancelled: true });
  };

  _endLinkPick() {
    document.removeEventListener('keydown', this._onLinkPickKeydown);
    this._linkPicking = false;
    canvasBus.linkPickRequest.emit(null);
  }

  _onLinkPicked(detail) {
    if (!this._linkPicking) return;
    this._endLinkPick();
    if (detail?.href) this._linkHref = detail.href;
    // Clicking in the panel can't move the editor selection, but clicking in the editor
    // meanwhile can; restore it unless the document changed underneath.
    const { doc, selection } = this._pickOrigin ?? {};
    this._pickOrigin = null;
    const { state } = this.view;
    if (state.doc === doc && !state.selection.eq(selection)) {
      this.view.dispatch(state.tr.setSelection(selection));
    }
    this._linkDialogOpen = true;
  }

  /* ---- Alt text dialog ---- */

  openAltDialog() {
    if (!this.view) return;
    this._altText = this.view.state.selection.node?.attrs?.alt ?? '';
    this.hide();
    this._altDialogOpen = true;
  }

  async _closeAltDialog() {
    this._altDialogOpen = false;
    await this._dialogClosed('da-alt-dialog');
    toolbarController.restoreFocus();
    toolbarController.refresh();
  }

  _onAltDialogSubmit(e) {
    const { alt } = e.detail;
    if (!this.view) return;
    const { pos } = this.view.state.selection.$anchor;
    this._closeAltDialog();
    this.view.dispatch(this.view.state.tr.setNodeAttribute(pos, 'alt', alt));
  }

  get altDialogOpen() { return this._altDialogOpen ?? false; }

  /** Submitting doesn't close the modal itself: it stays open, and everything outside it
   * inert, until it re-renders closed — so focus can only return to the editor after. */
  async _dialogClosed(selector) {
    await this.updateComplete;
    await this.shadowRoot.querySelector(selector)?.updateComplete;
  }

  /* ---- AEM assets check ---- */

  async _checkAemAssets() {
    const { org, site } = this;
    if (!org || !site) {
      this._hasAemAssets = false;
      this._uploadDisabled = false;
      return;
    }
    const { getRepositoryConfig } = await import('../ew-panel-extensions/aem-assets.js');
    const config = await getRepositoryConfig(org, site);
    if (this.org !== org || this.site !== site) return;
    this._hasAemAssets = config !== null;
    // Only set with AEM Assets configured, so authors can always add images somehow.
    this._uploadDisabled = config?.disableLocalUpload === true;
  }

  /* ---- Add image ---- */

  triggerAddImage() {
    if (!this.view) return;
    if (this._uploadDisabled) this._openAemAssets();
    else this._triggerUpload();
  }

  _triggerUpload() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = SUPPORTED_IMAGE_TYPES.join(',');
    input.addEventListener('change', (e) => this._onFileSelected(e), { once: true });
    input.click();
  }

  async _onFileSelected(e) {
    const file = e.target.files?.[0];
    if (!file || !this.view || !this.sourceUrl) return;
    const [{ getSourceUploadContext }, { uploadImageFile }] = await Promise.all([
      import('../ew-editor-doc/prose-plugins/sourceUploadContext.js'),
      import('../ew-editor-doc/prose-plugins/imageDrop.js'),
    ]);
    const details = getSourceUploadContext(this.sourceUrl);
    if (!details) return;
    await uploadImageFile(this.view, file, details);
  }

  _openAemAssets() {
    document.dispatchEvent(new CustomEvent(
      PANEL_EVENT.OPEN,
      { detail: { section: 'tools', id: 'aem-assets-panel', options: { modal: true } } },
    ));
  }

  /* ---- Rendering ---- */

  willUpdate(changed) {
    // A new editor view (e.g. another page opened) invalidates the pending link.
    if (this._linkPicking && changed.has('view') && changed.get('view')) this._endLinkPick();
  }

  updated(changed) {
    this._syncBlockTypePicker();
    if (changed.has('org') || changed.has('site')) {
      this._checkAemAssets();
    }
    this._syncPopover();
    syncRovingTabindex(this._wrap, this._rovingItem);
  }

  _renderToolbarButton({ id, label, icon }) {
    const hidden = !this._isCommandVisible(id);
    const disabled = this._isCommandDisabled(id);
    const pressed = this._isCommandActive(id);
    return html`
      <button
        type="button"
        class="toolbar-btn"
        aria-label=${label}
        title=${label}
        aria-pressed=${pressed ? 'true' : 'false'}
        ?hidden=${hidden}
        ?disabled=${disabled}
        data-id=${id}
      >${this._icon(icon)}</button>
    `;
  }

  _renderReadOnlyComment() {
    const [{ id, label, icon }] = COMMENT_ITEMS;
    return html`
      <button type="button" class="toolbar-btn toolbar-btn-labeled" data-id=${id}>
        ${this._icon(icon)}<span>${label}</span>
      </button>`;
  }

  _renderAddImageItem(item) {
    const imageItem = this.view && isImageNodeSelected(this.view.state)
      ? { ...item, label: 'Replace image', icon: 'image' }
      : item;
    // Uploads disabled: the button opens AEM Assets directly (see triggerAddImage).
    if (!this._hasAemAssets || this._uploadDisabled) return this._renderToolbarButton(imageItem);
    const menuItems = [
      { id: 'upload', label: 'Upload' },
      { id: 'aem-assets', label: 'AEM Assets' },
    ];
    return html`
      <nx-menu placement="above" .items=${menuItems}
        @select=${(e) => {
          if (e.detail.id === 'upload') this._triggerUpload();
          else this._openAemAssets();
        }}>
        <button slot="trigger" type="button" class="toolbar-btn"
          aria-label=${imageItem.label} title=${imageItem.label}>
          ${this._icon(imageItem.icon)}
        </button>
      </nx-menu>
    `;
  }

  _renderImageItem(item) {
    if (item.id === 'image-add') return this._renderAddImageItem(item);
    return this._renderToolbarButton(item);
  }

  _onTableMenuSelect(e) {
    if (!this.view) return;
    COMMAND_BY_ID.get(e.detail.id)?.apply(this.view);
    this.requestUpdate();
    toolbarController.restoreFocus();
    toolbarController.refresh();
  }

  _renderTableMenu() {
    const items = TABLE_ITEMS
      .filter(({ id }) => this._isCommandVisible(id))
      .map(({ id, label, icon }) => ({ id, label, icon }));
    return html`
      <nx-menu placement="above" .items=${items}
        @select=${(e) => this._onTableMenuSelect(e)}>
        <button slot="trigger" type="button" class="toolbar-btn"
          aria-label="Edit table" title="Edit table">
          ${this._icon('tableedit')}
        </button>
      </nx-menu>
    `;
  }

  _renderBlockTypePicker() {
    return html`
      <span class="toolbar-block-type-wrap">
        <nx-picker
          class="toolbar-block-type"
          placement="above"
          .items=${BLOCK_TYPE_PICKER_ITEMS}
          value="paragraph"
          @change=${(e) => this._onBlockTypeChange(e)}
        ></nx-picker>
      </span>
    `;
  }

  _renderSections() {
    const renderButtons = (items) => items.map((i) => this._renderToolbarButton(i));
    const renderImageItems = (items) => items.map((i) => this._renderImageItem(i));

    const inWysiwyg = this.activeSurface === 'wysiwyg';
    // The iframe owns insertion, but a selected image can be replaced here.
    const imageItems = inWysiwyg
      ? IMAGE_ITEMS.filter((i) => i.id !== 'image-add'
        || (this.view && isImageNodeSelected(this.view.state)))
      : IMAGE_ITEMS;

    // `wysiwyg` marks sections offered while editing in the WYSIWYG iframe. The
    // iframe owns block-level structure (block type, lists, tables), so those are
    // doc-only; inline marks, links, image and comment controls stay in both.
    const sections = [
      { items: PICKER_DEFS, wysiwyg: false, render: () => this._renderBlockTypePicker() },
      { items: MARK_ITEMS, wysiwyg: true, render: () => renderButtons(MARK_ITEMS) },
      { items: STRUCTURE_ITEMS, wysiwyg: false, render: () => renderButtons(STRUCTURE_ITEMS) },
      { items: TABLE_ITEMS, wysiwyg: false, render: () => this._renderTableMenu() },
      { items: LINK_ITEMS, wysiwyg: true, render: () => renderButtons(LINK_ITEMS) },
      { items: imageItems, wysiwyg: true, render: () => renderImageItems(imageItems) },
      { items: COMMENT_ITEMS, wysiwyg: true, render: () => renderButtons(COMMENT_ITEMS) },
    ];

    if (this.view?.editable === false) return this._renderReadOnlyComment();
    const allowed = inWysiwyg ? sections.filter((s) => s.wysiwyg) : sections;
    const visible = allowed.filter(({ items }) => this._hasVisibleCommands(items));
    return visible.flatMap(({ render }, i) => {
      const part = render();
      return i === 0 ? [part] : [html`<span class="toolbar-sep" aria-hidden="true"></span>`, part];
    });
  }

  render() {
    const disabled = !this.view;
    return html`
      <div class="toolbar-wrap" popover="manual" role="toolbar"
        aria-label="Text formatting" aria-orientation="horizontal"
        @pointerdown=${() => clearKeyboardFocus(this._wrap)}
        @mousedown=${(e) => e.preventDefault()}
        @focusin=${(e) => this._onToolbarFocusIn(e)}
        @keydown=${(e) => this._onToolbarKeydown(e)}
        @close=${(e) => returnFocusFromPopup(e, this._wrap)}>
        <div class="toolbar-actions" ?data-disabled=${disabled}
          @click=${(e) => this._onToolbarClick(e)}>
          ${this._renderSections()}
        </div>
      </div>
      <da-link-dialog
        ?open=${this.linkDialogOpen}
        show-title
        .href=${this._linkHref ?? ''}
        .text=${this._linkText ?? ''}
        .anchorTitle=${this._anchorTitle ?? ''}
        browsable
        @da-link-browse=${this._onLinkDialogBrowse}
        @da-link-submit=${this._onLinkDialogSubmit}
        @close=${this._closeLinkDialog}
      ></da-link-dialog>
      <da-alt-dialog
        ?open=${this.altDialogOpen}
        .alt=${this._altText ?? ''}
        @da-alt-submit=${this._onAltDialogSubmit}
        @close=${this._closeAltDialog}
      ></da-alt-dialog>
    `;
  }
}

customElements.define('ew-selection-toolbar', EwSelectionToolbar);

export default EwSelectionToolbar;
