import { LitElement, html, nothing } from 'da-lit';
import { getNx } from '../../../../scripts/utils.js';

// Styles
const { loadStyle } = await import(`${getNx()}/utils/utils.js`);
const STYLE = await loadStyle(import.meta.url);

const ICON_NAMES = {
  close: 's2-icon-close-20-n',
  rename: 's2-icon-rename-20-n',
  favorite: 's2-icon-star-20-n',
  copy: 's2-icon-copy-20-n',
  cut: 's2-icon-cut-20-n',
  paste: 's2-icon-paste-20-n',
  delete: 's2-icon-delete-20-n',
  share: 's2-icon-share-20-n',
  publish: 's2-icon-publish-20-n',
  preview: 's2-icon-preview-20-n',
  preflight: 's2-icon-badgeverified-20-n',
  coworker: 's2-icon-coworker-20-n',
};

const icon = (name) => html`<svg viewBox="0 0 20 20" aria-hidden="true"><use href="/img/icons/${ICON_NAMES[name]}.svg#icon"></use></svg>`;

export default class DaActionBar extends LitElement {
  static properties = {
    items: { attribute: false },
    permissions: { attribute: false },
    canDelete: { attribute: false },
    canAskCoworker: { type: Boolean },
    loading: { attribute: false },
    isFavorite: { attribute: false },
    isHlx6: { attribute: false },
    hidePublishConfs: { attribute: false },
    enforcePreflight: { attribute: false },
    preflightEnabled: { attribute: false },
    _isCopying: { state: true },
    _isDeleting: { state: true },
    _isMoving: { state: true },
    currentPath: { type: String },
  };

  constructor() {
    super();
    this.items = [];
    this.currentPath = '';
    this.isFavorite = false;
    this.hidePublishConfs = [];
    this.canDelete = true;
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [STYLE];
  }

  async update(props) {
    if (props.has('items')) {
      // Reset state when items go empty
      if (this.items.length === 0) {
        this._isCopying = false;
        this._isMoving = false;
        this._isDeleting = false;
      }
    }

    super.update(props);
  }

  handleClear() {
    this._isCopying = false;
    this._isMoving = false;
    this._isDeleting = false;
    const opts = { detail: true, bubbles: true, composed: true };
    const event = new CustomEvent('clearselection', opts);
    this.dispatchEvent(event);
  }

  handleRename() {
    const opts = { detail: true, bubbles: true, composed: true };
    const event = new CustomEvent('rename', opts);
    this.dispatchEvent(event);
  }

  handleFavorite() {
    const opts = { bubbles: true, composed: true };
    const event = new CustomEvent('onfavorite', opts);
    this.dispatchEvent(event);
  }

  handleAskCoworker() {
    this.dispatchEvent(new CustomEvent('askcoworker', { bubbles: true, composed: true }));
  }

  handleCopy() {
    this._isCopying = true;
  }

  handleShortcut(key) {
    if (!this.items.length || !['c', 'x', 'v'].includes(key.toLowerCase())) return false;
    const button = this.shadowRoot.querySelector(
      `button[data-shortcut="${key.toLowerCase()}"]:not(:disabled)`,
    );
    if (!button) return false;
    button.click();
    return true;
  }

  handleMove() {
    this._isCopying = true;
    this._isMoving = true;
  }

  handlePaste() {
    if (this._isMoving && !this.inNewDir()) {
      this.handleClear();
      return;
    }
    const detail = { move: this._isMoving };
    const opts = { bubbles: true, composed: true };
    const event = new CustomEvent('onpaste', { ...opts, detail });
    this.dispatchEvent(event);
  }

  handleDelete() {
    const opts = { bubbles: true, composed: true };
    const event = new CustomEvent('ondelete', opts);
    this.dispatchEvent(event);
  }

  handlePreview() {
    const opts = { bubbles: true, composed: true };
    const event = new CustomEvent('onpreview', opts);
    this.dispatchEvent(event);
  }

  handlePublish() {
    const opts = { bubbles: true, composed: true };
    const event = new CustomEvent('onpublish', opts);
    this.dispatchEvent(event);
  }

  handlePreflight() {
    const opts = { bubbles: true, composed: true };
    const event = new CustomEvent('onpreflight', opts);
    this.dispatchEvent(event);
  }

  async handleShare() {
    const { items2Clipboard } = await import('../shared/list.js');
    items2Clipboard(this.items);
    const opts = { bubbles: true, composed: true };
    const event = new CustomEvent('onshare', opts);
    this.dispatchEvent(event);
  }

  inNewDir() {
    // items can only be selected from the same directory
    const itemPath = this.items?.[0]?.path;
    const itemDir = itemPath?.split('/').slice(0, -1).join('/');
    return itemDir !== this.currentPath;
  }

  get _canWrite() {
    if (!this.permissions) return false;
    return this.permissions.some((permission) => permission === 'write');
  }

  get _canAemAction() {
    return this._canWrite && this.items.some((item) => item.ext && item.ext !== 'link') && !this._isCopying;
  }

  get _hidePublish() {
    return this.hidePublishConfs.some(
      (prefix) => this.items.some((item) => item.path?.startsWith(prefix)),
    );
  }

  get _canPublish() {
    return this._canAemAction && !this._hidePublish;
  }

  get _canPreflight() {
    // Browse preflight is canvas-only. Read-only check, so no write permission needed.
    // Pages only, for now.
    if (!this.preflightEnabled) return false;
    return this.items.some((item) => item.ext === 'html') && !this._isCopying;
  }

  get _requirePreflight() {
    return !!(this.preflightEnabled && this.enforcePreflight);
  }

