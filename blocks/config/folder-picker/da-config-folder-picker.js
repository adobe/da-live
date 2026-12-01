import { LitElement, html, nothing } from 'da-lit';
import { getNx2Api } from '../../../scripts/utils.js';
import { listFolders, listSites } from './api.js';
import { conflictsWithCustomEditor } from '../panels/structured-content.js';

class DaConfigFolderPicker extends LitElement {
  static properties = {
    org: { attribute: false },
    initialPath: { attribute: false },
    excludedPaths: { attribute: false },
    conflictMappings: { attribute: false },
    _sites: { state: true },
    _site: { state: true },
    _path: { state: true },
    _folders: { state: true },
    _status: { state: true },
    _error: { state: true },
  };

  constructor() {
    super();
    this.org = '';
    this.initialPath = '';
    this.excludedPaths = [];
    this.conflictMappings = [];
    this._sites = [];
    this._site = '';
    this._path = '';
    this._folders = [];
    this._status = 'loading-sites';
    this._error = '';
    this._request = 0;
  }

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    this._loadSites();
  }

  _emit(name, detail = {}) {
    this.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true, detail }));
  }

  async _loadSites() {
    this._status = 'loading-sites';
    this._error = '';
    try {
      const { source } = await getNx2Api();
      const sites = await listSites(source, this.org);
      const initialSite = this.initialPath.split('/').filter(Boolean)[1];
      this._sites = initialSite && !sites.includes(initialSite)
        ? [...sites, initialSite].sort((a, b) => a.localeCompare(b)) : sites;
      this._site = initialSite || '';
      const parts = this.initialPath.split('/').filter(Boolean);
      this._path = initialSite ? parts.slice(2).join('/') : '';
      this._status = 'sites-ready';
      if (this._site) {
        await this._loadFolder(this._site, this._path);
      }
    } catch (error) {
      this._status = 'sites-error';
      this._error = error.message;
    }
  }

  async _loadFolder(site, path) {
    this._site = site;
    this._path = path;
    this._status = 'loading-folders';
    this._error = '';
    this._folders = [];
    this._request += 1;
    const request = this._request;
    try {
      const { source } = await getNx2Api();
      const folders = await listFolders(source, this.org, site, path ? `/${path}` : '');
      if (request !== this._request || !this.isConnected) return;
      this._folders = folders;
      this._status = 'folders-ready';
    } catch (error) {
      if (request !== this._request || !this.isConnected) return;
      this._status = 'folders-error';
      this._error = error.message;
    }
  }

  _backToSites() {
    this._request += 1;
    this._site = '';
    this._path = '';
    this._folders = [];
    this._status = 'sites-ready';
    this._error = '';
  }

  _pathFor(site = this._site, path = this._path) {
    return `/${this.org}/${site}${path ? `/${path}` : ''}`;
  }

  _isExcluded(path) {
    return this.excludedPaths.includes(path);
  }

  _getConflicts(path) {
    return conflictsWithCustomEditor(path, this.conflictMappings);
  }

  _renderBreadcrumbs() {
    const parts = this._path.split('/').filter(Boolean);
    return html`
      <div class="config-folder-navigation">
        <button type="button" class="nx-action-btn-quiet nx-btn-sm config-folder-back"
          @click=${() => this._backToSites()}>‹ All sites</button>
        <nav class="config-folder-breadcrumbs" aria-label="Current folder">
          <span class="config-folder-crumb-separator" aria-hidden="true">/</span>
          <button type="button" class="nx-action-btn-quiet nx-btn-sm config-folder-crumb"
            @click=${() => this._loadFolder(this._site, '')}>${this._site}</button>
          ${parts.map((part, index) => {
    const path = parts.slice(0, index + 1).join('/');
    return html`<span class="config-folder-crumb-separator" aria-hidden="true">/</span>
      <button type="button" class="nx-action-btn-quiet nx-btn-sm config-folder-crumb"
        @click=${() => this._loadFolder(this._site, path)}>${part}</button>`;
  })}
        </nav>
      </div>`;
  }

  _renderFolders() {
    let content;
    if (this._status === 'loading-sites' || this._status === 'loading-folders') {
      content = html`
        <div class="config-loading config-folder-loading" role="status">
          <span class="nx-loading-spinner" aria-hidden="true"></span>
          <span>Loading ${this._site ? 'folders' : 'sites'}…</span>
        </div>`;
    } else if (this._status === 'sites-error' || this._status === 'folders-error') {
      content = html`<p class="config-folder-error" role="alert">${this._error}</p>`;
    } else if (!this._site && !this._sites.length) {
      content = html`<p class="config-message">No sites are available to browse.</p>`;
    } else if (this._site && !this._folders.length) {
      content = html`<p class="config-message">No subfolders here.</p>`;
    } else if (!this._site) {
      content = html`
      <ul class="config-folder-list">
        ${this._sites.map((site) => html`
          <li>
            <button type="button" class="nx-action-btn-quiet config-folder-entry config-folder-site-entry"
              aria-label=${`Browse ${site}`} @click=${() => this._loadFolder(site, '')}>
              <span class="config-folder-entry-chevron" aria-hidden="true">›</span>
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <use href="/img/icons/S2_Icon_Apps_20_N.svg#icon"></use>
              </svg>
              <span>${site}</span>
            </button>
          </li>`)}
      </ul>`;
    } else {
      content = html`
      <ul class="config-folder-list">
        ${this._folders.map((folder) => {
    const folderPath = [this._path, folder.name].filter(Boolean).join('/');
    return html`
          <li>
          <button type="button" class="nx-action-btn-quiet config-folder-entry"
            aria-label=${`Open ${folder.name}`}
              @click=${() => this._loadFolder(this._site, folderPath)}>
            <span class="config-folder-entry-chevron" aria-hidden="true">›</span>
            <span>${folder.name}</span>
            </button>
          </li>`;
  })}
      </ul>`;
    }
    return html`<div class="config-folder-list-viewport">${content}</div>`;
  }

  render() {
    const currentPath = this._pathFor();
    const conflicts = this._getConflicts(currentPath);
    const isExcluded = this._isExcluded(currentPath);
    const canAdd = !!this._site && !!this._path && !isExcluded && !conflicts.length;
    return html`
      <nx-dialog class="config-folder-dialog" title="Browse folders" @close=${(event) => {
    if (event.target === event.currentTarget) this._emit('folder-cancel');
  }}>
        <div class="config-folder-picker">
          ${this._site ? this._renderBreadcrumbs() : html`<p class="config-folder-heading">Choose a site</p>`}
          ${this._renderFolders()}
          ${this._site && this._path && isExcluded
    ? html`<p class="config-folder-error" role="status">This folder is already configured.</p>` : nothing}
            ${this._site && this._path && conflicts.length ? html`
              <p class="config-folder-error" role="status">
                This folder is already mapped to another editor: ${conflicts[0].editor}
              </p>` : nothing}
        </div>
        <button type="button" slot="actions" class="nx-form-btn-secondary"
          @click=${() => this._emit('folder-cancel')}>Cancel</button>
        <button type="button" slot="actions" class="nx-form-btn-primary" ?disabled=${!canAdd}
          @click=${() => this._emit('folder-selected', { path: currentPath })}>
          ${this.initialPath ? 'Update folder' : 'Add this folder'}
        </button>
      </nx-dialog>`;
  }
}

if (!customElements.get('da-config-folder-picker')) {
  customElements.define('da-config-folder-picker', DaConfigFolderPicker);
}
