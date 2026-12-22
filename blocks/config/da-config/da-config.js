// <da-config>: edits org and site configuration one section at a time. The sections, where they
// show and where they're stored come from sections.js; this element owns the state (route, loaded
// data, unsaved work) and wires model.js (derived state) to views.js and the editors.

import { LitElement, html, nothing } from 'da-lit';
import { getNx, getNx2 } from '../../../scripts/utils.js';
import { canEditOrgConfig, canEditSiteConfig, getSiteConfigReadState } from '../../shared/config-access.js';
import { canEditSource } from '../../shared/source-access.js';
import getSheet from '../../shared/sheet.js';
import {
  ORG, SITE, tabsForScope, resolveSelection, tabFromUrl, urlWithTab, rememberSection,
  rememberedSection,
} from '../sections.js';
import { inFile, readFile, save, sheetUrl } from '../stores.js';
import { loadConfigs, listSites, setupLibrary, isDenied } from '../api.js';
import { siteNames } from '../../permissions/utils.js';
import { renderSettings } from '../editors/settings.js';
import { renderFileStatus, renderLibraryStatus } from '../editors/file-status.js';
import { cleanRow, matches, rowErrors, renderRows, renderRowDialog } from '../editors/rows.js';
import {
  editorContext, editState, mutationFor, needsSetup, inheritanceText, panelKey,
} from './model.js';
import {
  renderOrgForm, renderHeader, renderLoadStatus, renderTabs, renderPanelHeading, renderIntro,
  renderSetup, renderParts, renderSaveBar, renderConfirm, renderImportButton, renderImportDialog,
  renderDeleteConfirm,
} from './views.js';
import { SHELL } from '../messages.js';

await import(`${getNx()}/blocks/shared/picker/picker.js`);
await import(`${getNx()}/blocks/shared/search/search.js`);
await import(`${getNx()}/blocks/shared/segmented-btn/segmented.js`);
await import(`${getNx()}/blocks/shared/dialog/dialog.js`);
await import(`${getNx()}/blocks/shared/pills/pills.js`);
await import('../folder-picker/da-config-folder-picker.js');

const { loadStyle } = await import(`${getNx()}/utils/utils.js`);

const [form, buttons, spinner, style, tabStyle] = await Promise.all([
  getSheet(`${getNx2()}/styles/form.css`),
  getSheet(`${getNx2()}/styles/buttons.css`),
  getSheet(`${getNx2()}/styles/spinner.css`),
  loadStyle(import.meta.url),
  getSheet(new URL('./tabs.css', import.meta.url).href),
]);

async function toast(text, variant) {
  const { showToast } = await import(`${getNx2()}/blocks/shared/toast/toast.js`);
  showToast({ text, variant });
}

class DaConfig extends LitElement {
  static properties = {
    org: { attribute: false },
    site: { attribute: false },
    _status: { state: true },
    _httpStatus: { state: true },
    _configs: { state: true },
    _scopes: { state: true },
    _sites: { state: true },
    _siteNames: { state: true },
    _siteErrors: { state: true },
    _sectionId: { state: true },
    _partId: { state: true },
    _file: { state: true },
    _edits: { state: true },
    _rows: { state: true },
    _draft: { state: true },
    _picker: { state: true },
    _deleting: { state: true },
    _query: { state: true },
    _importing: { state: true },
    _busy: { state: true },
    _readOnly: { state: true },
    _confirm: { state: true },
  };

  constructor() {
    super();
    this.org = null;
    this.site = null;
    this._routeIndex = null;
    this._routePending = false;
    this._status = null;
    this._httpStatus = null;
    this._configs = { org: null, site: null };
    this._scopes = {};
    this._sites = [];
    this._siteNames = [];
    this._siteErrors = [];
    this._siteCheckQueue = [];
    this._activeSiteChecks = 0;
    this._sectionId = tabFromUrl(window.location.href);
    this._partId = null;
    this._file = null;
    this._resetScope();
    this._onBeforeUnload = (e) => {
      if (this._edit?.dirty) e.preventDefault();
    };
    // Traversing entries with different ?tab= values may not emit hashchange.
    this._onPopState = ({ state }) => {
      if (state?.configRoute) this.setRoute(state.configRoute);
    };
    // The setup app opens in another tab; re-check when the user comes back.
    this._onFocus = () => {
      if (this._status === 'ok' && this._needsSetup) this._load();
    };
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [form, buttons, spinner, style];
    window.addEventListener('beforeunload', this._onBeforeUnload);
    window.addEventListener('popstate', this._onPopState);
    window.addEventListener('focus', this._onFocus);
  }

