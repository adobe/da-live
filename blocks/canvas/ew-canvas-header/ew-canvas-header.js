import { LitElement, html, nothing } from 'da-lit';

import { getNx, getNx2 } from '../../../scripts/utils.js';
import getSheet from '../../shared/sheet.js';
import { chatAvailability } from '../../shared/chat-panel.js';
import { canvasBus } from '../utils/canvas-bus.js';
import { VIEWPORTS } from '../utils/viewports.js';
import { getCommentsBridge, toggleComments, getCommentsVisible } from '../editor-utils/comments-bridge.js';

const { loadStyle } = await import(`${getNx()}/utils/utils.js`);
const { PANEL_EVENT, getSectionAtPosition } = await import(`${getNx()}/utils/panel.js`);

const style = await loadStyle(import.meta.url);
const buttons = await getSheet(`${getNx2()}/styles/buttons.css`);

const ICONS = {
  undo: '/img/icons/s2-icon-undo-20-n.svg',
  redo: '/img/icons/s2-icon-redo-20-n.svg',
  splitLeft: '/img/icons/s2-icon-splitleft-20-n.svg',
  splitRight: '/img/icons/s2-icon-splitright-20-n.svg',
  gridCompare: '/img/icons/s2-icon-gridcompare-20-n.svg',
  lock: '/img/icons/s2-icon-lock-20-n.svg',
  comment: '/img/icons/s2-icon-chat-20-n.svg',
};

const EDITOR_VIEWS = /** @type {const} */ (['layout', 'content', 'split']);
const VIEWPORT_ITEMS = VIEWPORTS.map(([value, label, , icon]) => (
  { value, label, icon, iconOnly: true }
));

class EWCanvasHeader extends LitElement {
  static properties = {
    /** `'layout'` / `'content'` = single pane; `'split'` = doc + WYSIWYG side by side */
    editorView: { type: String, reflect: true },
    undoAvailable: { type: Boolean },
    redoAvailable: { type: Boolean },
    authorized: { type: Boolean },
    hasUnresolvedMergeConflicts: { type: Boolean, reflect: true, attribute: 'has-conflicts' },
    canWrite: { type: Boolean },
    _chatDisabled: { state: true },
    _commentsVisible: { state: true },
    _commentCount: { state: true },
    _viewport: { state: true },
    _viewportOpen: { state: true },
  };

