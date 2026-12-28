import { LitElement, html, nothing } from 'da-lit';
import { getEditorConfigs, fetchDaConfigs } from '../../shared/utils.js';
import { getNx, getNx2, sanitizePathParts, getNxEWFlags, getPathPause } from '../../../scripts/utils.js';
import { getChatPanelContent, chatAvailability, chatTurnCompleted } from '../../shared/chat-panel.js';
import { getBrowseSettings, updateBrowseSettings } from '../shared/settings.js';
import { getConfiguredEditor } from '../../shared/da-file-item/edit-path.js';
import { EMPTY_LIST_CSS, renderEmptyList } from '../../shared/empty-list.js';

// Components
import './da-new/da-new.js';
import './da-list/da-list.js';
import './da-browse-header/da-browse-header.js';
import { toggleToolsPanel, closeToolsPanel, registerToolsPanel, watchToolsPanel } from './search/panel.js';
import { describeUnread } from './shared/search.js';

const { loadStyle } = await import(`${getNx()}/utils/utils.js`);
const { CHAT_EVENT } = await import(`${getNx()}/utils/chat.js`);
const { PANEL_EVENT, wasPanelOpen, registerPanelSection } = await import(`${getNx()}/utils/panel.js`);

const SORT_PROPS = ['name', 'lastModified'];
const SORT_DIRECTIONS = ['ascending', 'descending'];

const [style, buttons, emptyList] = await Promise.all([
  loadStyle(import.meta.url),
  loadStyle(`${getNx2()}/styles/buttons.css`),
  loadStyle(EMPTY_LIST_CSS),
]);

function openChatPanel() {
  document.dispatchEvent(new CustomEvent(PANEL_EVENT.OPEN, { detail: { section: 'chat' } }));
}

function closeChatPanel() {
  document.dispatchEvent(new CustomEvent(PANEL_EVENT.CLOSE, { detail: { section: 'chat' } }));
}

export default class DaBrowse extends LitElement {
  static properties = {
    details: { attribute: false },
    _ewEnabled: { state: true },
    _chatEnabled: { state: true },
    _typesFilterState: { state: true },
    _sortState: { state: true },
    _sortPreference: { state: true },
    _groupByType: { state: false },
    _view: { state: true },
    _rowSize: { state: true },
    _cardSize: { state: true },
    _permissions: { state: true },
    _search: { state: true },
    _toolsOpen: { state: true },
  };

  _browseSelKeys = new Set();

  _browseSelection = [];

  _clearBrowseSelection() {
    for (const key of this._browseSelKeys) {
      document.dispatchEvent(new CustomEvent(CHAT_EVENT.ADD_TO_CHAT, { detail: { key } }));
    }
    this._browseSelKeys = new Set();
    this._browseSelection = [];
  }

  _sendBrowseContext(item) {
    document.dispatchEvent(new CustomEvent(CHAT_EVENT.ADD_TO_CHAT, {
      detail: {
        key: item.path,
        id: item.path,
        type: item.ext ? 'file' : 'folder',
        label: item.name,
        blockName: item.name,
        innerText: `Selected repository path: ${item.path.replace(/^\//, '')}`,
      },
    }));
  }

  _handleBrowseSelection = ({ detail: { items } }) => {
    this._browseSelection = [...items];
    const prevKeys = this._browseSelKeys;
    const nextKeys = new Set(items.map((i) => i.path));

    for (const key of prevKeys) {
      if (!nextKeys.has(key)) {
        document.dispatchEvent(new CustomEvent(CHAT_EVENT.ADD_TO_CHAT, { detail: { key } }));
      }
    }

    for (const item of items) {
      if (!prevKeys.has(item.path)) {
        this._sendBrowseContext(item);
      }
    }

    this._browseSelKeys = nextKeys;
  };