  disconnectedCallback() {
    this._cancelSiteChecks();
    super.disconnectedCallback();
    window.removeEventListener('beforeunload', this._onBeforeUnload);
    window.removeEventListener('popstate', this._onPopState);
    window.removeEventListener('focus', this._onFocus);
  }

  willUpdate(changed) {
    const orgChanged = changed.has('org') && this.org !== changed.get('org');
    const siteChanged = changed.has('site') && this.site !== changed.get('site');
    if (orgChanged) this._loadSites();
    // Edits belong to one scope; setRoute and the scope picker guard navigation first.
    if (orgChanged || siteChanged) {
      this._resetScope();
      this._load();
      // Without `?tab=`, open the section last shown for this org/site.
      this._sectionId ??= rememberedSection(this.org, this.site);
    }
    // File-stored sections are read once the configs are in (a library's path is in the config).
    const fileKey = this._fileKey;
    if (fileKey !== this._fileFor) {
      this._fileFor = fileKey;
      this._file = null;
      if (fileKey) this._loadFile(fileKey);
    }
  }

  updated() {
    // nx-segmented-btn has no styling hooks, so add the tab design to its shadow root.
    this.shadowRoot.querySelectorAll('nx-segmented-btn').forEach(({ shadowRoot: root }) => {
      if (root && !root.adoptedStyleSheets.includes(tabStyle)) {
        root.adoptedStyleSheets = [...root.adoptedStyleSheets, tabStyle];
      }
    });
    // Keep `?tab=` and the remembered section in sync with the section shown.
    const { tab, section } = this._selection;
    if (this._routePending || this._status !== 'ok' || !section) return;
    if (tabFromUrl(window.location.href) !== section.id) {
      window.history.replaceState(window.history.state, '', urlWithTab(window.location.href, section.id));
    }
    rememberSection(this.org, this.site, tab.id, section.id);
  }

  setRoute(details) {
    const org = details?.org ?? null;
    const site = details?.site ?? null;
    const index = window.history.state?.configRoute?.index ?? (this._routeIndex ?? -1) + 1;
    // Keep each entry's position so cancelling Back/Forward restores it without replacing it.
    if (!window.history.state?.configRoute) {
      window.history.replaceState({ ...window.history.state, configRoute: { index, org, site } }, '', window.location.href);
    }
    const apply = () => {
      this._routeIndex = index;
      this._routePending = false;
      this.org = org;
      this.site = site;
    };
    if (this.org === org && this.site === site) {
      if (this._routePending) this._confirm = null;
      apply();
      this.requestUpdate();
      return;
    }
    this._routePending = true;
    this._guard(apply, () => { window.history.go(this._routeIndex - index); });
  }

  async _load() {
    const { org, site } = this;
    this._cancelSiteChecks();
    if (!org) {
      this._status = null;
      this._configs = { org: null, site: null };
      return;
    }
    this._status = 'loading';
    this._readOnly = true;
    this._accessScope = null;
    const load = {};
    this._loadingScope = load;
    const [result, writable] = await Promise.all([
      loadConfigs(org, site),
      site ? canEditSiteConfig(org, site) : canEditOrgConfig(org),
    ]);
    // The route changed while this load was in flight.
    if (this.org !== org || this.site !== site || this._loadingScope !== load) return;
    this._status = result.status;
    this._httpStatus = result.httpStatus ?? null;
    this._configs = { org: result.org, site: result.site };
    this._scopes = result.scopes;
    this._readOnly = !writable;
    this._accessScope = `${org}/${site ?? ''}`;
    this._loadSiteOptions();
  }

  async _loadSites() {
    const { org } = this;
    const load = {};
    this._listingSites = load;
    this._cancelSiteChecks();
    this._sites = [];
    this._siteNames = [];
    this._siteErrors = [];
    if (!org) return;
    const sites = await listSites(org);
    if (this.org !== org || this._listingSites !== load) return;
    this._sites = sites;
    this._loadSiteOptions();
  }