  constructor() {
    super();
    this.editorView = 'layout';
    this.undoAvailable = false;
    this.redoAvailable = false;
    this.authorized = true;
    this.hasUnresolvedMergeConflicts = false;
    this.canWrite = true;
    this._commentsVisible = false;
    this._commentCount = 0;
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style, buttons];
    this._unsubChat = chatAvailability.subscribe((enabled) => {
      this._chatDisabled = enabled !== true;
    });
    this._unsubControllerChange = canvasBus.commentsControllerState
      .subscribe(() => this._bindComments());
    this._unsubViewport = canvasBus.viewportState.subscribe(({ viewport }) => {
      this._viewport = viewport;
    });
    this._bindComments();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._unsubChat?.();
    this._unsubControllerChange?.();
    this._unsubViewport?.();
    this._unbindComments?.();
  }

  willUpdate(changed) {
    if (changed.has('editorView') && this.editorView !== 'layout') this._viewportOpen = false;
  }

  async _onViewportToggle({ currentTarget }) {
    if (this._viewportOpen) {
      this._viewportOpen = false;
      this.shadowRoot.querySelector('.viewport-popover')?.close?.();
      return;
    }
    this._viewportOpen = true;
    try {
      await Promise.all([
        import(`${getNx()}/blocks/shared/popover/popover.js`),
        import(`${getNx()}/blocks/shared/segmented-btn/segmented.js`),
      ]);
    } catch {
      this._viewportOpen = false;
      return;
    }
    await this.updateComplete;
    const popover = this.shadowRoot.querySelector('.viewport-popover');
    if (!popover?.isConnected || !this._viewportOpen) return;
    popover.show({ anchor: currentTarget, placement: 'below-end' });
    const control = popover.querySelector('nx-segmented-btn');
    await Promise.all([popover.updateComplete, control.updateComplete]);
    requestAnimationFrame(() => {
      if (popover.open) control.shadowRoot?.querySelector('[aria-pressed="true"]')?.focus();
    });
  }

  _onViewportChange({ detail }) {
    canvasBus.viewportState.emit({ viewport: detail.value });
  }

  _onViewportKeydown(event) {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    event.currentTarget.close();
    this.shadowRoot.querySelector('[data-action="viewport"]')?.focus();
  }

  _renderViewport() {
    if (this.editorView !== 'layout') return nothing;
    const [value, label, , icon] = VIEWPORTS.find(([id]) => id === this._viewport) ?? VIEWPORTS[0];
    return html`
      <button type="button" class="nx-action-btn-icon" data-action="viewport"
        aria-label=${`Viewport: ${label}`} title="Viewport" aria-haspopup="dialog"
        aria-expanded=${Boolean(this._viewportOpen)} @click=${this._onViewportToggle}>
        <svg aria-hidden="true" class="icon" viewBox="0 0 20 20"><use href="${icon}#icon"></use></svg>
      </button>
      <nx-popover class="viewport-popover" role="dialog" aria-label="Viewport"
        @close=${() => { this._viewportOpen = false; }} @keydown=${this._onViewportKeydown}>
        <nx-segmented-btn label="Preview width" .items=${VIEWPORT_ITEMS}
          .value=${value} @change=${this._onViewportChange}></nx-segmented-btn>
      </nx-popover>
    `;
  }

  _bindComments() {
    this._unbindComments?.();
    const syncVisible = () => { this._commentsVisible = getCommentsVisible(); };
    const syncCount = () => {
      this._commentCount = getCommentsBridge().controller?.counts?.active ?? 0;
    };
    syncVisible();
    syncCount();
    const { controller } = getCommentsBridge();
    if (!controller?.on) {
      this._unbindComments = null;
      return;
    }
    const offs = [controller.on('panelOpen', syncVisible), controller.on('counts', syncCount)];
    this._unbindComments = () => offs.forEach((off) => off?.());
  }

  _toggleComments() {
    toggleComments();
  }

  _openPanel(position) {
    const section = getSectionAtPosition(position);
    if (!section) return;
    document.dispatchEvent(new CustomEvent(PANEL_EVENT.OPEN, { detail: { section } }));
  }

  _undo() {
    canvasBus.undoRequest.emit();
  }

  _redo() {
    canvasBus.redoRequest.emit();
  }

  setEditorView(view) {
    if (this.hasUnresolvedMergeConflicts && view !== 'content') return;
    if (!EDITOR_VIEWS.includes(view) || view === this.editorView) return;
    this.editorView = view;
    canvasBus.editorViewRequest.emit({ view });
  }

  _renderIcon(name) {
    return html`<svg aria-hidden="true" class="icon" viewBox="0 0 20 20"><use href="${ICONS[name]}#icon"></use></svg>`;
  }

  _renderLock() {
    const label = "Read-only — you don't have write access";
    return html`
      <span class="nx-action-btn-icon read-only-icon" role="img" aria-label=${label} title=${label}>
        ${this._renderIcon('lock')}
      </span>`;
  }

  render() {
    if (!this.authorized) return nothing;
    return html`
      <header class="bar" part="bar">
        <div class="group group-start" part="group-start">
          ${this._chatDisabled !== false ? nothing : html`
          <button type="button" class="nx-action-btn-icon" part="btn toggle-before" data-action="open-panel-before" aria-label="Open before panel" @click=${() => this._openPanel('before')}>
            ${this._renderIcon('splitLeft')}
          </button>
          `}
          ${this.canWrite ? html`
          <button type="button" class="nx-action-btn-icon" part="btn" data-action="undo" aria-label="Undo" ?disabled=${!this.undoAvailable} @click=${this._undo}>
            ${this._renderIcon('undo')}
          </button>
          <button
            type="button"
            class="nx-action-btn-icon"
            part="btn"
            data-action="redo"
            aria-label="Redo"
            ?disabled=${!this.redoAvailable}
            @click=${this._redo}
          >
            ${this._renderIcon('redo')}
          </button>
          ` : nothing}
          ${this.canWrite ? nothing : this._renderLock()}
        </div>

        <div class="group group-center" part="group-center">
          <div class="segmented" role="group" aria-label="Editor view" part="editor-view-toggle">
            <button
              type="button"
              class="segment ${this.editorView === 'layout' ? 'is-selected' : ''}"
              aria-pressed=${this.editorView === 'layout'}
              title=${this.hasUnresolvedMergeConflicts ? 'Resolve conflicts to switch views' : nothing}
              ?disabled=${this.hasUnresolvedMergeConflicts}
              @click=${() => this.setEditorView('layout')}
            >Layout</button>
            <button
              type="button"
              class="segment ${this.editorView === 'content' ? 'is-selected' : ''}"
              aria-pressed=${this.editorView === 'content'}
              @click=${() => this.setEditorView('content')}
            >Content</button>
            <button
              type="button"
              class="segment segment-icon ${this.editorView === 'split' ? 'is-selected' : ''}"
              aria-pressed=${this.editorView === 'split'}
              aria-label="Split view"
              title=${this.hasUnresolvedMergeConflicts ? 'Resolve conflicts to switch views' : 'Split view'}
              ?disabled=${this.hasUnresolvedMergeConflicts}
              @click=${() => this.setEditorView('split')}
            >${this._renderIcon('gridCompare')}</button>
          </div>
        </div>

        <div class="group group-end" part="group-end">
          ${this._renderViewport()}
          <button
            type="button"
            class="nx-action-btn-icon comments-toggle ${this._commentsVisible ? 'is-active' : ''}"
            part="btn comments-toggle"
            data-action="toggle-comments"
            aria-label=${`${this._commentsVisible ? 'Hide comments' : 'Show comments'}${this._commentCount > 0 && !this._commentsVisible ? ` (${this._commentCount} active)` : ''}`}
            aria-pressed=${this._commentsVisible}
            @click=${this._toggleComments}
          >
            ${this._renderIcon('comment')}
            ${this._commentCount > 0 && !this._commentsVisible ? html`<span class="comment-count-chip" aria-hidden="true">${this._commentCount}</span>` : nothing}
          </button>
          <button type="button" class="nx-action-btn-icon" part="btn toggle-after" data-action="open-panel-after" aria-label="Open after panel" @click=${() => this._openPanel('after')}>
            ${this._renderIcon('splitRight')}
          </button>
        </div>
      </header>
    `;
  }
}

customElements.define('ew-canvas-header', EWCanvasHeader);
