import { LitElement, html, nothing } from 'da-lit';
import { getNx, getNx2, getNx2Api } from '../../../scripts/utils.js';
import { itemHashPath, getAemUrl, getSitePath } from '../../shared/daFiles.js';
import { renderTypeIcon, resolveTypeDisplay } from '../../shared/icons.js';
import { EMPTY_DOC, fetchDaConfigs, getEditorConfigs } from '../../shared/utils.js';
import getEditPath, { compileEditorPathResolver, EDITOR, toEditorName } from '../../shared/da-file-item/edit-path.js';
import getSheet from '../../shared/sheet.js';
import { chatTurnCompleted } from '../../shared/chat-panel.js';
import '../../shared/da-name-dialog/da-name-dialog.js';
import { listFolderCached } from './folder-cache.js';

const { loadStyle, hashChange } = await import(`${getNx()}/utils/utils.js`);
const { CHAT_EVENT } = await import(`${getNx()}/utils/chat.js`);
const { crawl } = await import(`${getNx()}/public/utils/tree.js`);
await import(`${getNx()}/blocks/shared/picker/picker.js`);
await import(`${getNx()}/blocks/shared/search/search.js`);
const { treegridEnsureTabStop, treegridFocusIn, treegridKeydown } = await import(`${getNx2()}/blocks/shared/utils/treegrid-nav.js`);

const [buttons, style] = await Promise.all([
  getSheet(`${getNx2()}/styles/buttons.css`),
  loadStyle(import.meta.url),
]);

const CREATE_PAGE_ERROR = 'Could not create the page. Try a different name.';

const COPYABLE_EXTS = new Set(['html', 'json']);
const EMPTY_EDITOR_CONFS = [];

const CATEGORIES = [
  { value: 'all', label: 'All' },
  { value: 'page', label: 'Pages' },
  { value: 'sheet', label: 'Sheets' },
  { value: 'fragment', label: 'Fragments' },
];