  async _loadSiteOptions() {
    const { org, site } = this;
    if (!this.isConnected || !org || this._accessScope !== `${org}/${site ?? ''}`) return;
    this._cancelSiteChecks();
    const load = {};
    this._loadingSiteOptions = load;
    // Listing omits some Helix 6 sites. Retain readable sites opened in this org.
    const candidates = siteNames(
      [...this._sites, ...this._siteNames, ...(site ? [site] : [])],
      this._configs.org?.permissions?.data ?? [],
    );
    const checks = candidates.map((name) => new Promise((resolve) => {
      this._siteCheckQueue.push({ org, name, resolve });
    }));
    this._drainSiteChecks();
    const states = await Promise.all(checks);
    if (this.org !== org || this.site !== site || this._loadingSiteOptions !== load) return;
    this._siteErrors = candidates.filter((name, index) => states[index] === 'error');
    this._siteNames = candidates.filter((name, index) => states[index] === 'allowed'
      || (states[index] === 'error' && this._siteNames.includes(name)));
  }

  _cancelSiteChecks() {
    this._loadingSiteOptions = null;
    this._siteCheckQueue.splice(0).forEach(({ resolve }) => resolve(null));
  }

  _drainSiteChecks() {
    while (this._activeSiteChecks < 4 && this._siteCheckQueue.length) {
      const { org, name, resolve } = this._siteCheckQueue.shift();
      this._activeSiteChecks += 1;
      getSiteConfigReadState(org, name).then(resolve).finally(() => {
        this._activeSiteChecks -= 1;
        this._drainSiteChecks();
      });
    }
  }

  get _fileKey() {
    const { section } = this._selection;
    if (this._status !== 'ok' || !section || !inFile(section.store)) return null;
    return `${this.org}/${this.site}/${section.id}`;
  }

  async _loadFile(key) {
    const { org, site } = this;
    const { store } = this._selection.section;
    this._file = { status: 'loading' };
    const load = {};
    this._loadingFile = load;
    const file = await readFile(store, { org, site, siteConfig: this._configs.site });
    const path = file.path ?? (file.status === 'unregistered' ? store.paths[0] : null);
    const canEdit = path && ['ok', 'unregistered'].includes(file.status)
      ? await canEditSource(org, site, path) : false;
    if (this._fileFor === key && this._loadingFile === load) {
      this._file = { ...file, canEdit };
    }
  }

  get _atSite() {
    return !!this.site;
  }

  get _tabs() {
    return tabsForScope(this._atSite ? SITE : ORG);
  }

  get _selection() {
    return resolveSelection(this._tabs, this._sectionId);
  }

  get _ctx() {
    return editorContext({
      section: this._selection.section,
      partId: this._partId,
      atSite: this._atSite,
      configs: this._configs,
      file: this._file,
    });
  }

  // Unsaved work in the current panel, or null before the configs are in.
  get _edit() {
    if (this._status !== 'ok') return null;
    return editState(this._ctx, { edits: this._edits, rows: this._rows });
  }

  get _needsSetup() {
    if (this._atSite && !['ok', 'missing'].includes(this._scopes.org)) return false;
    return needsSetup(this._ctx, { configs: this._configs, atSite: this._atSite });
  }

  get _setupUrl() {
    return this._ctx.panel.setup?.url(this.org, this.site);
  }

  get _panelReadOnly() {
    return inFile(this._ctx.store) ? !this._file?.canEdit : this._readOnly;
  }

  get _locked() {
    return this._status !== 'ok' || this._accessScope !== `${this.org}/${this.site ?? ''}`
      || this._panelReadOnly || this._busy;
  }

  get _setupLocked() {
    const file = this._file;
    return this._readOnly || this._busy || this._status !== 'ok'
      || this._accessScope !== `${this.org}/${this.site ?? ''}`
      || !file || !['ok', 'unregistered'].includes(file.status)
      || ((file.missing || file.status === 'unregistered') && !file.canEdit);
  }

  _resetScope() {
    this._clearEdits();
    this._query = '';
    this._confirm = null;
    this._importing = false;
    this._readOnly = true;
    this._accessScope = null;
    this._busy = false;
  }

  _clearEdits() {
    this._edits = {};
    this._rows = null;
    this._draft = null;
    this._picker = null;
    this._deleting = null;
  }

  // Runs `action` now, or after the user agrees to drop unsaved edits. `revert` puts the
  // control that triggered it back, since nx components update themselves on click.
  _guard(action, revert) {
    if (!this._edit?.dirty) {
      this._clearEdits();
      action();
      return;
    }
    this._confirm = { action, revert };
  }

  _resolveConfirm(proceed) {
    const { action, revert } = this._confirm;
    this._confirm = null;
    if (!proceed) {
      revert();
      return;
    }
    this._clearEdits();
    action();
  }

  _onOrgSubmit(e) {
    e.preventDefault();
    const value = new FormData(e.currentTarget).get('org')?.toString().trim();
    if (value) window.location.hash = `/${value}`;
  }

