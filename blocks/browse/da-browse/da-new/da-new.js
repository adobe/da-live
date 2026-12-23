import { LitElement, html, nothing } from 'da-lit';
import { sanitizeName, EMPTY_DOC } from '../../../shared/utils.js';
import { getNx, getNx2, getNx2Api, sanitizePathParts } from '../../../../scripts/utils.js';
import getEditPath, { EDITOR, toEditorName } from '../../../shared/da-file-item/edit-path.js';
import '../../../shared/da-confirm-dialog/da-confirm-dialog.js';
import '../../../shared/da-link-dialog/da-link-dialog.js';
import '../../../shared/da-name-dialog/da-name-dialog.js';

// Styles & Icons
const { loadStyle } = await import(`${getNx()}/utils/utils.js`);
const [BUTTONS, STYLE] = await Promise.all([
  loadStyle(`${getNx2()}/styles/buttons.css`),
  loadStyle(import.meta.url),
]);
await import(`${getNx()}/blocks/shared/menu/menu.js`);

const EMPTY_SHEET = JSON.stringify({
  ':type': 'sheet',
  ':sheetname': 'data',
  total: 0,
  limit: 0,
  offset: 0,
  data: [],
});

export default class DaNew extends LitElement {
  static properties = {
    fullpath: { type: String },
    editor: { type: String },
    variant: { type: String, reflect: true },
    permissions: { attribute: false },
    _createType: { state: true },
    _createDialogOpen: { state: true },
    _linkDialogOpen: { state: true },
    _loading: { state: true },
    _pendingUpload: { state: true },
    _error: { state: true },
    _isHlx6: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [BUTTONS, STYLE];
  }

  updated(changed) {
    if (changed.has('fullpath')) this._syncSiteType();
  }

  /** Sets whether the site is on Helix 6, which decides some of the New menu options. */
  async _syncSiteType() {
    const check = Symbol('site-type');
    this._siteTypeCheck = check;
    const [org, site] = sanitizePathParts(this.fullpath ?? '');
    let hlx6 = false;
    if (org && site) {
      try {
        const { isHlx6 } = await getNx2Api();
        hlx6 = Boolean(await isHlx6(org, site));
      } catch {
        // Without the site type, the site is treated as not on Helix 6.
      }
    }
    if (this._siteTypeCheck === check) this._isHlx6 = hlx6;
  }

  /**
   * Structured content (`.json`) is offered where the form editor edits it. Until all sites
   * are on Helix 6, only Helix 6 sites store it as `.json`.
   */
  get _canCreateStructuredContent() {
    return this._isHlx6 && toEditorName(this.editor) === EDITOR.FORM;
  }

  sendNewItem(item) {
    const opts = { detail: { item }, bubbles: true, composed: true };
    const event = new CustomEvent('newitem', opts);
    this.dispatchEvent(event);
  }

  handleNewType(e) {
    const type = e.detail?.id ?? e.target?.dataset?.type;
    if (type === 'link') {
      this._linkDialogOpen = true;
      return;
    }
    if (type === 'media') {
      this.shadowRoot.querySelector('#da-actions-file').click();
      return;
    }
    this._createType = type;
    this._createDialogOpen = true;
  }

  async _handleCreate(e) {
    const { name: finalName } = e.detail;
    this._createDialogOpen = false;
    this._loading = true;
    try {
      if (this._createType === 'folder') {
        const path = `${this.fullpath}/${finalName}`;
        const { source } = await getNx2Api();
        await source.createFolder(path);
        this.sendNewItem({ name: finalName, path });
      } else if (this._createType === 'structured-content') {
        // The form editor creates the document on its first edit, after a schema is picked.
        const path = `${this.fullpath}/${finalName}.json`;
        window.location = getEditPath({ path, ext: 'json', editor: this.editor });
      } else {
        const ext = this._createType === 'document' ? 'html' : 'json';
        const path = `${this.fullpath}/${finalName}.${ext}`;
        const { source } = await getNx2Api();
        const body = ext === 'html' ? EMPTY_DOC : EMPTY_SHEET;
        await source.save(path, { body });
        window.location = getEditPath({ path, ext, editor: this.editor });
      }
    } finally {
      this._loading = false;
    }
  }

  _handleCreateDialogClose() {
    this._createDialogOpen = false;
  }

  async _handleLinkSubmit(e) {
    const { href, text } = e.detail;
    const name = sanitizeName(text || '', { trimTrailing: true });
    if (!name) return;
    this._loading = true;
    this._error = null;
    try {
      const path = `${this.fullpath}/${name}.link`;
      const { source } = await getNx2Api();
      const resp = await source.save(path, { body: JSON.stringify({ externalUrl: href }) });
      if (!resp.ok) throw new Error(`Server responded with HTTP ${resp.status}.`);
      this.sendNewItem({ name, path, ext: 'link' });
    } catch (error) {
      this._error = `Could not create link "${name}". ${error.message}`;
    } finally {
      this._linkDialogOpen = false;
      this._loading = false;
    }
  }