  constructor() {
    super();
    this._typesFilterState = { open: false, hiddenCount: 0 };
    this._sortState = { property: null, direction: 'none', loading: false };
    this._search = { matchCase: true };
    const { groupByType, view, sort, rowSize, cardSize } = getBrowseSettings();
    this._rowSize = ['s', 'l'].includes(rowSize) ? rowSize : 'm';
    this._cardSize = ['s', 'l'].includes(cardSize) ? cardSize : 'm';
    this._sortPreference = SORT_PROPS.includes(sort?.property)
      && SORT_DIRECTIONS.includes(sort?.direction) ? sort : undefined;
    this._groupByType = groupByType === true;
    this._view = view === 'card' ? 'card' : 'list';
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [emptyList, style, buttons];
    this._handleShortcuts = this.handleShortcuts.bind(this);
    document.addEventListener('keydown', this._handleShortcuts);
    this.mountSearch();
    this.observeHeader();
    this._unsubChat = chatAvailability.subscribe((enabled) => this.syncChatAvailability(enabled));
    this._unsubChatTurn = chatTurnCompleted.subscribe((detail) => {
      if (!detail?.org || detail.org !== this.details?.org
        || detail.site !== this.details?.site) return;
      this.browseCmp?.requestUpdate('fullpath');
    });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    document.removeEventListener('keydown', this._handleShortcuts);
    this.destroySearch();
    this._headerResizeObserver?.disconnect();
    this._headerResizeObserver = undefined;
    this.cancelChatPreload();
    this._unsubChat?.();
    this._unsubChatTurn?.();
  }

  syncChatAvailability(enabled) {
    this.cancelChatPreload();
    this._chatEnabled = enabled;
    if (enabled === undefined) return;
    if (!enabled) {
      closeChatPanel();
      return;
    }
    const loadContent = getChatPanelContent();
    let content;
    const getContent = () => {
      content ??= loadContent().catch((error) => {
        content = undefined;
        throw error;
      });
      return content;
    };
    registerPanelSection('chat', {
      position: 'before',
      width: '400px',
      getContent,
      onShow: (aside, id, options) => this.syncChatContext(aside, options),
    });
    if (wasPanelOpen('chat')) openChatPanel();
    this._preloadChatContent = getContent;
  }

  cancelChatPreload() {
    this._preloadChatContent = undefined;
    if (this._chatPreloadIdle !== undefined) {
      window.cancelIdleCallback(this._chatPreloadIdle);
      this._chatPreloadIdle = undefined;
    }
  }

  preloadChat(getContent) {
    if (!window.requestIdleCallback) return;
    this._chatPreloadIdle = window.requestIdleCallback(() => {
      this._chatPreloadIdle = undefined;
      if (!this.isConnected) return;
      getContent().catch((error) => {
        // eslint-disable-next-line no-console
        console.warn('Could not preload browse chat.', error);
      });
    });
  }

  async syncChatContext(aside, options) {
    const chat = aside.querySelector('nx-chat, nx-chat-ao');
    await chat?.updateComplete;
    // nx-chat-ao keeps its pills inside its nx-ao-input.
    const input = chat?.shadowRoot.querySelector('nx-ao-input');
    await input?.updateComplete;
    const pills = (input ?? chat)?.shadowRoot.querySelector('nx-pills');
    await pills?.updateComplete;
    if (!chat?.isConnected || !pills || !this.isConnected) return;
    for (const item of this._browseSelection) this._sendBrowseContext(item);
    if (options?.focus) (input ?? chat).shadowRoot.querySelector('.chat-input')?.focus();
    if (options?.onReady) await options.onReady();
    if (!options?.text) return;
    const detail = { text: options.text, autoSend: options.autoSend };
    document.dispatchEvent(new CustomEvent(CHAT_EVENT.SET_PROMPT, { detail }));
  }

  get canWrite() {
    return !!this._permissions?.includes('write');
  }

  updated() {
    this.observeHeader();
    this.syncSearch();
    if (this._preloadChatContent) {
      const getContent = this._preloadChatContent;
      this._preloadChatContent = undefined;
      this.preloadChat(getContent);
    }
  }