  _onScopeChange({ detail, target }) {
    this._guard(() => {
      window.location.hash = detail.value ? `/${this.org}/${detail.value}` : `/${this.org}`;
    }, () => { target.value = this.site ?? ''; });
  }

  _showSection(sectionId, target, current) {
    this._guard(() => {
      this._sectionId = sectionId;
      this._partId = null;
      this._query = '';
    }, () => { target.value = current; });
  }

  // A tab opens on the section last shown in it.
  _onPrimaryChange({ detail, target }) {
    const tab = this._tabs.find((t) => t.id === detail.value);
    const remembered = rememberedSection(this.org, this.site, tab.id);
    const id = tab.sections.some((s) => s.id === remembered) ? remembered : tab.sections[0].id;
    this._showSection(id, target, this._selection.tab.id);
  }

  _onSectionChange({ detail, target }) {
    this._showSection(detail.value, target, this._selection.section.id);
  }

  _onPartChange({ detail, target }) {
    const current = this._ctx.part.id;
    this._guard(
      () => {
        this._partId = detail.value;
        this._query = '';
      },
      () => { target.value = current; },
    );
  }

  _onEdit(key, value) {
    if (this._locked) return;
    this._edits = { ...this._edits, [key]: value };
  }

  _onRowAdd(row = {}) {
    if (this._locked) return;
    this._draft = { index: null, row: { ...row } };
  }

  _onRowEdit(index) {
    if (this._locked) return;
    const { rows } = this._edit.list;
    this._draft = { index, row: { ...rows[index] } };
  }

  // Browsing replaces the row dialog until a folder is chosen or browsing is cancelled. It starts
  // in the folder of the draft's path, and at site scope stays in that site.
  _openFolderPicker() {
    if (this._locked || !this._draft) return;
    const { folderPicker } = this._ctx.panel;
    const { rows } = this._edit.list;
    const { index, row } = this._draft;
    const site = this._atSite ? this.site : '';
    this._picker = {
      site,
      initialPath: folderPicker.folderOf(row[folderPicker.key])
        || (site ? `/${this.org}/${site}` : ''),
      excludedPaths: rows
        .filter((_, rowIndex) => rowIndex !== index)
        .map((other) => folderPicker.mappedFolder(other[folderPicker.key]))
        .filter(Boolean),
    };
  }

  _onFolderSelected({ detail }) {
    if (this._locked || !this._picker || !this._draft) return;
    const { folderPicker } = this._ctx.panel;
    this._picker = null;
    this._onDraftChange(folderPicker.key, folderPicker.pathFor(detail.path));
  }

  // Asks first, like deleting in the canvas outline; the row goes on Delete (and is saved on Save).
  async _onRowRemove(index, name) {
    if (this._locked) return;
    const key = panelKey(this._ctx);
    await import('../../shared/da-confirm-dialog/da-confirm-dialog.js');
    if (this._locked || key !== panelKey(this._ctx)) return;
    this._deleting = { index, name };
  }

  _onDeleteConfirm() {
    if (this._locked || !this._deleting) return;
    const { index } = this._deleting;
    this._deleting = null;
    this._rows = this._edit.list.rows.filter((_, i) => i !== index);
  }

  _onDraftChange(key, value) {
    if (this._locked) return;
    this._draft = { ...this._draft, row: { ...this._draft.row, [key]: value } };
  }

  // Applies the dialog to the pending rows, or keeps it open and shows errors. A search the
  // row no longer matches is cleared so the change stays visible.
  _onDraftApply() {
    if (this._locked || !this._draft) return;
    const { rows } = this._edit.list;
    const draft = { ...this._draft, row: cleanRow(this._draft.row) };
    if (Object.keys(rowErrors(this._ctx.panel, rows, draft)).length) {
      this._draft = { ...this._draft, submitted: true };
      return;
    }
    this._rows = draft.index === null
      ? [...rows, draft.row]
      : rows.map((row, i) => (i === draft.index ? draft.row : row));
    if (!matches(this._ctx.panel, draft.row, this._query)) this._query = '';
    this._draft = null;
  }

  async _onImportOpen() {
    if (this._locked || this._edit?.dirty) return;
    const key = this._fileFor;
    await import('../blocks-import/dialog.js');
    if (this._locked || key !== this._fileFor) return;
    this._importing = true;
  }

  // The import wrote docs and the list itself; read the list again.
  _onImportDone() {
    this._importing = false;
    this._fileFor = null;
    this.requestUpdate();
  }