  _handleLinkCancel() {
    this._linkDialogOpen = false;
  }

  async handleAddFile(e) {
    const file = e.target.files[0];
    if (!file || this._loading || this._pendingUpload) return;
    try {
      const split = file.name.split('.');
      const ext = split.pop();
      const name = sanitizeName(split.join('.'), { allowDot: true, trimTrailing: true });
      const path = `${this.fullpath}/${name}.${ext}`;
      await this._uploadFile({ file, name, path, ext });
    } finally {
      e.target.value = '';
    }
  }

  async _uploadFile(upload, replace = false) {
    const { file, ...item } = upload;
    this._loading = true;
    this._error = null;
    try {
      const { source } = await getNx2Api();
      if (!replace) {
        const metadata = await source.getMetadata(item.path);
        if (metadata.ok) {
          this._pendingUpload = upload;
          return;
        }
        if (metadata.status !== 404) {
          throw new Error(`Could not check whether the file exists (HTTP ${metadata.status}).`);
        }
      }
      const resp = await source.save(item.path, { body: file });
      if (!resp.ok) throw new Error(`Server responded with HTTP ${resp.status}.`);
      this.sendNewItem(item);
    } catch (error) {
      this._error = `Could not upload "${file.name}". ${error.message}`;
    } finally {
      this._loading = false;
    }
  }

  async _handleReplace() {
    const upload = this._pendingUpload;
    if (!upload || this._loading) return;
    this._pendingUpload = null;
    await this._uploadFile(upload, true);
  }

  _handleUploadCancel() {
    this._pendingUpload = null;
  }

  get _disabled() {
    if (!this.permissions) return true;
    return !this.permissions.some((permission) => permission === 'write');
  }

  get _createDialogTitle() {
    const titles = {
      folder: 'New folder',
      document: 'New page',
      sheet: 'New sheet',
      'structured-content': 'New structured content',
    };
    return titles[this._createType] ?? 'New';
  }

  render() {
    const accent = this.variant === 'accent';
    return html`
      <div class="da-actions-create">
        <nx-menu size="m" .items=${[
        { id: 'folder', label: 'Folder', icon: 'folder' },
        { id: 'document', label: 'Page', icon: 'filehtml' },
        { id: 'sheet', label: 'Sheet', icon: 'data' },
        ...(this._canCreateStructuredContent
    ? [{ id: 'structured-content', label: 'Structured content', icon: 'filetext' }]
    : []),
        { id: 'media', label: 'Media', icon: 'image' },
        // Helix 6 sites do not support `.link` files.
        ...(this._isHlx6 ? [] : [{ id: 'link', label: 'Link', icon: 'link' }]),
      ]} @select=${this.handleNewType}>
          <button slot="trigger" class="da-actions-new-button ${accent ? 'nx-btn-accent' : 'nx-action-btn-icon'}" ?disabled=${this._disabled || this._loading || !!this._pendingUpload} aria-label="New">
            ${accent ? html`<span class="da-actions-new-label">New</span>` : nothing}
            ${this._loading
        ? html`<span class="nx-loading-spinner" aria-hidden="true"></span>`
        : html`<svg viewBox="0 0 20 20" aria-hidden="true"><use href="/img/icons/s2-icon-${accent ? 'chevrondown' : 'addcircle'}-20-n.svg#icon"></svg>`} 
          </button>
        </nx-menu>
        <input type="file" id="da-actions-file" class="da-actions-file" @change=${this.handleAddFile} />
      </div>
    ${this._error ? html`<p role="alert">${this._error}</p>` : nothing}
    ${this._pendingUpload ? html`
    <da-confirm-dialog title="Replace 1 existing item"
      .action=${{ style: 'negative', label: 'Replace', click: () => this._handleReplace() }}
      @close=${this._handleUploadCancel}>
      <p>The following item already exists and will be replaced:</p>
      <ul><li>${this._pendingUpload.name}.${this._pendingUpload.ext}</li></ul>
    </da-confirm-dialog>` : nothing}
    <da-link-dialog
      dialog-title="Add link"
      saveLabel="Create"
      ?open=${this._linkDialogOpen}
      @da-link-submit=${this._handleLinkSubmit}
      @close=${this._handleLinkCancel}>
    </da-link-dialog>
    <da-name-dialog
      dialog-title="${this._createDialogTitle}"
      name-placeholder="${this._createType?.replace('-', ' ')} name"
      saveLabel="Create"
      ?open=${this._createDialogOpen}
      ?saving=${this._loading}
      @da-name-submit=${this._handleCreate}
      @close=${this._handleCreateDialogClose}>
    </da-name-dialog>`;
  }
}

customElements.define('da-new', DaNew);