  // Publish is only gated when the selection includes a page.
  get _publishNeedsPreflight() {
    return this._requirePreflight && this.items.some((item) => item.ext === 'html');
  }

  get _canRename() {
    if (!this._canWrite) return false;
    const isFolder = !this.items[0]?.ext;
    if (this.isHlx6 && isFolder) return false;
    return true;
  }

  get _canCut() {
    return this._canWrite && !this.isHlx6;
  }

  get _canDelete() {
    // `canDelete` is gated by the site config's browser.allowDelete allowlist.
    return this._canWrite && this.canDelete;
  }

  get _canShare() {
    return this.items.some((item) => item.ext && item.ext !== 'link') && !this._isCopying;
  }

  get currentAction() {
    const itemStr = this.items.length > 1 ? 'items' : 'item';
    if (this._isCopying && this._canWrite) {
      const folderName = this.currentPath.split('/').pop();
      return `Paste ${this.items.length} ${itemStr} into ${folderName}`;
    }
    return `${this.items.length} ${itemStr} selected`;
  }

  render() {
    const publishLabel = this._publishNeedsPreflight ? 'Publish (preflight required)' : 'Publish';
    return html`
      <div class="da-action-bar" role="gridcell" aria-label="Action Bar">
        <div class="da-action-bar-left-rail" role="presentation">
          <button
            class="close-circle"
            @click=${this.handleClear}
            title="Unselect items"
            aria-label="Unselect items">
            ${icon('close')}
          </button>
          <span role="status" aria-live="polite">${this.currentAction}</span>
        </div>
        <div class="da-action-bar-right-rail" role="toolbar">
          ${this.canAskCoworker ? html`
            <button aria-label="Ask Coworker" title="Ask Coworker"
              @click=${this.handleAskCoworker}>
              ${icon('coworker')}
              <span>Ask Coworker</span>
            </button>` : ''}
          <button
            @click=${this.handleRename}
            aria-label="Rename"
            title="Rename"
            class="rename-button ${this._canRename ? '' : 'hide'} ${this.items.length === 1 ? '' : 'hide'} ${this._isCopying ? 'hide' : ''}">
            ${icon('rename')}
            <span>Rename</span>
          </button>
          <button
            @click=${this.handleFavorite}
            aria-label=${this.isFavorite ? 'Remove favorite' : 'Favorite'}
            title=${this.isFavorite ? 'Remove favorite' : 'Favorite'}
            aria-pressed=${this.isFavorite ? 'true' : 'false'}
            class="favorite-button ${this.isFavorite ? 'is-favorited' : ''} ${this.items.length === 1 ? '' : 'hide'} ${this._isCopying ? 'hide' : ''}">
            ${icon('favorite')}
            <span>${this.isFavorite ? 'Remove favorite' : 'Favorite'}</span>
          </button>
          <button
            @click=${this.handleCopy}
            aria-label="Copy"
            title="Copy"
            data-shortcut="c"
            aria-keyshortcuts="Meta+C Control+C"
            ?disabled=${this._isCopying}
            class="copy-button ${this._isCopying ? 'hide' : ''}">
            ${icon('copy')}
            <span>Copy</span>
          </button>
          <button
            @click=${this.handleMove}
            aria-label="Cut"
            title="Cut"
            data-shortcut="x"
            aria-keyshortcuts="Meta+X Control+X"
            ?disabled=${!this._canCut || this._isCopying}
            class="copy-button ${this._canCut ? '' : 'hide'} ${this._isCopying ? 'hide' : ''}">
            ${icon('cut')}
            <span>Cut</span>
          </button>
          <button
            @click=${this.handlePaste}
            aria-label="Paste"
            title="Paste"
            data-shortcut="v"
            aria-keyshortcuts="Meta+V Control+V"
            ?disabled=${!this._canWrite || !this._isCopying}
            class="copy-button ${this._canWrite ? '' : 'hide'} ${this._isCopying ? '' : 'hide'}">
            ${icon('paste')}
            <span>Paste</span>
          </button>
          <button
            @click=${this.handleDelete}
            aria-label="Delete"
            title="Delete"
            class="delete-button ${this._canDelete ? '' : 'hide'} ${this._isCopying ? 'hide' : ''}">
            ${icon('delete')}
            <span>Delete</span>
          </button>
          <button
            @click=${this.handlePreview}
            aria-label="Preview"
            title="Preview"
            ?disabled=${!!this.loading}
            class="preview-button ${this._canAemAction ? '' : 'hide'} ${this.loading === 'preview' ? 'loading' : ''}">
            ${icon('preview')}
            <span>Preview</span>
          </button>
          <button
            @click=${this.handlePreflight}
            aria-label="Preflight"
            title="Preflight"
            class="preflight-button ${this._canPreflight ? '' : 'hide'}">
            ${icon('preflight')}
            <span>Preflight</span>
          </button>
          <button
            @click=${this.handlePublish}
            aria-label=${publishLabel}
            title=${publishLabel}
            ?disabled=${!!this.loading}
            class="publish-button ${this._canPublish ? '' : 'hide'} ${this.loading === 'publish' ? 'loading' : ''}">
            ${icon('publish')}
            <span>Publish</span>
            ${this._publishNeedsPreflight ? html`<span class="da-preflight-dot is-required" aria-hidden="true"></span>` : nothing}
          </button>
          <button
            @click=${this.handleShare}
            aria-label="Share"
            title="Share"
            class="share-button ${this._canShare ? '' : 'hide'}">
            ${icon('share')}
            <span>Share</span>
          </button>
        </div>
      </div>`;
  }
}

customElements.define('da-actionbar', DaActionBar);