  // Runs a write with editing locked. Resolves to the result when it succeeded for the route it
  // started on; a denied write switches to read-only, any other failure shows `failed(result)`.
  async _write(write, failed, { setup = false } = {}) {
    if (setup ? this._setupLocked : this._locked) return null;
    const { org, site } = this;
    const fileKey = this._fileFor;
    this._busy = true;
    let result;
    try {
      result = await write(org, site);
    } catch (e) {
      result = { ok: false, status: 0, error: e.message };
    }
    // The route changed meanwhile; that scope's state is already gone.
    if (this.org !== org || this.site !== site) return null;
    this._busy = false;
    if (result.ok) return result;
    if (isDenied(result)) {
      if (fileKey && !setup) {
        if (this._fileFor === fileKey) this._file = { ...this._file, canEdit: false };
      } else this._readOnly = true;
    } else toast(failed(result), 'error');
    return null;
  }

  async _onSetupLibrary() {
    if (this._setupLocked) return;
    const { store } = this._ctx;
    const existingPath = this._file?.status === 'ok' ? this._file.path : null;
    const setup = (org, site) => setupLibrary(org, site, { ...store, existingPath });
    const done = await this._write(setup, SHELL.setupLibraryFailed, { setup: true });
    if (done) this._load();
  }

  // The result belongs to the file and panel it was started from: if the user moved on while it
  // was saving, the file shown now and its edits are left alone.
  async _save() {
    if (this._locked) return;
    const ctx = this._ctx;
    const fileKey = this._fileFor;
    const startedOn = panelKey(ctx);
    const mutate = mutationFor(ctx, this._edit);
    const result = await this._write(
      (org, site) => save(ctx.store, { org, site, path: this._file?.path }, mutate),
      SHELL.saveFailed,
    );
    if (!result) return;
    if (!inFile(ctx.store)) {
      this._configs = { ...this._configs, [this._atSite ? SITE : ORG]: result.config };
    } else if (this._fileFor === fileKey) {
      this._file = { ...this._file, json: result.config, missing: false };
    }
    if (panelKey(this._ctx) === startedOn) this._clearEdits();
    toast(SHELL.saved, 'success');
  }

  // { note, block } for file-stored sections, else nothing to show.
  _fileStatus({ store }) {
    if (!inFile(store)) return { note: nothing, block: nothing };
    const opts = {
      org: this.org,
      site: this.site,
      locked: this._setupLocked || !!this._edit?.dirty,
      canConfigure: !this._readOnly,
      onSetup: () => this._onSetupLibrary(),
    };
    return store.type === 'library'
      ? renderLibraryStatus(store, this._file, opts)
      : renderFileStatus(this._file, opts);
  }

  _renderSettings({ panel }, edit) {
    if (this._needsSetup) {
      const onCheck = () => this._load();
      return renderSetup(panel.setup, { setupUrl: this._setupUrl, onCheck, locked: this._locked });
    }
    const inheritedUnavailable = this._atSite && this._ctx.store.inherit
      && !['ok', 'missing'].includes(this._scopes.org);
    const states = edit.states.map((state) => ({ ...state, inheritedUnavailable }));
    return renderSettings(states, {
      disabled: this._locked,
      onChange: (key, value) => this._onEdit(key, value),
      onReset: (key) => this._onEdit(key, ''),
    });
  }

  _renderImport(list) {
    if (!this._importing || this._locked) return nothing;
    return renderImportDialog({
      org: this.org,
      site: this.site,
      listPath: this._file.path,
      existing: list.rows.map((row) => row.name ?? ''),
      onClose: () => { this._importing = false; },
      onDone: () => this._onImportDone(),
    });
  }

  _renderDraft(panel, list) {
    if (!this._draft || this._locked || this._picker) return nothing;
    const errors = rowErrors(panel, list.rows, this._draft);
    const { folderPicker } = panel;
    return renderRowDialog(panel, this._draft, errors, {
      onChange: (key, value) => this._onDraftChange(key, value),
      onApply: () => this._onDraftApply(),
      onCancel: () => { this._draft = null; },
      fieldAction: folderPicker && ((column) => (column.key === folderPicker.key ? html`
        <button type="button" class="nx-form-btn-secondary config-browse-btn"
          @click=${() => this._openFolderPicker()}>Browse</button>` : null)),
    });
  }