// Fragments are just pages that live under a /fragments/ folder anywhere in the path.
function categoryForFile(item) {
  if (item.ext === 'json') return 'sheet';
  if (item.ext !== 'html') return null;
  const parts = (item.path || '').replace(/^\//, '').split('/');
  return parts.includes('fragments') ? 'fragment' : 'page';
}

function listItemToNode(item, cache) {
  const pathKey = (item.path || '').replace(/^\//, '');
  const fullpath = `/${pathKey}`;
  const isDir = !item.ext;
  return {
    name: item.name,
    type: isDir ? 'directory' : 'file',
    path: fullpath,
    pathKey,
    ext: item.ext,
    children: isDir && cache[fullpath]
      ? cache[fullpath].map((child) => listItemToNode(child, cache))
      : [],
  };
}

function buildTree(cache, rootFullpath) {
  const pathKey = rootFullpath.replace(/^\//, '');
  const items = cache[rootFullpath];
  return [{
    name: pathKey.split('/').pop(),
    type: 'directory',
    path: rootFullpath,
    pathKey,
    children: items ? items.map((item) => listItemToNode(item, cache)) : [],
  }];
}

const REFRESH_ICON_SRC = '/img/icons/s2-icon-refresh-20-n.svg';
const ADD_ICON_SRC = '/img/icons/s2-icon-fileadd-20-n.svg';
const COPY_ICON_SRC = '/img/icons/s2-icon-paste-20-n.svg';
const CHECKMARK_ICON_SRC = '/img/icons/s2-icon-checkmark-20-n.svg';
const REFRESH_ICON_HTML = `<svg aria-hidden="true" class="icon" viewBox="0 0 20 20"><use href="${REFRESH_ICON_SRC}#icon"></use></svg>`;
const REFRESH_SPINNER_HTML = '<span class="nx-loading-spinner" aria-hidden="true"></span>';

class EwFileExplorer extends LitElement {
  static properties = {
    _cache: { state: true },
    _loading: { state: true },
    _error: { state: true },
    _expanded: { state: true },
    _selectedPath: { state: true },
    _treeRoot: { state: true },
    _searchTerm: { state: true },
    _searchResults: { state: true },
    _searching: { state: true },
    _category: { state: true },
    _matchingFolders: { state: true },
    _categoryCrawling: { state: true },
    _createDialog: { state: true },
    // Set by a host that uses the explorer to pick a page: called with the page's
    // site-relative URL instead of opening it, and hides the file actions.
    onPick: { attribute: false },
    // Site-relative URL of the current link (e.g. `/docs/page`), selected in pick mode
    // when it exists; otherwise the open page stays selected.
    pickTarget: { type: String },
    _pickSelectedPath: { state: true },
  };

  _loadGen = 0;

  connectedCallback() {
    super.connectedCallback();
    this._category ??= 'all';
    this.shadowRoot.adoptedStyleSheets = [buttons, style];
    this._unsubHash = hashChange.subscribe((state) => this._onHashChange(state));
    // Remove this listener and its cleanup once da-agent-based chat is removed.
    this._onAgentChange = ({ detail }) => {
      if (detail?.scope !== 'file') return;
      const toRefresh = (detail.paths ?? []).filter((p) => this._cache?.[p]);
      this._refreshFolders(toRefresh);
    };
    document.addEventListener(CHAT_EVENT.AGENT_CHANGE, this._onAgentChange);
    this._unsubChatTurn = chatTurnCompleted.subscribe((detail) => {
      if (!detail?.org || detail.org !== this._org || detail.site !== this._site) return;
      this._refreshFolders(Object.keys(this._cache ?? {}));
      this._clearCrawlCache();
      this._onCategoryChange({ detail: { value: this._category } });
    });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._unsubHash?.();
    this._unsubChatTurn?.();
    document.removeEventListener(CHAT_EVENT.AGENT_CHANGE, this._onAgentChange);
    this._clearSearch();
    this._resetCategoryCrawl();
    this._clearCrawlCache();
  }

  updated() {
    treegridEnsureTabStop(this.shadowRoot);
    if (!this.onPick || !this._treeRoot) return;
    if (!this._pickTargetLoad) {
      this._pickTargetLoad = this._selectPickTarget().catch(() => {}).then(() => {
        this._pickReady = true;
        this.requestUpdate();
      });
    }
    // Focus the tree rather than the filter: focusing the filter warms the site crawl.
    if (this._pickReady && !this._pickFocused) {
      const row = this.shadowRoot.querySelector('[role="row"].selected')
        ?? this.shadowRoot.querySelector('[role="row"][tabindex="0"]');
      if (row) {
        this._pickFocused = true;
        row.focus({ preventScroll: true });
        row.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  // Expands the tree down to `pickTarget` if that page exists under the tree root,
  // listing only its ancestor folders.
  async _selectPickTarget() {
    const target = this.pickTarget?.replace(/[?#].*$/, '');
    if (!target?.startsWith('/') || target.startsWith('//')) return;
    let rel = target.slice(1).toLowerCase().replace(/\.html$/, '');
    if (!rel || rel.endsWith('/')) rel += 'index';
    const gen = this._loadGen;
    const orgSite = `${this._org}/${this._site}`;
    const parts = rel.split('/');
    const folders = parts.map((_, i) => `/${[orgSite, ...parts.slice(0, i)].join('/')}`)
      .filter((fp) => fp === this._treeRoot || fp.startsWith(`${this._treeRoot}/`));
    if (folders.at(-1) !== `/${[orgSite, ...parts.slice(0, -1)].join('/')}`) return;
    const listings = await Promise.all(folders.map((fp) => listFolderCached(fp)));
    if (gen !== this._loadGen || !listings.every(Array.isArray)) return;
    const pagePath = `/${orgSite}/${rel}.html`;
    if (!listings.at(-1).some((item) => item.path === pagePath)) return;
    const listed = Object.fromEntries(folders.map((fp, i) => [fp, listings[i]]));
    this._cache = { ...this._cache, ...listed };
    this._expanded = new Set([...(this._expanded ?? []), ...folders.map((fp) => fp.slice(1))]);
    this._pickSelectedPath = `${orgSite}/${rel}`;
  }

  get _highlightPath() {
    return (this.onPick && this._pickSelectedPath) || this._selectedPath;
  }

  // Pick mode only searches for pages; the tree itself stays unfiltered, since
  // filtering it by category would crawl the whole site.
  get _searchCategory() {
    return this.onPick ? 'page' : this._category ?? 'all';
  }

  async _refreshFolders(paths) {
    if (!paths.length) return;
    const gen = this._loadGen;
    const updates = await Promise.all(paths.map(async (path) => {
      const result = await listFolderCached(path, { fresh: true });
      return Array.isArray(result) ? [path, result] : null;
    }));
    if (gen !== this._loadGen) return;
    const patched = Object.fromEntries(updates.filter(Boolean));
    if (Object.keys(patched).length) this._cache = { ...this._cache, ...patched };
  }

  _onHashChange({ org, site, path }) {
    const rootChanged = org !== this._org || site !== this._site;
    if (rootChanged) this._loadGen += 1;
    this._org = org;
    this._site = site;

    if (!org || !site) {
      this._cache = {};
      this._expanded = new Set();
      this._selectedPath = undefined;
      this._error = null;
      this._treeRoot = null;
      this._clearSearch();
      this._category = 'all';
      this._resetCategoryCrawl();
      return;
    }

    this._selectedPath = path ? `${org}/${site}/${path}` : undefined;

    if (rootChanged) {
      this._cache = {};
      this._expanded = new Set();
      this._treeRoot = null;
      this._clearSearch();
      this._category = 'all';
      this._resetCategoryCrawl();
      this._clearCrawlCache();
      this._loadFromLeaves(org, site, path);
    } else if (path) {
      this._expandToPath(path);
    }
  }

  // Ensure every ancestor folder of `path` is expanded and loaded, so the
  // newly selected item is visible after a hash change within the same site.
  // If the new page's parent folder isn't accessible, switches the explorer
  // into the "Not permitted" state instead.
  async _expandToPath(path) {
    if (!this._treeRoot) {
      this._loadFromLeaves(this._org, this._site, path);
      return;
    }

    const gen = this._loadGen;
    const orgSite = `${this._org}/${this._site}`;
    const parts = path.split('/');
    const parentFp = parts.length > 1
      ? `/${orgSite}/${parts.slice(0, -1).join('/')}`
      : `/${orgSite}`;

    if (!this._cache?.[parentFp]) {
      const result = await listFolderCached(parentFp);
      if (gen !== this._loadGen) return;
      if (!Array.isArray(result)) {
        this._cache = {};
        this._expanded = new Set();
        this._treeRoot = null;
        this._error = 'Not permitted';
        return;
      }
      this._cache = { ...this._cache, [parentFp]: result };
    }

    const expanded = new Set(this._expanded ?? []);
    const toFetch = [];
    for (let i = 1; i < parts.length; i += 1) {
      const ancestorFp = `/${orgSite}/${parts.slice(0, i).join('/')}`;
      expanded.add(ancestorFp.replace(/^\//, ''));
      if (!this._cache?.[ancestorFp]) toFetch.push(ancestorFp);
    }
    this._expanded = expanded;

    if (!toFetch.length) return;
    const results = await Promise.all(toFetch.map(async (fp) => {
      const result = await listFolderCached(fp);
      return Array.isArray(result) ? [fp, result] : null;
    }));
    if (gen !== this._loadGen) return;
    const patched = Object.fromEntries(results.filter(Boolean));
    if (Object.keys(patched).length) this._cache = { ...this._cache, ...patched };
  }

  // Walks from the current page's parent folder up to the site root, fetching
  // each level sequentially. Stops as soon as a level fails (the user may have
  // permission on a subfolder but not its ancestors). If the very first fetch
  // fails, treats it as "not permitted" and shows no tree.
  async _loadFromLeaves(org, site, path) {
    const gen = this._loadGen;
    this._loading = true;
    this._error = null;
    const editorContext = this._loadEditorContext(org, site);
    const cache = {};
    const orgSite = `${org}/${site}`;
    const expanded = new Set();
    const rootFullpath = `/${orgSite}`;

    const pathsToFetch = [];
    if (path) {
      const parts = path.split('/');
      for (let i = parts.length - 1; i >= 1; i -= 1) {
        pathsToFetch.push(`/${orgSite}/${parts.slice(0, i).join('/')}`);
      }
    }
    pathsToFetch.push(rootFullpath);

    let treeRoot = null;

    try {
      for (let i = 0; i < pathsToFetch.length; i += 1) {
        const fp = pathsToFetch[i];
        // eslint-disable-next-line no-await-in-loop
        const result = await listFolderCached(fp);
        if (gen !== this._loadGen) return;
        if (Array.isArray(result)) {
          cache[fp] = result;
          treeRoot = fp;
          expanded.add(fp.replace(/^\//, ''));
        } else {
          if (i === 0) this._error = 'Not permitted';
          break;
        }
      }
      // File rows render only with the editor rules, so a click never routes without them.
      const context = await editorContext;
      if (gen !== this._loadGen) return;
      this._editorContext = context;
      this._cache = cache;
      this._expanded = expanded;
      this._treeRoot = treeRoot;
    } finally {
      if (gen === this._loadGen) this._loading = false;
    }
  }

  async _loadAndExpand(pathKey) {
    const gen = this._loadGen;
    this._loading = true;
    const result = await listFolderCached(`/${pathKey}`);
    if (gen !== this._loadGen) return;
    if (Array.isArray(result)) {
      this._cache = { ...this._cache, [`/${pathKey}`]: result };
      this._expanded = new Set([...(this._expanded ?? []), pathKey]);
    }
    this._loading = false;
  }

  async _refreshPath(fullpath) {
    const gen = this._loadGen;
    const result = await listFolderCached(fullpath, { fresh: true });
    if (gen !== this._loadGen || !Array.isArray(result)) return false;
    this._cache = { ...this._cache, [fullpath]: result };
    this._expanded = new Set([...(this._expanded ?? []), fullpath.replace(/^\//, '')]);
    return true;
  }

  async _onRefreshClick() {
    if (this._refreshing) return;
    this._refreshing = true;
    if (this._headerRefreshBtn) {
      this._headerRefreshBtn.disabled = true;
      this._headerRefreshBtn.innerHTML = REFRESH_SPINNER_HTML;
    }
    try {
      const expandedFullpaths = [...(this._expanded ?? [])].map((key) => `/${key}`);
      const targets = new Set([this._treeRoot, ...expandedFullpaths].filter(Boolean));
      await Promise.all([...targets].map((fp) => this._refreshPath(fp)));
    } finally {
      this._refreshing = false;
      if (this._headerRefreshBtn) {
        this._headerRefreshBtn.disabled = false;
        this._headerRefreshBtn.innerHTML = REFRESH_ICON_HTML;
      }
    }
  }

  _getHeaderRefreshButton() {
    if (this._headerRefreshBtn) return this._headerRefreshBtn;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nx-action-btn-icon nx-btn-sm';
    btn.setAttribute('aria-label', 'Refresh files');
    btn.innerHTML = REFRESH_ICON_HTML;
    btn.addEventListener('click', () => this._onRefreshClick());
    this._headerRefreshBtn = btn;
    return btn;
  }

  getHeaderActions() {
    return this._getHeaderRefreshButton();
  }

  _toggle(pathKey, path) {
    if (!this._cache?.[path]) {
      this._loadAndExpand(pathKey);
      return;
    }
    const next = new Set(this._expanded);
    if (next.has(pathKey)) next.delete(pathKey);
    else next.add(pathKey);
    this._expanded = next;
  }

  // eslint-disable-next-line class-methods-use-this
  async _loadEditorContext(org, site) {
    try {
      const configs = await Promise.all(fetchDaConfigs({ org, site }));
      const { editorConfs } = getEditorConfigs(configs);
      return { editorConfs };
    } catch {
      // Without configs, files open in their default editors.
      return {};
    }
  }

  // The rules compile once per loaded config and each item resolves once.
  _resolveEditorPath(item) {
    const editorConfs = this._editorContext?.editorConfs ?? EMPTY_EDITOR_CONFS;
    if (editorConfs !== this._compiledEditorConfs) {
      this._editorPathResolver = compileEditorPathResolver(editorConfs, '');
      this._compiledEditorConfs = editorConfs;
      this._editorPathCache = new WeakMap();
    }
    const cached = this._editorPathCache.get(item);
    if (cached && cached.path === item.path && cached.ext === item.ext) return cached;
    const rule = this._editorPathResolver(item.path);
    const resolved = {
      rule,
      display: resolveTypeDisplay(item.ext, toEditorName(rule.editor), rule),
      path: item.path,
      ext: item.ext,
    };
    this._editorPathCache.set(item, resolved);
    return resolved;
  }

  _onItemClick(item) {
    if (item.type === 'directory') {
      this._toggle(item.pathKey, item.path);
      return;
    }
    if (this.onPick) {
      if (item.ext === 'html') this.onPick(getSitePath(item));
      return;
    }
    if (item.ext === 'link') return;
    const { rule } = this._resolveEditorPath(item);
    const configured = rule.editor;
    if (item.ext === 'html' && toEditorName(configured) !== EDITOR.FORM) {
      window.location.hash = `#/${itemHashPath(item)}`;
      return;
    }
    const url = getEditPath({ path: item.path, ext: item.ext, editor: configured });
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  async _onCopyUrl(e, item) {
    e.stopPropagation();
    const btn = e.currentTarget;
    const url = getAemUrl(item);
    if (!url) return;
    await navigator.clipboard.writeText(url);
    clearTimeout(btn.copiedTimeoutId);
    btn.classList.add('copied');
    btn.copiedTimeoutId = setTimeout(() => btn.classList.remove('copied'), 1500);
  }

  // Crawls the site once per root, streaming files into `entry.files` as they're
  // found (via crawl()'s per-file callback) rather than waiting for the whole
  // site to finish. `entry.listeners` are notified on a short interval (not per
  // file) so search results can update live without hammering render() on huge
  // sites. Cached so repeated searches never re-crawl.
  _getCrawlEntry() {
    const root = this._treeRoot;
    this._crawlCache ??= {};
    if (!this._crawlCache[root]) {
      const entry = { files: [], done: false, listeners: new Set() };
      const notify = () => entry.listeners.forEach((fn) => fn());
      const { results, cancelCrawl } = crawl({
        path: root,
        throttle: 20,
        callback: (file) => { entry.files.push(file); },
      });
      entry.cancelCrawl = cancelCrawl;
      entry.flushTimer = setInterval(notify, 150);
      results.then(() => {
        entry.done = true;
        clearInterval(entry.flushTimer);
        notify();
      });
      this._crawlCache[root] = entry;
    }
    return this._crawlCache[root];
  }

  // Starts the crawl on first interaction with the search bar (focusing the input
  // or opening the category picker) instead of waiting for the first keystroke or
  // category pick, so results feel instant once the user actually filters.
  _warmCrawl() {
    if (!this._treeRoot) return;
    this._getCrawlEntry();
  }

  _clearCrawlCache() {
    Object.values(this._crawlCache ?? {}).forEach((entry) => {
      clearInterval(entry.flushTimer);
      entry.cancelCrawl?.();
    });
    this._crawlCache = {};
  }

  _runSearch(term) {
    this._searchUnsub?.();
    this._searchUnsub = null;
    if (!term) {
      this._searchResults = null;
      this._searching = false;
      return;
    }
    const entry = this._getCrawlEntry();
    const lower = term.toLowerCase();
    const category = this._searchCategory;
    const matchesFilter = (f) => f.name?.toLowerCase().includes(lower)
      && (category === 'all' || categoryForFile(f) === category);
    // On a large, still-crawling site entry.files can reach into the thousands —
    // re-filtering all of it on every ~150ms flush would make typing feel laggy.
    // Only scan what's arrived since the last flush and accumulate matches.
    const matches = [];
    let scanned = 0;
    const applyFilter = () => {
      matches.push(...entry.files.slice(scanned).filter(matchesFilter));
      scanned = entry.files.length;
      this._searchResults = matches.slice();
      this._searching = !entry.done;
    };
    applyFilter();
    entry.listeners.add(applyFilter);
    this._searchUnsub = () => entry.listeners.delete(applyFilter);
  }

  // Selecting a category kicks off (or reuses) the same site crawl search uses, so
  // folders that provably contain no matches can be hidden rather than just leaving
  // their files filtered once expanded. Results narrow in as the crawl streams in,
  // same as search.
  _onCategoryChange(e) {
    this._category = e.detail.value;
    this._resetCategoryCrawl();
    if (this._category !== 'all') {
      const entry = this._getCrawlEntry();
      // Same reasoning as _runSearch: only fold in files that arrived since the
      // last flush, rather than rebuilding the whole folder set from scratch.
      const folders = new Set();
      let scanned = 0;
      const recompute = () => {
        entry.files.slice(scanned).forEach((f) => this._addMatchingFolders(f, folders));
        scanned = entry.files.length;
        this._matchingFolders = new Set(folders);
        this._categoryCrawling = !entry.done;
      };
      recompute();
      entry.listeners.add(recompute);
      this._categoryUnsub = () => entry.listeners.delete(recompute);
    }
    if (this._searchTerm) this._runSearch(this._searchTerm);
  }

  _resetCategoryCrawl() {
    this._categoryUnsub?.();
    this._categoryUnsub = null;
    this._matchingFolders = null;
    this._categoryCrawling = false;
  }

  // Adds every ancestor folder pathKey of `file` into `folders`, if it matches the
  // active category — so _visibleChildren can hide folders proven to have no match.
  _addMatchingFolders(file, folders) {
    if (categoryForFile(file) !== this._category) return;
    const parts = (file.path || '').replace(/^\//, '').split('/');
    for (let i = 1; i < parts.length; i += 1) folders.add(parts.slice(0, i).join('/'));
  }

  _buildMatchingFolders(files) {
    const folders = new Set();
    files.forEach((f) => this._addMatchingFolders(f, folders));
    return folders;
  }

  // Files are narrowed directly by category. Folders are hidden only once the
  // active-category crawl proves they contain no matching descendant.
  _visibleChildren(children) {
    if (this._category === 'all' || !children) return children;
    return children.filter((c) => {
      if (c.type === 'directory') return this._matchingFolders?.has(c.pathKey) ?? false;
      return categoryForFile(c) === this._category;
    });
  }

  _onSearchInput(e) {
    const term = e.target.value.trim();
    if (!term) {
      this._clearSearch();
      return;
    }
    this._searchTerm = term;
    clearTimeout(this._searchDebounceId);
    // Mark searching immediately so the "no matches" state can't flash during
    // the debounce window, before _runSearch has even looked at this term.
    this._searching = true;
    this._searchDebounceId = setTimeout(() => this._runSearch(term), 200);
  }

  _onGridKeydown = (e) => {
    treegridKeydown(e, { root: this.shadowRoot });
  };

  _onGridFocusIn = (e) => {
    treegridFocusIn(e, { root: this.shadowRoot });
  };

  _clearSearch() {
    clearTimeout(this._searchDebounceId);
    this._searchUnsub?.();
    this._searchUnsub = null;
    this._searchTerm = '';
    this._searchResults = null;
    this._searching = false;
  }

  // Path hint is shown relative to the explorer's root (usually the site root, but
  // may be a deeper folder when the user only has permission on a subtree) — the
  // org/site prefix is always the same for every row here, so it's just noise.
  _relativeParentPath(item) {
    const fullParent = item.path.replace(/^\//, '').split('/').slice(0, -1).join('/');
    const rootPathKey = (this._treeRoot || '').replace(/^\//, '');
    if (fullParent === rootPathKey) return '';
    if (fullParent.startsWith(`${rootPathKey}/`)) return fullParent.slice(rootPathKey.length + 1);
    return fullParent;
  }

  // Copyable rows show the exact URL the copy button would copy. Other rows
  // (folders, images, etc.) have nothing to copy, so no title is needed.
  _rowTitle(item) {
    return COPYABLE_EXTS.has(item.ext) ? getAemUrl(item) : '';
  }

  _renderRow({
    item, depth, posinset, setsize, expanded, hint, description,
  }) {
    const isDir = item.type === 'directory';
    const selected = !isDir && item.ext === 'html' && this._highlightPath === itemHashPath(item);
    const unpickable = this.onPick && !isDir && item.ext !== 'html';

    return html`
      <div role="row" class="row${isDir ? '' : ' file'}${selected ? ' selected' : ''}${unpickable ? ' unpickable' : ''}"
        style="--depth: ${depth}"
        tabindex="-1"
        aria-label="${hint ? `${item.name}, ${hint}` : item.name}"
        title="${this._rowTitle(item) || nothing}"
        aria-level="${depth + 1}" aria-posinset="${posinset}" aria-setsize="${setsize}"
        aria-expanded="${isDir ? expanded : nothing}"
        aria-selected="${selected}"
        aria-description="${description || nothing}"
        aria-disabled="${unpickable || nothing}"
        @click="${() => this._onItemClick(item)}">
        <div class="row-cell" role="gridcell">
          ${renderTypeIcon(this._resolveEditorPath(item).display.icon, 'icon')}
          <span class="label">
            ${item.name}
            ${hint === undefined ? nothing : html`<span class="path-hint">${hint}</span>`}
          </span>
          ${COPYABLE_EXTS.has(item.ext) && !this.onPick ? html`
            <button type="button" class="nx-action-btn-icon nx-btn-sm action-btn copy-url" tabindex="-1"
              title="Copy URL" aria-label="Copy URL for ${item.name}"
              @click="${(e) => this._onCopyUrl(e, item)}">
              <svg class="icon-paste" viewBox="0 0 20 20" aria-hidden="true"><use href="${COPY_ICON_SRC}#icon"></use></svg>
              <svg class="icon-checkmark" viewBox="0 0 20 20" aria-hidden="true"><use href="${CHECKMARK_ICON_SRC}#icon"></use></svg>
            </button>` : nothing}
          ${isDir && !this.onPick ? html`
            <button type="button" class="nx-action-btn-icon nx-btn-sm action-btn new-page-btn" tabindex="-1"
              draggable="false" aria-label="New page in ${item.name}"
              @pointerdown=${(e) => e.stopPropagation()}
              @click=${(e) => this._openCreateDialog(e, item)}>
              <svg aria-hidden="true" viewBox="0 0 20 20"><use href="${ADD_ICON_SRC}#icon"></use></svg>
            </button>` : nothing}
        </div>
      </div>`;
  }

  _renderGrid(label, rows) {
    return html`
      <ul class="tree" role="treegrid" aria-label="${label}"
        @keydown="${this._onGridKeydown}"
        @focusin="${this._onGridFocusIn}">
        ${rows}
      </ul>`;
  }

  _categoryLabel(category = this._category) {
    return CATEGORIES.find((c) => c.value === category)?.label;
  }

  _renderSearchList() {
    const count = this._searchResults?.length ?? 0;
    const hasResults = count > 0;
    const category = this._searchCategory;
    const categoryLabel = this._categoryLabel(category);
    const scope = category !== 'all' && categoryLabel ? ` in ${categoryLabel}` : '';
    let statusText;
    if (this._searching) statusText = 'Searching…';
    else if (hasResults) statusText = `${count} result${count === 1 ? '' : 's'} found`;
    else statusText = `No matches${scope} for "${this._searchTerm}".`;

    return html`
      <p class="notice search-status" aria-live="polite">${statusText}</p>
      ${hasResults ? html`
        ${this._renderGrid('Search results', this._searchResults.map((item, i) => html`
          <li role="none">
            ${this._renderRow({ item, depth: 0, posinset: i + 1, setsize: count, hint: this._relativeParentPath(item) })}
          </li>`))}` : nothing}
    `;
  }

  _openCreateDialog(e, item) {
    e.stopPropagation();
    e.preventDefault();
    this._createDialog = { folder: item.path, saving: false, error: null };
  }

  _closeCreateDialog() {
    this._createDialog = null;
  }

  async _handleCreateSubmit(e) {
    const { name, openAfter } = e.detail;
    const { folder } = this._createDialog;
    this._createDialog = { ...this._createDialog, error: null, saving: true };
    try {
      const path = `${folder}/${name}.html`;
      const { source } = await getNx2Api();
      const resp = await source.save(path, { body: EMPTY_DOC });
      if (!resp?.ok) {
        this._createDialog = { ...this._createDialog, error: CREATE_PAGE_ERROR, saving: false };
        return;
      }
      this._closeCreateDialog();
      await this._refreshPath(folder);
      if (openAfter) {
        window.location.hash = `#/${itemHashPath({ path, ext: 'html' })}`;
      }
    } catch {
      this._createDialog = { ...this._createDialog, error: CREATE_PAGE_ERROR, saving: false };
    }
  }

  _emptyFolderLabel(item, visibleChildren) {
    if (!this._cache?.[item.path] || visibleChildren?.length) return null;
    if (!item.children.length) return 'Empty folder';
    return this._categoryCrawling ? null : 'No matching files';
  }

  _renderNode(item, depth, posinset, setsize) {
    const isDir = item.type === 'directory';
    const expanded = isDir && !!this._expanded?.has(item.pathKey);
    const visibleChildren = this._visibleChildren(item.children);
    const emptyLabel = expanded && this._emptyFolderLabel(item, visibleChildren);

    return html`
      <li role="none">
        ${this._renderRow({
    item, depth, posinset, setsize, expanded, description: emptyLabel,
  })}
        ${expanded && visibleChildren?.length ? html`
          <ul role="none">
            ${visibleChildren.map((c, i) => this._renderNode(c, depth + 1, i + 1, visibleChildren.length))}
          </ul>` : nothing}
        ${emptyLabel ? html`
          <div class="empty-note" style="--depth: ${depth + 1}" aria-hidden="true">${emptyLabel}</div>` : nothing}
      </li>`;
  }

  render() {
    if (!this._org || !this._site) {
      return html`<div class="ew-file-explorer">
        <p class="placeholder">Select a site to browse files.</p>
      </div>`;
    }

    if (!this._treeRoot) {
      return html`<div class="ew-file-explorer">
        ${this._error
          ? html`<p class="notice centered" role="alert">${this._error}</p>`
          : html`<p class="notice centered">Loading…</p>`}
      </div>`;
    }

    const tree = buildTree(this._cache ?? {}, this._treeRoot);

    return html`<div class="ew-file-explorer">
      <div class="search-bar" @focusin="${() => this._warmCrawl()}">
        <nx-search variant="quiet" size="s" placeholder="Filter files" label="Filter files"
          .value="${this._searchTerm ?? ''}"
          @input="${(e) => this._onSearchInput(e)}"></nx-search>
        <nx-picker
          .items="${CATEGORIES}"
          .value="${this.onPick ? 'page' : this._category ?? 'all'}"
          ?inert=${!!this.onPick}
          placement="below-end"
          @change="${(e) => this._onCategoryChange(e)}">
        </nx-picker>
      </div>
      ${this._searchTerm ? this._renderSearchList() : html`
        ${this._categoryCrawling ? html`
          <p class="notice search-status" aria-live="polite">Scanning for ${(this._categoryLabel() ?? '').toLowerCase()}…</p>` : nothing}
        ${this._renderGrid('Files', tree.map((item, i) => this._renderNode(item, 0, i + 1, tree.length)))}`}
      <da-name-dialog
        dialog-title="New page in ${this._createDialog?.folder?.split('/').pop() ?? ''}"
        name-placeholder="page name"
        ?open=${!!this._createDialog}
        ?saving=${this._createDialog?.saving}
        show-create-and-open
        error=${this._createDialog?.error ?? ''}
        @da-name-submit=${this._handleCreateSubmit}
        @close=${this._closeCreateDialog}>
      </da-name-dialog>
    </div>`;
  }
}

customElements.define('ew-file-explorer', EwFileExplorer);