  observeHeader() {
    if (!this.isConnected || this._headerResizeObserver) return;
    const header = this.shadowRoot.querySelector('da-browse-header');
    if (!header) return;
    this._headerResizeObserver = new ResizeObserver(([entry]) => {
      this.style.setProperty('--da-browse-header-height', `${entry.borderBoxSize[0].blockSize}px`);
    });
    this._headerResizeObserver.observe(header, { box: 'border-box' });
  }

  canHandleClipboardShortcut(e) {
    if (e.defaultPrevented || this._pausedFor) return false;
    const path = e.composedPath();
    const pageFocused = [document.body, document.documentElement].includes(path[0]);
    if (!path.includes(this) && !pageFocused) return false;

    const editingSelector = 'input:not([type="checkbox"]):not([type="radio"]), '
      + 'textarea, select, dialog, [role="dialog"]';
    return !path.some((node) => {
      if (!(node instanceof Element)) return false;
      return node.matches(editingSelector) || node.isContentEditable
        || !!node.getRootNode().getSelection?.()?.toString();
    });
  }

  handleShortcuts(e) {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey
      && ['c', 'x', 'v'].includes(e.key?.toLowerCase())) {
      if (this.canHandleClipboardShortcut(e)
        && this.activeListCmp?.actionBar?.handleShortcut(e.key)) e.preventDefault();
      return;
    }
    // Check for Command / Control + Option + T
    if ((e.metaKey || e.ctrlKey) && e.altKey && e.code === 'KeyT') {
      e.preventDefault();
      const { fullpath } = this.details;
      const [...split] = sanitizePathParts(fullpath);
      if (split.length < 2) return;

      if (split[2] === '.trash') {
        split.splice(2, 1);
      } else {
        split.splice(2, 0, '.trash');
      }

      window.location.hash = `/${split.join('/')}`;
    }
  }

  handlePermissions(e) {
    this._permissions = e.detail;
  }

  async update(props) {
    if (props.has('details') && this.details) {
      const { details } = this;
      const prevDetails = props.get('details');
      const orgChanged = prevDetails?.org !== details.org;
      const siteChanged = orgChanged || prevDetails?.site !== details.site;
      if (prevDetails?.fullpath !== details.fullpath) {
        this._permissions = undefined;
        this._clearBrowseSelection();
        this.clearSearch();
        this.updateNavField();
      }

      let run;
      // EW flag lives at site level — re-check whenever org or site changes,
      // and do this before getEditor so the default editor reflects EW state
      if (siteChanged) {
        const { org, site } = details;
        this._siteRun?.abort();
        run = new AbortController();
        this._siteRun = run;
        this.watchPause(details, run.signal);
        const { isEWEnabled } = await getNxEWFlags();
        const ewEnabled = await isEWEnabled({ org, site });
        if (run.signal.aborted) return;
        this._ewEnabled = ewEnabled;
      }

      // Re-fetch editor configs when the org or site changes: site rules live in the site config.
      const editor = await this.getEditor(siteChanged, details, run?.signal);
      if (run?.signal.aborted) return;
      this.editor = editor;

      if (run) {
        run.abort();
        this._siteRun = undefined;
        if (this.holdsDetails(details)) {
          await this.update(new Map([['details', details]]));
          return;
        }
      }
      // While another site loads, the open one stays as it is.
      if (!this._siteRun) {
        // Back on the open folder: the list doesn't load again, so it won't report them.
        if (this._openDetails?.fullpath === this.details.fullpath) {
          this._permissions = this.browseCmp.permissions;
        }
        this._openDetails = this.details;
        this._pausedFor = undefined;
      }
    }

    super.update(props);
  }

  // True when details changed since, in an update Lit holds until the current one renders.
  holdsDetails(details) {
    return this.isUpdatePending && this.details !== details;
  }

  // Shows the seconds left while the site's configs wait out a 429.
  async watchPause(details, signal) {
    const pause = await getPathPause(details.fullpath);
    if (!pause || signal.aborted) return;
    let timer;
    const tick = () => {
      clearTimeout(timer);
      const pausedFor = pause.pausedFor();
      if (!pausedFor) return;
      this._pausedFor = pausedFor;
      const held = this.holdsDetails(details);
      // Not requestUpdate: Lit holds updates until the one waiting for the configs renders.
      super.update(new Map());
      if (held) this.requestUpdate('details', details);
      timer = setTimeout(tick, Math.min(1000, pausedFor));
    };
    const stop = pause.onPause(tick);
    signal.addEventListener('abort', () => {
      stop();
      clearTimeout(timer);
    }, { once: true });
    tick();
  }

  async getEditor(reFetch, { org, site } = this.details, signal = undefined) {
    const DEF_EDIT = this._ewEnabled ? '/canvas#' : '/edit#';

    if (reFetch) {
      const configs = await Promise.all(fetchDaConfigs({ org, site }));
      if (signal?.aborted) return undefined;
      const { editorConfs, hidePublishConfs, enforcePreflight } = getEditorConfigs(configs);
      this.editorConfs = editorConfs;
      this.hidePublishConfs = hidePublishConfs;
      this.enforcePreflight = enforcePreflight;
    }

    return getConfiguredEditor(this.details.fullpath, this.editorConfs, DEF_EDIT);
  }

  handleNewItem(e) {
    this.shadowRoot.querySelector('.da-list-type-browse').newItem = e.detail.item;
  }

  get newCmp() {
    return this.shadowRoot.querySelector('da-new');
  }

  get browseCmp() {
    return this.shadowRoot.querySelector('.da-list-type-browse');
  }

  get activeListCmp() {
    return this.shadowRoot.querySelector(this._searchEngine ? '.da-list-type-search' : '.da-list-type-browse');
  }

  handleTypesFilterChange({ currentTarget, detail }) {
    if (currentTarget === this.activeListCmp) this._typesFilterState = detail;
  }

  handleSortChange({ currentTarget, detail }) {
    if (currentTarget !== this.activeListCmp) return;
    this._sortState = detail;
    const { property, direction, loading } = detail;
    if (!property || loading) return;
    const saved = this._sortPreference;
    if (saved?.property === property && saved?.direction === direction) return;
    this._sortPreference = { property, direction };
    updateBrowseSettings({ sort: this._sortPreference });
  }

  mountSearch() {
    this._unwatchTools = watchToolsPanel({
      getPanel: () => this._toolsPanel,
      onChange: (open) => {
        this._toolsOpen = open;
        if (!open) this._navField?.actionButton?.focus();
      },
    });
    registerToolsPanel({
      getPanel: () => this.getToolsPanel(),
      isConnected: () => this.isConnected,
      shouldShow: () => this._toolsOpen,
    });
    this._searchReady = this.mountNavField();
  }

  destroySearch() {
    this._unwatchTools?.();
    if (this._toolsPanel) {
      closeToolsPanel();
      this._toolsPanel.closest('aside.panel')?.remove();
      this._toolsPanel.remove();
    }
    this.clearSearch();
    this._navField?.remove();
  }

  async mountNavField() {
    const nav = document.querySelector('nx-nav');
    if (!nav) return;
    await import('./da-browse-search/da-browse-search.js');
    if (!this.isConnected) return;
    if (!this._navField) {
      const field = document.createElement('da-browse-search');
      field.getDirectory = async () => {
        await this.updateComplete;
        if (!this.browseCmp) throw new Error('Directory listing is not ready');
        return this.browseCmp.getDirectorySnapshot();
      };
      field.addEventListener('search-submit', (e) => this.submitSearch(e));
      field.addEventListener('input', () => this.setSearchDraft(field.value));
      field.addEventListener('toolstoggle', () => toggleToolsPanel(this._toolsOpen));
      this._navField = field;
    }
    nav.append(this._navField);
    this.updateNavField();
    this.syncSearch();
    this.getToolsPanel().catch(() => { });
  }

  updateNavField() {
    if (!this._navField) return;
    const { fullpath } = this.details ?? {};
    const directory = fullpath?.split('/').filter(Boolean).at(-1);
    const label = directory ? `Search ${directory}` : 'Search files';
    this._navField.label = label;
    this._navField.placeholder = label;
    this._navField.fullpath = fullpath;
    this._navField.editorConfs = this.editorConfs;
    this._navField.defaultEditor = this._ewEnabled ? '/canvas#' : '/edit#';
    this._navField.setAttribute('aria-label', label);
  }

  setSearchDraft(value) {
    if (this._search.replacement?.loading) return;
    if (!value) {
      this.clearSearch();
      return;
    }
    this._search = { ...this._search, draft: value, replacement: undefined };
    this.syncSearch();
  }

  clearSearch() {
    const wasSearching = !!this._searchEngine;
    this._searchRequest = undefined;
    this._searchEngine?.cancelSearch();
    this._searchEngine = undefined;
    this._search = { matchCase: this._search.matchCase, loading: false };
    if (this._navField) {
      this._navField.resetCatalog();
      this._navField.value = '';
    }
    this.syncSearch();
    if (wasSearching) {
      this.browseCmp?.notifySortState?.();
      this.browseCmp?.notifyTypesFilter?.();
    }
  }

  async submitSearch(event, { preserveDraft = false } = {}) {
    event.preventDefault();
    if (this._search.replacement?.loading) return;
    this._navField?.closeSuggestions();
    const term = event.detail.value.trim();
    const fullpath = this.details?.fullpath;
    if (!term || !fullpath) return;
    const request = {};
    this._searchRequest = request;
    this._searchEngine?.cancelSearch();
    this._search = {
      matchCase: this._search.matchCase,
      draft: preserveDraft ? this._search.draft ?? event.detail.value : event.detail.value,
      term,
      items: [],
      loading: true,
    };
    try {
      const { default: SearchEngine } = await import('./search/search.js');
      if (this._searchRequest !== request || !this.isConnected) return;
      const engine = new SearchEngine();
      engine.fullpath = fullpath;
      engine.browseItems = this.browseCmp?.items?.map((item) => ({ ...item }));
      engine.caseSensitive = this._search.matchCase;
      engine.addEventListener('updated', ({ detail }) => {
        if (this._searchEngine === engine && this._searchRequest === request) {
          const { items, pausedFor, unread } = detail;
          this._search = { ...this._search, items, pausedFor, unread };
        }
      });
      this._searchEngine = engine;
      await this.updateComplete;
      if (this._searchRequest !== request || !this.isConnected) return;
      await engine.search(fullpath, term);
    } catch (error) {
      if (this._searchRequest === request) {
        this._search = { ...this._search, error: `Search failed: ${error.message}` };
      }
    } finally {
      if (this._searchRequest === request) {
        this._search = { ...this._search, loading: false };
      }
    }
  }

  async getToolsPanel() {
    this._toolsPanelReady ??= import('./da-browse-tools/da-browse-tools.js').then(() => {
      const panel = document.createElement('da-browse-tools');
      panel.addEventListener('findchange', ({ detail }) => this.setSearchDraft(detail.value));
      panel.addEventListener('search-submit', (e) => this.submitSearch(e));
      panel.addEventListener('matchcasechange', (e) => this.changeMatchCase(e));
      panel.addEventListener('replacerequest', (e) => this.replaceMatches(e));
      this._toolsPanel = panel;
      this.syncSearch();
      return panel;
    }).catch((error) => {
      this._toolsPanelReady = undefined;
      this._toolsOpen = false;
      this._search = { ...this._search, error: `Search options failed: ${error.message}` };
      throw error;
    });
    return this._toolsPanelReady;
  }

  syncSearch() {
    const search = this._search;
    const field = this._navField;
    if (field) {
      field.disabled = !!search.replacement?.loading;
      field.matchCase = search.matchCase;
      field.editor = this.editor;
      field.editorConfs = this.editorConfs;
      field.defaultEditor = this._ewEnabled ? '/canvas#' : '/edit#';
      field.toolsOpen = this._toolsOpen;
      const value = search.draft ?? search.term ?? '';
      if (field.value !== value) field.value = value;
    }
    if (!this._toolsPanel) return;
    this._toolsPanel.searchState = {
      ...search,
      request: this._searchRequest,
      scope: this.details?.fullpath,
      count: search.items?.length ?? 0,
      canWrite: this.canWrite,
    };
  }

  async changeMatchCase({ detail: { matchCase } }) {
    if (this._search.replacement?.loading || this._search.matchCase === matchCase) return;
    this._search = { ...this._search, matchCase };
    if (this._search.term) {
      await this.submitSearch(
        new CustomEvent('search-submit', { detail: { value: this._search.term } }),
        { preserveDraft: true },
      );
    }
  }

  async replaceMatches({ detail: { replacement } }) {
    const engine = this._searchEngine;
    const {
      loading,
      error: searchError,
      replacement: previous,
      term,
      draft,
    } = this._search;
    if (!engine || !term || (draft ?? term).trim() !== term
      || loading || previous?.loading
      || searchError || !this.canWrite) return;
    this._search = { ...this._search, replacement: { loading: true } };
    try {
      const result = await engine.replaceMatches({ replacement });
      if (this._searchEngine !== engine || !this.isConnected) return;
      if (result.cancelled) {
        this._search = { ...this._search, replacement: { error: 'Replacement cancelled.' } };
      } else {
        // Results are stale once replaced; reset the search but keep the outcome visible.
        this.clearSearch();
        this._search = { ...this._search, replacement: result };
        this.syncSearch();
      }
    } catch (error) {
      if (this._searchEngine === engine && this.isConnected) {
        this._search = {
          ...this._search,
          replacement: { error: `Replacement failed: ${error.message}` },
        };
      }
    }
  }

  askCoworker() {
    const detail = { section: 'chat', options: { focus: true } };
    document.dispatchEvent(new CustomEvent(PANEL_EVENT.OPEN, { detail }));
  }

  async resumeSearch() {
    const engine = this._searchEngine;
    const request = this._searchRequest;
    const isCurrent = () => this._searchEngine === engine && this._searchRequest === request;
    this._search = { ...this._search, loading: true };
    try {
      await engine.resume();
    } catch (error) {
      if (isCurrent()) this._search = { ...this._search, error: `Search failed: ${error.message}` };
    } finally {
      if (isCurrent()) this._search = { ...this._search, loading: false };
    }
  }

  renderSearchNotice() {
    const { pausedFor, unread, loading, replacement } = this._search;
    if (pausedFor > 0 && (loading || replacement?.loading)) {
      const task = replacement?.loading ? 'replacing' : 'search';
      return html`<p class="da-search-notice" role="status">
        Site busy, ${task} continues in ${Math.ceil(pausedFor / 1000)} s.
      </p>`;
    }
    if (!unread || loading) return nothing;
    const reason = unread.busy ? ' because the site was busy' : '';
    return html`<div class="da-search-notice" role="status">
      <p>Results are incomplete: couldn't read ${describeUnread(unread)}${reason}.</p>
      <button type="button" class="nx-btn-outline" @click=${this.resumeSearch}>Try again</button>
    </div>`;
  }

  renderSearchResults() {
    return html`
      <div role="grid" aria-label="Search results">
        <da-list class="da-list-type-search"
          .canAskCoworker=${this._chatEnabled}
          @askcoworker=${this.askCoworker}
          @selectionchanged=${this._chatEnabled ? this._handleBrowseSelection : nothing}
          editor=${this.editor}
          .editorConfs=${this.editorConfs}
          .defaultEditor=${this._ewEnabled ? '/canvas#' : '/edit#'}
          .listItems=${this._search.items}
          .hidePublishConfs=${this.hidePublishConfs}
          .enforcePreflight=${this.enforcePreflight ?? false}
          .preflightEnabled=${!!this._ewEnabled}
          .groupByType=${this._groupByType}
          .view=${this._view}
          size=${this._view === 'card' ? this._cardSize : this._rowSize}
          @typesfilterchange=${this.handleTypesFilterChange}
          @sortchange=${this.handleSortChange}
          .sortPreference=${this._sortPreference}
          select sort></da-list>
      </div>`;
  }

  renderList() {
    return html`
      <da-list
        class="da-list-type-browse"
        .canAskCoworker=${this._chatEnabled}
        @askcoworker=${this.askCoworker}
        fullpath="${this._openDetails.fullpath}"
        editor="${this.editor}"
        .editorConfs=${this.editorConfs}
        .defaultEditor=${this._ewEnabled ? '/canvas#' : '/edit#'}
        .hidePublishConfs=${this.hidePublishConfs}
        .enforcePreflight=${this.enforcePreflight ?? false}
        .preflightEnabled=${!!this._ewEnabled}
        @onpermissions=${this.handlePermissions}
        @typesfilterchange=${this.handleTypesFilterChange}
        @sortchange=${this.handleSortChange}
        @selectionchanged=${this._chatEnabled ? this._handleBrowseSelection : nothing}
        select
        sort
        drag
        .groupByType=${this._groupByType}
        .sortPreference=${this._sortPreference}
        .view=${this._view}
        size=${this._view === 'card' ? this._cardSize : this._rowSize}></da-list>`;
  }

  setView(view) {
    this._view = view === 'card' ? 'card' : 'list';
    updateBrowseSettings({ view: this._view });
  }

  setAppearanceSize(view, size) {
    if (!['list', 'card'].includes(view) || !['s', 'm', 'l'].includes(size)) return;
    if (view === 'card') this._cardSize = size;
    else this._rowSize = size;
    updateBrowseSettings({ rowSize: this._rowSize, cardSize: this._cardSize });
  }

  setGroupByType(group) {
    this._groupByType = group;
    updateBrowseSettings({ groupByType: group });
  }

  render() {
    const busy = this._pausedFor
      ? renderEmptyList(`Site busy, trying again in ${Math.ceil(this._pausedFor / 1000)} s`)
      : nothing;
    if (!this._openDetails) return busy;
    const search = this._search;
    return html`
      <da-browse-header exportparts="chat-btn"
        ?hidden=${!!this._pausedFor}
        .details=${this._openDetails}
        .chatEnabled=${this._chatEnabled}
        .groupByType=${this._groupByType}
        .view=${this._view}
        .rowSize=${this._rowSize}
        .cardSize=${this._cardSize}
        .typesFilterState=${this._typesFilterState}
        .sortState=${this._sortState}
        .searchState=${this._searchEngine || search.loading || search.error ? {
        loading: search.loading,
        count: search.items?.length ?? 0,
        error: search.error,
      } : undefined}
        @typesfilterrequest=${({ detail }) => this.activeListCmp.toggleTypesPopover(detail.anchor)}
        @sortrequest=${({ detail }) => this.activeListCmp.setSort(detail.property, detail.direction)}
        @viewchange=${({ detail }) => this.setView(detail.view)}
        @appearancesizechange=${({ detail }) => this.setAppearanceSize(detail.view, detail.size)}
        @groupbytypechange=${({ detail }) => this.setGroupByType(detail.group)}>
        <da-new slot="actions" variant="accent" .permissions=${this._permissions}
          @newitem=${this.handleNewItem}
          fullpath="${this._openDetails.fullpath}" editor="${this.editor}"></da-new>
      </da-browse-header>
      ${busy}
      <div class="da-browse-content" ?hidden=${!!this._pausedFor}>
        ${search.error ? html`<p role="alert">${search.error}</p>` : nothing}
        ${this._searchEngine ? this.renderSearchNotice() : nothing}
        ${this._searchEngine ? this.renderSearchResults() : nothing}
        <div role="grid" aria-label="Browse files" ?hidden=${!!this._searchEngine}>
          ${this.renderList()}
        </div>
      </div>
    `;
  }
}

customElements.define('da-browse', DaBrowse);