  _renderFolderPicker() {
    if (!this._picker || !this._draft || this._locked) return nothing;
    return html`
      <da-config-folder-picker
        .org=${this.org}
        .site=${this._picker.site}
        .initialPath=${this._picker.initialPath}
        .excludedPaths=${this._picker.excludedPaths}
        @folder-selected=${(e) => this._onFolderSelected(e)}
        @folder-cancel=${() => { this._picker = null; }}>
      </da-config-folder-picker>`;
  }

  _renderRows({ panel }, { list }) {
    const onImport = () => this._onImportOpen();
    const handlers = {
      org: this.org,
      site: this.site,
      disabled: this._locked,
      actions: panel.importable && !this._locked
        ? renderImportButton(list.dirty, onImport) : nothing,
      onAdd: () => this._onRowAdd(),
      onEdit: (index) => this._onRowEdit(index),
      onRemove: (index, name) => this._onRowRemove(index, name),
      query: this._query,
      onSearch: (query) => { this._query = query; },
      onOverride: (row) => this._onRowAdd(row),
    };
    return html`
      ${renderRows(panel, list, handlers)}
      ${this._renderImport(list)}
      ${this._renderDraft(panel, list)}
      ${this._renderFolderPicker()}
      ${this._deleting && !this._locked ? renderDeleteConfirm(panel.noun, this._deleting.name, {
    onDelete: () => this._onDeleteConfirm(),
    onCancel: () => { this._deleting = null; },
  }) : nothing}`;
  }

  _renderIntro(ctx, notes) {
    if (this._needsSetup) return nothing;
    return renderIntro(ctx.panel, {
      notes,
      docs: ctx.section.docs,
      inheritance: this._atSite && !['ok', 'missing'].includes(this._scopes.org)
        && ctx.store.type === 'config' && ctx.store.inherit
        ? SHELL.orgUnavailable : inheritanceText(ctx, this._atSite),
      readOnly: this._panelReadOnly && (!inFile(ctx.store) || this._file?.status === 'ok'),
    });
  }

  _renderParts({ section, part }) {
    const { parts } = section.panel;
    if (!parts) return nothing;
    return renderParts(parts, part, (e) => this._onPartChange(e));
  }

  _renderEditor(ctx, edit) {
    if (!ctx.ready) return nothing;
    return ctx.panel.kind === 'rows' ? this._renderRows(ctx, edit) : this._renderSettings(ctx, edit);
  }

  _renderPanel() {
    const ctx = this._ctx;
    const edit = this._edit;
    const saveBar = {
      busy: this._busy,
      locked: this._locked,
      onDiscard: () => this._clearEdits(),
      onSave: () => this._save(),
    };
    const status = this._fileStatus(ctx);
    const { org, site } = this;
    const sheet = sheetUrl(ctx.store, { org, site, located: this._file });
    return html`
      <section class="config-panel" aria-label=${ctx.section.label}>
        ${renderPanelHeading(ctx.section.label, sheet)}
        ${this._renderIntro(ctx, status.note)}
        ${this._renderParts(ctx)}
        ${status.block}
        ${this._renderEditor(ctx, edit)}
        ${renderSaveBar(edit, saveBar)}
      </section>`;
  }

  _renderBody() {
    if (this._status !== 'ok') {
      const scope = this._atSite ? `${this.org}/${this.site}` : this.org;
      return renderLoadStatus({ status: this._status, httpStatus: this._httpStatus, scope });
    }
    const selection = this._selection;
    const tabHandlers = {
      onPrimaryChange: (e) => this._onPrimaryChange(e),
      onSectionChange: (e) => this._onSectionChange(e),
    };
    const onConfirm = (proceed) => this._resolveConfirm(proceed);
    return html`
      ${renderTabs(this._tabs, selection, tabHandlers)}
      ${this._renderPanel()}
      ${this._confirm ? renderConfirm(selection.section.label, onConfirm) : nothing}`;
  }

  render() {
    if (!this.org) {
      return html`
        <div class="config-shell">
          <h2 class="config-title">Config</h2>
          ${renderOrgForm((e) => this._onOrgSubmit(e))}
        </div>`;
    }
    const header = {
      siteNames: this._siteNames,
      siteErrors: this._siteErrors,
      site: this.site,
      onScopeChange: (e) => this._onScopeChange(e),
      onRetrySites: () => this._loadSiteOptions(),
    };
    return html`
      <div class="config-shell">
        ${renderHeader(header)}
        ${this._renderBody()}
      </div>`;
  }
}

if (!customElements.get('da-config')) {
  customElements.define('da-config', DaConfig);
}
