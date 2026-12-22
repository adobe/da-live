import { LitElement, html, nothing } from 'da-lit';
import { isFavorite, toggleFavorite } from '../../shared/favorites.js';
import { isMediaExt } from '../../../shared/icons.js';
import {
  getNx,
  getNx2,
  getNx2Api,
  getPacedRetry,
  getPathLimiter,
  sanitizePathParts,
} from '../../../../scripts/utils.js';
import {
  aemAction,
  getExistingSchedule,
  fetchDaConfigs,
  getFirstSheet,
  initIms,
  sanitizeName,
} from '../../../shared/utils.js';
import { renderEmptyList, NOT_PERMITTED } from '../../../shared/empty-list.js';
import { isBusy } from '../shared/search.js';
import { createVersion } from '../../../shared/version/version-actions.js';

export const MAX_DELETE_COUNT = 1000;
export const DELETE_CONFIRM_THRESHOLD = 10;
export const MAX_PREFLIGHT_COUNT = 200;
const BUSY_MS = 60000;
const BUSY_TRIES = 3;

const COPY_ICON_SRC = '/img/icons/s2-icon-paste-20-n.svg';
const CHECKMARK_ICON_SRC = '/img/icons/s2-icon-checkmark-20-n.svg';
const COPIED_MS = 1500;

/**
 * Browse list behaviour: listing and pagination,
 * selection, copy/paste/delete, publish/preview, drag and drop, and the confirm dialogs.
 * Subclasses provide the stylesheets, dialog element and the list markup.
 */
export default class DaListBase extends LitElement {
  static properties = {
    listtype: { type: String },
    fullpath: { type: String },
    editor: { type: String },
    hidePublishConfs: { attribute: false },
    enforcePreflight: { attribute: false },
    // Browse preflight is only offered to sites that opted in to the canvas editor.
    preflightEnabled: { attribute: false },
    select: { type: Boolean },
    sort: { type: Boolean },
    drag: { type: Boolean },
    listItems: { attribute: false },
    newItem: { attribute: false },
    _permissions: { state: true },
    _listItems: { state: true },
    _itemsRemaining: { state: true },
    _itemErrors: { state: true },
    _selectedItems: { state: true },
    _dropFiles: { state: true },
    _dropMessage: { state: true },
    _dropConflicts: { state: true },
    _status: { state: true },
    _confirm: { state: true },
    _preflight: { state: true },
    _confirmText: { state: true },
    _pasteName: { state: true },
    _unpublish: { state: true },
    _canUnpublish: { state: true },
    _deleteCount: { state: true },
    _deleteCountLoading: { state: true },
    _deleteCountIncomplete: { state: true },
    _deleteCountBusy: { state: true },
    _continuationToken: { state: true },
    _isLoadingMore: { state: true },
    _bulkLoading: { state: true },
    _allPagesLoaded: { state: true },
    _aemActionState: { state: true },
    _isHlx6: { state: true },
    _canDelete: { state: true },
  };

  constructor() {
    super();
    this._itemsRemaining = 0;
    this._itemErrors = [];
    this._dropFiles = [];
    this._emptyMessage = 'Empty';
    this._dropMessage = 'Drop content here';
    this._lastCheckedIndex = null;
    this._continuationToken = null;
    this._isLoadingMore = false;
    this._observer = null;
    this._autoCheckTimer = null;
    this._listItemPaths = new Set();
    this._selectedItems = [];
    this._canUnpublish = true;
    this._listItems = [];
    this._canDelete = true;
  }

  static sheets = [];

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = this.constructor.sheets;
  }

  async firstUpdated() {
    await this.loadDialog?.();
    await import('../da-actionbar/da-actionbar.js');
    this.setupObserver();
  }

  updated(changedProps) {
    super.updated(changedProps);
    if (!this._observer) this.setupObserver();
    const sentinel = this.shadowRoot?.querySelector('.da-list-sentinel');
    if (this._observer) {
      this._observer.disconnect();
      if (sentinel) this._observer.observe(sentinel);
    }
    if (this.hasPaginationStateChanges(changedProps)) this.scheduleAutoCheck();
  }

  disconnectedCallback() {
    if (this._observer) this._observer.disconnect();
    if (this._autoCheckTimer) clearTimeout(this._autoCheckTimer);
    clearTimeout(this._busyTimer);
    this._pageController?.abort();
    this._timers?.forEach(clearTimeout);
    this._timers?.clear();
    super.disconnectedCallback();
  }

  // Hooks for subclasses: loadDialog, renderDialog, renderUnpublishToggle, renderYesInput,
  // renderPasteNameInput
  handleConfirmInput(e) {
    this._confirmText = e.target.value;
  }

  get _confirmError() {
    return this._confirmText?.length >= 3 && this._confirmText !== 'YES'
      ? 'Type YES in uppercase.'
      : '';
  }

  afterListChange() { }

  later(fn, milliseconds) {
    this._timers ??= new Set();
    const id = setTimeout(() => {
      this._timers.delete(id);
      fn();
    }, milliseconds);
    this._timers.add(id);
  }

  // Pages the preflight modal evaluates — html only, for now.
  get _selectedPages() {
    return this._selectedItems.filter((item) => item.ext === 'html');
  }

  // Everything publish acts on: pages plus other files (no folders or links).
  get _selectedPublishable() {
    return this._selectedItems.filter((item) => item.ext && item.ext !== 'link');
  }

  setStatus(text, description, type = 'info') {
    if (!text) {
      this._status = null;
      return;
    }
    this._status = { type, text, description };
  }

  handlePermissions(permissions) {
    this._permissions = permissions;

    // Notify parent
    const opts = { detail: permissions, bubbles: true, composed: true };
    const event = new CustomEvent('onpermissions', opts);
    this.dispatchEvent(event);
  }

  applyFavoritesToItems(items) {
    if (!items) return items;
    items.forEach((item) => {
      item.isFavorited = isFavorite(this.fullpath, item.path);
    });
    return items;
  }

  applyFavoriteOrder() {
    if (!this._listItems) return;
    const favorites = [];
    const rest = [];
    this._listItems.forEach((item) => {
      if (item.isFavorited) favorites.push(item);
      else rest.push(item);
    });
    this._listItems = [...favorites, ...rest];
  }

  async getList() {
    clearTimeout(this._busyTimer);
    this._pageController?.abort();
    const path = this.fullpath;
    let limit;
    try {
      this._directoryError = undefined;
      this._continuationToken = null;
      const { source, isHlx6 } = await getNx2Api();
      const [org, site] = sanitizePathParts(path);
      this._isHlx6 = site ? await isHlx6(org, site) : false;
      limit = this._isHlx6 ? await getPathLimiter(path) : undefined;
      if (this._busy?.path !== path) this._busy = undefined;
      if (limit?.pausedFor()) return this.showBusy({ limit, path, tried: false });
      const list = await source.list(path);
      const { ok, items, continuationToken, permissions, status } = list;
      if (!ok) {
        if (limit && status === 429) {
          limit.pause(BUSY_MS);
          return this.showBusy({ limit, path });
        }
        this._directoryError = 'Not permitted to list filenames';
        this._emptyMessage = NOT_PERMITTED;
        this.resetListItemPaths([]);
        return [];
      }
      if (permissions) this.handlePermissions(permissions);
      this._busy = undefined;
      this._continuationToken = continuationToken;
      this._allPagesLoaded = !continuationToken;
      this._emptyMessage = 'Empty';
      this.resetListItemPaths(items);
      this.applyFavoritesToItems(items);
      const favorites = items.filter((i) => i.isFavorited);
      const rest = items.filter((i) => !i.isFavorited);
      const ordered = [...favorites, ...rest];
      this.scheduleAutoCheck();
      return ordered;
    } catch (error) {
      // A 429 on the preflight of a Helix 6 call reaches fetch as a TypeError.
      if (limit && error instanceof TypeError) {
        limit.pause(BUSY_MS);
        return this.showBusy({ limit, path });
      }
      this._directoryError = `Directory listing failed: ${error.message}`;
      this._emptyMessage = NOT_PERMITTED;
      this.resetListItemPaths([]);
      return [];
    }
  }

  showBusy({ limit, path, tried = true }) {
    if (path !== this.fullpath) return [];
    const tries = (this._busy?.tries ?? 0) + (tried ? 1 : 0);
    this._busy = { path, tries };
    this._directoryError = 'Site busy';
    this.resetListItemPaths([]);
    if (tries >= BUSY_TRIES) {
      this._emptyMessage = 'Site busy, try again later';
    } else {
      this.tickPause(limit, path);
    }
    return [];
  }

  tickPause(limit, path) {
    if (path !== this.fullpath) return;
    const pausedFor = limit.pausedFor();
    if (pausedFor > 0) {
      this._emptyMessage = `Site busy, trying again in ${Math.ceil(pausedFor / 1000)} s`;
      this._busyTimer = setTimeout(() => this.tickPause(limit, path), Math.min(1000, pausedFor));
      return;
    }
    this._busyTimer = undefined;
    this.reloadList(path);
  }

  async reloadList(path) {
    const items = await this.getList();
    if (path !== this.fullpath) return;
    this._listItems = items;
    if (this.sort && this.sortPreference) {
      await this.setSort(this.sortPreference.property, this.sortPreference.direction);
    }
  }

  async updateDeletePermission() {
    const [org, site] = sanitizePathParts(this.fullpath);

    // The allowlist lives in the site-level config, so without a site we
    // keep the default behavior of showing delete.
    if (!org || !site) {
      this._canDelete = true;
      return;
    }

    try {
      const configs = await Promise.all(fetchDaConfigs({ org, site }));
      const rows = configs.filter(Boolean).flatMap((config) => getFirstSheet(config) || []);
      const allowRow = rows.find((row) => row.key === 'browser.allowDelete');
      const allowList = allowRow?.value
        ?.split(',')
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean);

      // Key unset or empty: delete stays available to everyone with write access.
      if (!allowList?.length) {
        this._canDelete = true;
        return;
      }

      const ims = await initIms();
      const email = ims?.email?.toLowerCase();
      this._canDelete = !!email && allowList.includes(email);
    } catch {
      // On any config/IMS failure, don't silently block a legitimate delete.
      this._canDelete = true;
    }
  }

  async loadMore() {
    if (this._isLoadingMore || !this._continuationToken || this._allPagesLoaded) {
      return { added: 0, token: this._continuationToken || null };
    }
    const path = this.fullpath;
    const requestToken = this._continuationToken;
    const controller = new AbortController();
    this._pageController = controller;
    this._isLoadingMore = true;
    let limit;
    try {
      const { source } = await getNx2Api();
      limit = this._isHlx6 ? await getPathLimiter(path) : undefined;
      const list = () => source.list(path, { continuationToken: requestToken });
      const retry = limit && await getPacedRetry({ limit });
      const page = retry ? await retry(list, { signal: controller.signal, cost: 2 }) : await list();
      if (controller.signal.aborted) return { added: 0, token: null };
      const {
        ok,
        items: nextItems,
        continuationToken: nextToken,
        permissions,
        status,
      } = page;
      if (!ok) {
        if (limit && status === 429) return { added: 0, token: requestToken };
        this._emptyMessage = NOT_PERMITTED;
        return { added: 0, token: null };
      }
      if (permissions) this.handlePermissions(permissions);
      const existingItems = this._listItems || [];
      if (existingItems.length && this._listItemPaths.size === 0) {
        this.resetListItemPaths(existingItems);
      }
      const mergedItems = this.mergeUniqueItemsByPath(
        existingItems,
        nextItems,
        this._listItemPaths,
      );
      const uniqueAdded = mergedItems.length - existingItems.length;
      if (uniqueAdded) {
        this.applyFavoritesToItems(mergedItems);
        this._listItems = mergedItems;
        this.applyFavoriteOrder();
      }

      if (!nextToken) {
        this._continuationToken = null;
        this._allPagesLoaded = true;
      } else {
        this._continuationToken = nextToken;
        this._allPagesLoaded = false;
      }

      if (!this._bulkLoading && !this._allPagesLoaded) this.scheduleAutoCheck();
      return { added: uniqueAdded, token: this._continuationToken };
    } catch (error) {
      if (limit && error instanceof TypeError) return { added: 0, token: requestToken };
      // ignore load-more errors for now
    } finally {
      this._isLoadingMore = false;
    }
    return { added: 0, token: null };
  }

  resetListItemPaths(items = []) {
    this._listItemPaths = new Set(items.map((item) => item?.path).filter(Boolean));
  }

  mergeUniqueItemsByPath(existingItems = [], incomingItems = [], pathIndex = null) {
    const seen = pathIndex || new Set(existingItems.map((item) => item?.path).filter(Boolean));
    const merged = [...existingItems];
    incomingItems.forEach((item) => {
      const key = item?.path;
      if (!key || seen.has(key)) return;
      seen.add(key);
      merged.push(item);
    });
    return merged;
  }

  handleNewItem() {
    if (this.newItem?.path) {
      if (this._listItemPaths.has(this.newItem.path)) {
        this.newItem = null;
        return;
      }
      this._listItemPaths.add(this.newItem.path);
    }
    this._listItems.unshift(this.newItem);
    this.newItem = null;
    this.afterListChange();
  }

  async handleClearSelection() {
    const index = this._lastCheckedIndex;
    this.handleClear();
    await this.updateComplete;
    const rows = [...this.shadowRoot.querySelectorAll('da-file-item')];
    const row = rows.find((item) => item.idx === index) ?? rows[0];
    await row?.updateComplete;
    if (await row?.focusSelection?.()) return;
    const target = row?.shadowRoot?.querySelector('input[name="item-selected"]')
      ?? this.shadowRoot.querySelector('#select-all');
    target?.focus();
  }

  handleClear() {
    this._listItems = this._listItems.map((item) => ({ ...item, isChecked: false, rename: false }));
    const hadSelection = this._selectedItems.length > 0;
    this._selectedItems = [];
    this._lastCheckedIndex = null;

    // Clear all dialog properties
    this.handleConfirmClose();

    // Clear all actionbar properties
    if (this.actionBar) this.actionBar.items = [];

    if (hadSelection) {
      this.dispatchEvent(new CustomEvent('selectionchanged', {
        detail: { items: [] },
        bubbles: true,
        composed: true,
      }));
    }
  }

  handleErrorClose() {
    this._itemErrors = [];
  }

  handleConfirmClose() {
    this._confirm = null;
    this._confirmText = null;
    this._unpublish = null;
    this._canUnpublish = true;
    if (this._deleteCrawl) {
      this._deleteCrawl.cancelCrawl();
      this._deleteCrawl = null;
    }
    this._deleteCount = null;
    this._deleteCountLoading = false;
    this._deleteCountIncomplete = false;
    this._deleteCountBusy = false;
  }

  get selectableItems() {
    return this._listItems;
  }

  handleSelectionState() {
    this._selectedItems = this.selectableItems.filter((item) => item.isChecked);
    // If more than one item is selected, force everything to not be in a rename state
    if (this._selectedItems.length > 1) {
      this._listItems.forEach((item) => { item.rename = false; });
    }

    this.actionBar.items = this._selectedItems;
    this.actionBar.isFavorite = this._selectedItems.length === 1
      ? !!this._selectedItems[0].isFavorited
      : false;
    this.requestUpdate();

    this.dispatchEvent(new CustomEvent('selectionchanged', {
      detail: { items: this._selectedItems },
      bubbles: true,
      composed: true,
    }));
  }

  handleFavorite() {
    const item = this._selectedItems?.[0];
    if (!item) return;
    this.toggleItemFavorite(item);
    this.handleClear();
  }

  toggleItemFavorite(item) {
    const nowFavorite = toggleFavorite(this.fullpath, item.path);
    item.isFavorited = nowFavorite;
    this.requestUpdate();
    if (this.actionBar) {
      this.actionBar.isFavorite = this._selectedItems.length === 1
        && !!this._selectedItems[0].isFavorited;
    }
  }

  handleRename() {
    const [item] = this._selectedItems;
    if (!item) return;
    item.rename = true;
    this.requestUpdate();
  }

  handleRenameCompleted(e) {
    const { oldPath, path, name, date } = e.detail;
    const index = this._listItems.findIndex((lItem) => lItem.path === oldPath);
    if (index < 0) return;

    const item = this._listItems[index];

    item.path = path;
    item.name = name;
    item.lastModified = date;

    this._listItemPaths.delete(oldPath);
    if (path) this._listItemPaths.add(path);
    this._listItems[index] = item;
    this.afterListChange();
  }

  wait(milliseconds) {
    return new Promise((r) => {
      setTimeout(r, milliseconds);
    });
  }

  // Whether the item and its destination are in the same Helix 6 site.
  async isHlx6SiteCopy({ path, destination }) {
    const [, org, site] = path.split('/');
    if (!destination.startsWith(`/${org}/${site}/`)) return false;
    const { isHlx6 } = await getNx2Api();
    return isHlx6(org, site).catch(() => false);
  }

  async handleItemAction({ item, type = 'copy' }) {
    const { source } = await getNx2Api();

    const useDeleteFolder = type === 'delete' && !item.ext;
    const deleteFn = useDeleteFolder ? source.deleteFolder : source.delete;
    const useCopyFolder = type === 'copy' && !item.ext && await this.isHlx6SiteCopy(item);
    const copyFn = useCopyFolder ? source.copyFolder : source.copy;
    // On Helix 6, copyFolder takes the destination without org and site.
    const destination = useCopyFolder
      ? `/${item.destination.split('/').slice(3).join('/')}`
      : item.destination;
    const type2fn = { copy: copyFn, delete: deleteFn, move: source.move };
    const fn = type2fn[type];

    // If source and dest are in the trash it's a proper move within the trash.
    const moveToTrash = type === 'move' && !item.path.includes('/.trash/') && item.destination.includes('/.trash/');

    let continuationToken;
    let hasCompletedPage = false;
    try {
      do {
        const args = type === 'delete'
          ? { continuationToken }
          : { destination, continuationToken };
        const resp = await fn(item.path, args);
        const { ok, status } = resp;
        if (!ok) {
          const err = new Error(`Unexpected status: ${status}`);
          err.status = status;
          throw err;
        }
        hasCompletedPage = true;
        continuationToken = undefined;
        if (status === 206) {
          const page = await resp.json();
          if (typeof page?.continuationToken !== 'string' || !page.continuationToken) {
            throw new Error('Partial response is missing a continuation token');
          }
          continuationToken = page.continuationToken;
        }
      } while (continuationToken);

      item.isChecked = false;

      // Remove or add the item to the current list
      if (moveToTrash || type === 'delete') {
        this._listItems = this._listItems.filter((liItem) => liItem.path !== item.path);
        this._listItemPaths.delete(item.path);
      } else {
        const updatedItem = { ...item, path: item.destination, isChecked: false };
        if (!this._listItemPaths.has(updatedItem.path)) {
          this._listItemPaths.add(updatedItem.path);
          this._listItems = [updatedItem, ...this._listItems];
        }
      }
    } catch (e) {
      // A denied continuation must not permanently delete the remaining source contents.
      if (moveToTrash && e.status === 403 && !hasCompletedPage) {
        await this.handleItemAction({ item, type: 'delete' });
      } else {
        this._itemErrors.push({ ...item, message: `Couldn't ${type} item` });
      }
    }
  }

  async handlePaste(e) {
    // Format the destination items
    const itemsToPaste = this._selectedItems.map((item) => {
      const prefix = item.path.split('/').slice(0, -1).join('/');

      let pasteItem = {
        ...item,
        destination: item.path.replace(prefix, this.fullpath),
      };

      let existing;
      do {
        const { destination } = pasteItem;
        existing = this._listItems.find(({ path }) => path === destination);
        if (existing) {
          const name = `${existing.name}-copy`;
          const dest = item.ext ? `${this.fullpath}/${name}.${item.ext}` : `${existing.path}-copy`;
          pasteItem = { ...item, name, destination: dest };
        }
      } while (existing);

      return pasteItem;
    });

    const type = e.detail?.move ? 'move' : 'copy';

    // Folders can't be renamed on Helix 6, so ask for the name before copying.
    const [item] = itemsToPaste;
    if (this._isHlx6 && itemsToPaste.length === 1 && item.name !== this._selectedItems[0].name) {
      this._pasteName = item.name;
      this._confirm = { type: 'paste', item, action: type };
      return;
    }

    await this.pasteItems(itemsToPaste, type);
  }

  async pasteItems(itemsToPaste, type) {
    const showStatus = setTimeout(() => {
      this.setStatus('Pasting', 'Please be patient. Pasting items with many children can take time.');
    }, 2000);

    await Promise.all(itemsToPaste.map(async (item) => {
      await this.handleItemAction({ item, type });
    }));

    clearTimeout(showStatus);

    this.setStatus();
    this.handleClear();
  }

  // The item to paste under the typed name, or undefined while the name is empty or taken.
  get _namedPasteItem() {
    const { item } = this._confirm;
    const name = sanitizeName(this._pasteName, { trimTrailing: true });
    const destination = `${this.fullpath}/${name}${item.ext ? `.${item.ext}` : ''}`;
    if (!name || this._listItems.some(({ path }) => path === destination)) return undefined;
    return { ...item, name, destination };
  }

  get _pasteNameError() {
    return sanitizeName(this._pasteName, { trimTrailing: true }) && !this._namedPasteItem
      ? 'An item with this name already exists.'
      : '';
  }

  handlePasteNameInput({ target }) {
    target.value = sanitizeName(target.value);
    this._pasteName = target.value;
  }

  async handleConfirmPaste() {
    const item = this._namedPasteItem;
    if (!item) return;
    const { action } = this._confirm;
    this.handleConfirmClose();
    await this.pasteItems([item], action);
  }

  async handleDelete() {
    const sites = this._selectedItems
      .filter((item) => !item.ext && sanitizePathParts(item.path).length === 2);
    if (sites.length) {
      const { isHlx6 } = await getNx2Api();
      const hlx6 = await Promise.all(sites
        .map(({ path }) => isHlx6(...sanitizePathParts(path)).catch(() => false)));
      const names = sites.filter((_, i) => hlx6[i]).map(({ name }) => name);
      if (names.length) {
        this.setStatus('Can\'t delete site', `Deleting a Helix 6 site isn't supported yet: ${names.join(', ')}`, 'error');
        this.later(() => this.setStatus(), 5000);
        return;
      }
    }

    this._confirm = { type: 'delete' };
    this._deleteCount = null;
    this._deleteCountLoading = false;
    this._deleteCountIncomplete = false;
    this._deleteCountBusy = false;
    this._canUnpublish = true;

    const folders = this._selectedItems.filter((item) => !item.ext);
    const files = this._selectedItems.filter((item) => item.ext);

    if (folders.length === 0) {
      this._deleteCount = files.length;
    } else {
      this._deleteCountLoading = true;
      try {
        const [{ crawl }, limit] = await Promise.all([
          import(`${getNx()}/public/utils/tree.js`),
          getPathLimiter(this.fullpath),
        ]);
        const onPause = () => { this._deleteCountBusy = true; };
        const crawlInstance = crawl({
          path: folders.map((folder) => folder.path),
          files,
          concurrent: 5,
          limit: limit && await getPacedRetry({ limit, onPause }),
        });
        this._deleteCrawl = crawlInstance;
        const allFiles = await crawlInstance.results;
        // If the user cancelled/closed the dialog while we were crawling, bail out
        if (this._confirm?.type !== 'delete' || this._deleteCrawl !== crawlInstance) return;
        this._deleteCount = allFiles.length;
        const listErrors = crawlInstance.getListErrors?.() ?? [];
        this._deleteCountIncomplete = Boolean(limit && listErrors.some(isBusy));
      } finally {
        if (this._confirm?.type === 'delete') {
          this._deleteCountLoading = false;
        }
        this._deleteCrawl = null;
      }
    }

    await this.checkCanUnpublish();
  }

  async checkCanUnpublish() {
    const [item] = this._selectedItems;
    const isSingleUnpublishable = this._selectedItems.length === 1
      && item.ext && item.ext !== 'link'
      && !item.path.includes('/.trash/');
    if (!isSingleUnpublishable) return;

    this._canUnpublish = null;
    const { status, asJson } = await getNx2Api();
    const path = item.ext === 'html' ? item.path.slice(0, -5) : item.path;
    const { data } = await asJson(status.get(path));
    if (this._confirm?.type !== 'delete') return;
    this._canUnpublish = !data || data.preview?.status === 200 || data.live?.status === 200;
  }

  async handleConfirmDelete() {
    const { Queue } = await import(`${getNx()}/public/utils/tree.js`);

    const throttle = this._unpublish ? 250 : 0;

    this._itemsRemaining = this._selectedItems.length;

    const callback = async (item) => {
      const [org, site, ...rest] = sanitizePathParts(item.path);

      const { isHlx6 } = await getNx2Api();
      const hlx6 = await isHlx6(org, site);

      // HLX6 has no trash — always direct delete.
      // HLX5: move to trash unless already in trash or no site.
      const directDelete = hlx6 || item.path.includes('/.trash/') || rest.length === 0;
      const type = directDelete ? 'delete' : 'move';
      if (!directDelete) {
        rest.pop();

        const date = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
        const datename = `${item.name}-${date}${item.ext ? `.${item.ext}` : ''}`;
        item.destination = `/${org}/${site}/.trash/${rest.length > 0 ? `${rest.join('/')}/` : ''}${datename}`;
      }

      await this.handleItemAction({ item, type });

      if (this._unpublish && this._confirmText === 'YES') {
        const { aem } = await getNx2Api();
        // AEM resolves HTML pages by their extensionless path
        const aemPath = item.ext === 'html' ? item.path.slice(0, -5) : item.path;
        const previewResp = await aem.unPreview(aemPath);
        if (!previewResp.ok && previewResp.status !== 404) this._itemErrors.push({ ...item, message: 'Couldn\'t unpublish preview' });

        const liveResp = await aem.unPublish(aemPath);
        if (!liveResp.ok && liveResp.status !== 404) this._itemErrors.push({ ...item, message: 'Couldn\'t unpublish production' });
      }
      this._itemsRemaining -= 1;

      // Done in the loop to prevent CTA flickering
      if (this._itemsRemaining === 0) {
        this.handleClear();
      }
    };

    const queue = new Queue(callback, 5, null, throttle);

    await Promise.all(this._selectedItems.map((item) => queue.push(item)));
  }

  handleShare() {
    this.setStatus('Copied', 'URLs have been copied to the clipboard.');
    this.later(() => this.setStatus(), 3000);
  }

  handlePreview() {
    this._confirm = { type: 'preview' };
  }

  handlePublish() {
    // With enforcement on, gate publish behind the preflight modal (pages only).
    if (this.preflightEnabled && this.enforcePreflight && this._selectedPages.length > 0) {
      return this._openPreflight(true);
    }
    this._confirm = { type: 'publish' };
    return undefined;
  }

  // The action bar's Preflight button is review-only — no publish intent.
  handleOpenPreflight() {
    return this._openPreflight(false);
  }

  // `publish` controls whether the modal offers "Publish Passing" (Publish entry)
  // or is review-only (Preflight-button entry).
  async _openPreflight(publish) {
    if (!this.preflightEnabled) return;
    const pageCount = this._selectedPages.length;
    if (!pageCount) return;
    if (pageCount > MAX_PREFLIGHT_COUNT) {
      // From Publish (enforced) the user asked to publish, so say that publishing was refused.
      if (publish) {
        this.setStatus('Too many pages', `Publishing requires preflight, which supports at most ${MAX_PREFLIGHT_COUNT} pages. Select fewer pages and publish in batches.`, 'error');
      } else {
        this.setStatus('Too many pages', `Select at most ${MAX_PREFLIGHT_COUNT} pages to run preflight.`);
      }
      this.later(() => this.setStatus(), 5000);
      return;
    }
    // Loaded on demand: most browse visits never open preflight.
    await import('../../ew-browse-preflight/ew-browse-preflight.js');
    // Non-page files ride along so "Publish Passing" publishes the whole selection minus failures.
    this._preflight = { items: this._selectedPublishable, publish };
  }

  handleClosePreflight() {
    this._preflight = null;
  }

  async handlePublishPassing(items) {
    if (!items?.length || this._preflight?.checking) return;
    // Like the publish confirm: stay open showing "Checking..." until publishItems moves on.
    this._preflight = { ...this._preflight, checking: true };
    try {
      // Keep failed pages selected so they can be fixed and retried.
      await this.publishItems(items, { keepUnpublished: true });
    } finally {
      // publishItems closes the dialog on success; if it threw first, re-enable it.
      if (this._preflight?.checking) this._preflight = { ...this._preflight, checking: false };
    }
  }

  // Run the schedule check for `items` and either surface the scheduled-override
  // dialog or publish straight away. Shared by the confirm dialog and the
  // preflight modal's "Publish Passing".
  async publishItems(items, { keepUnpublished = false } = {}) {
    const scheduleChecks = await Promise.all(items.map(async (item) => {
      const [, org, site, ...rest] = item.path.toLowerCase().split('/');
      const pagePath = `/${rest.join('/')}`.replace(/\.html$/, '');
      const schedule = await getExistingSchedule(org, site, pagePath);
      if (!schedule?.scheduled) return null;
      return { ...item, scheduledPublish: schedule.scheduledPublish, userId: schedule.userId };
    }));

    const scheduled = scheduleChecks.filter(Boolean);
    this._preflight = null;
    if (scheduled.length > 0) {
      this._confirm = { type: 'publish', scheduled, items, keepUnpublished };
      return;
    }

    this.handleConfirmClose();
    await this.runAemQueue('publish', { skipSchedule: true, items, keepUnpublished });
  }

  async handleConfirmPublish() {
    this._confirm = { type: 'publish', checking: true };
    const items = this._selectedItems.filter((item) => item.ext && item.ext !== 'link');
    await this.publishItems(items);
  }

  async handleConfirmPreview() {
    this.handleConfirmClose();
    await this.runAemQueue('preview');
  }

  // Deselect only `published`, leaving the rest of the selection intact.
  deselectItems(published) {
    const paths = new Set(published.map((item) => item.path));
    this._listItems = this._listItems.map((item) => (
      paths.has(item.path) ? { ...item, isChecked: false } : item
    ));
    this.handleConfirmClose();
    this.handleSelectionState();
  }

  async runAemQueue(action, opts = {}) {
    const { skipSchedule = false, items: itemsArg, keepUnpublished = false } = opts;
    const { Queue } = await import(`${getNx()}/public/utils/tree.js`);
    const source = itemsArg ?? this._selectedItems;
    const items = source.filter((item) => item.ext && item.ext !== 'link');
    const verb = action === 'publish' ? 'Publish' : 'Preview';
    const urlKey = action === 'publish' ? 'live' : 'preview';
    const aemOpts = skipSchedule ? { skipSchedule: true } : {};

    this._aemActionState = action;
    this._itemErrors = [];
    if (!items.length) {
      this._aemActionState = null;
      return;
    }
    let remaining = items.length;
    const results = [];
    const published = [];

    const callback = async (item) => {
      const aemPath = item.ext === 'html' ? item.path.replace(/\.html$/, '') : item.path;
      const json = await aemAction(aemPath, action, aemOpts);
      if (json.cancelled) {
        this._itemErrors.push({ ...item, message: 'Has a scheduled publish — not overridden' });
      } else if (json.error) {
        this._itemErrors.push({ ...item, message: json.error?.message || `Couldn't ${action} item` });
      } else {
        if (!isMediaExt(item.ext)) createVersion(item.path, `${verb}ed`);
        results.push({ name: item.name, url: json[urlKey]?.url });
        published.push(item);
      }
      remaining -= 1;
      if (remaining === 0) {
        if (results.length > 0) {
          this._aemActionState = { verb, results };
          this.later(() => {
            if (this._confirm?.type !== 'results') this._aemActionState = null;
          }, 5000);
          this.handleErrorClose();
          if (keepUnpublished) this.deselectItems(published);
          else this.handleClear();
        } else {
          this._aemActionState = null;
        }
      }
    };

    const queue = new Queue(callback, 5, null, 250);
    await Promise.all(items.map((item) => queue.push(item)));
  }

  dragenter(e) {
    e.stopPropagation();
    e.target.closest('.da-browse-panel').classList.add('is-dragged-over');
    e.preventDefault();
  }

  dragleave(e) {
    if (!e.target.classList.contains('da-drop-area')) return;
    e.target.closest('.da-browse-panel').classList.remove('is-dragged-over');
    e.preventDefault();
  }

  dragover(e) {
    e.preventDefault();
  }

  setDropMessage() {
    const { length } = this._dropFiles.filter((file) => !file.imported);
    if (length === 0) {
      this._dropMessage = 'Drop content here';
      return;
    }
    const prefix = `Importing - ${length} `;
    const suffix = length === 1 ? 'item' : 'items';
    this._dropMessage = `${prefix} ${suffix}`;
  }

  async drop(e) {
    e.preventDefault();
    const items = e.dataTransfer?.items;
    if (!items) {
      this.shadowRoot.querySelector('.da-browse-panel').classList.remove('is-dragged-over');
      return;
    }

    const entries = [...items].map((item) => item.webkitGetAsEntry()).filter((x) => x);
    if (!entries.length) {
      this.shadowRoot.querySelector('.da-browse-panel').classList.remove('is-dragged-over');
      return;
    }

    const { getFullEntryList, getDropConflicts } = await import('../shared/list.js');
    this._dropFiles = await getFullEntryList(entries);

    const conflicts = getDropConflicts(this._listItems, this._dropFiles);
    if (conflicts.length) {
      this._dropConflicts = conflicts;
      return;
    }

    await this.processDropFiles();
  }

  async processDropFiles() {
    const makeBatches = (await import(`${getNx()}/utils/batch.js`)).default;
    const { handleUpload } = await import('../shared/list.js');

    this.setDropMessage();

    const batches = makeBatches(this._dropFiles);
    for (const batch of batches) {
      await Promise.all(batch.map(async (file) => {
        const item = await handleUpload(this._listItems, this.fullpath, file);
        this.setDropMessage();
        if (item) {
          if (item.path) this._listItemPaths.add(item.path);
          this._listItems.unshift(item);
        }
        this.requestUpdate();
      }));
    }
    this._dropFiles = [];
    this.setDropMessage();
    this.shadowRoot.querySelector('.da-browse-panel').classList.remove('is-dragged-over');
  }

  async handleDropConfirm() {
    this._dropConflicts = null;
    await this.processDropFiles();
  }

  handleDropCancel() {
    this._dropConflicts = null;
    this._dropFiles = [];
    this.setDropMessage();
    this.shadowRoot.querySelector('.da-browse-panel').classList.remove('is-dragged-over');
  }

  async handleCheckAll() {
    const check = !this.isSelectAll;

    if (check) await this.loadAllPagesBulk();

    this.filteredItems.forEach((item) => { item.isChecked = check; });
    this.handleSelectionState();
  }

  getSortFn(first, last, prop) {
    return (a, b) => {
      if (prop === 'lastModified') {
        if (!a[prop]) a[prop] = '';
        if (!b[prop]) b[prop] = '';
      }
      if (a[prop] > b[prop]) return first;
      if (a[prop] < b[prop]) return last;
      return 0;
    };
  }

  async loadAllPagesBulk() {
    if (!this._continuationToken || this._allPagesLoaded) return;
    this._bulkLoading = true;
    try {
      await this.loadAllPages();
    } finally {
      this._bulkLoading = false;
    }
  }

  async ensureAllPagesLoadedForSort() {
    this._forceLoadAll = true;
    try {
      await this.loadAllPagesBulk();
    } finally {
      this._forceLoadAll = false;
    }
  }

  get isSelectAll() {
    const items = this.filteredItems;
    const selectCount = items.filter((item) => item.isChecked).length;
    return selectCount === items.length && items.length !== 0;
  }

  get actionBar() {
    return this.shadowRoot?.querySelector('da-actionbar');
  }

  get _itemString() {
    const count = this._deleteCount ?? this._selectedItems.length;
    return count > 1 ? 'items' : 'item';
  }

  get _confirmContent() {
    const notPublished = this._canUnpublish !== true;
    const noUnpub = notPublished
      || this._selectedItems.some((item) => !item.ext || item.ext === 'link' || item.path.includes('/.trash/'));
    const inTrash = this._selectedItems.some((item) => item.path.includes('/.trash/'));
    const linkOnly = this._selectedItems.length === 1 && this._selectedItems[0].ext === 'link';

    const requireTypedDelete = this._deleteCount != null
      && this._deleteCount >= DELETE_CONFIRM_THRESHOLD
      && this._deleteCount <= MAX_DELETE_COUNT;

    const buildYesInput = (heading) => html`
      <div class="da-actionbar-modal-confirmation">
        ${heading ? html`<p class="sl-heading-m">${heading}</p>` : nothing}
        <p>Type <strong>YES</strong> to confirm.</p>
        ${this.renderYesInput()}
      </div>
    `;

    if (noUnpub) {
      const subject = requireTypedDelete
        ? `${this._deleteCount} ${this._itemString}`
        : 'this content';
      const suffix = inTrash || linkOnly || notPublished ? '' : ' Published items will remain live.';
      const lead = html`<p>Are you sure you want to delete ${subject}?${suffix}</p>`;
      if (!requireTypedDelete) return lead;
      return html`
        ${lead}
        ${buildYesInput()}
      `;
    }

    const checkbox = this.renderUnpublishToggle();

    const subject = requireTypedDelete
      ? `${this._deleteCount} ${this._itemString}`
      : 'this content';

    let heading = `Are you sure you want to delete ${subject}?`;

    if (!this._unpublish && !requireTypedDelete) {
      return html`
        <p>${heading}</p>
        ${checkbox}
      `;
    }

    if (this._unpublish && requireTypedDelete) {
      heading = `Are you sure you want to unpublish and delete ${subject}?`;
    } else if (this._unpublish) {
      heading = 'Are you sure you want to unpublish?';
    }

    return html`
      ${checkbox}
      ${buildYesInput(heading)}
    `;
  }

  renderEmpty() {
    return renderEmptyList(this._emptyMessage);
  }

  renderStatus() {
    return html`
      <div class="da-list-status">
        <div class="da-list-status-toast da-list-status-type-${this._status.type}">
          <p class="da-list-status-title">${this._status.text}</p>
          ${this._status.description ? html`<p class="da-list-status-description">${this._status.description}</p>` : nothing}
        </div>
      </div>`;
  }

  renderAemResults() {
    return html`
      <button
        class="da-aem-results-btn"
        aria-haspopup="dialog"
        @click=${() => { this._confirm = { type: 'results' }; }}>
        ${this._aemActionState.verb}ed ${this._aemActionState.results.length} ${this._aemActionState.results.length === 1 ? 'item' : 'items'}
      </button>
    `;
  }

  renderConfirmDialog() {
    if (!this._confirm?.type) return nothing;
    if (this._confirm.type === 'delete') return this.renderConfirm();
    if (this._confirm.type === 'paste') return this.renderPasteConfirm();
    return this.renderAemConfirm();
  }

  renderPreflight() {
    return html`
      <ew-browse-preflight
        .items=${this._preflight.items}
        .canPublish=${this._preflight.publish}
        .checking=${!!this._preflight.checking}
        @publish-passing=${(e) => this.handlePublishPassing(e.detail.items)}
        @close=${this.handleClosePreflight}>
      </ew-browse-preflight>
    `;
  }

  renderConfirm() {
    const loading = this._deleteCountLoading;
    const checkingUnpublish = this._canUnpublish === null;
    const count = this._deleteCount;
    const exceedsMax = !loading && count > MAX_DELETE_COUNT;

    const incomplete = !loading && !!this._deleteCountIncomplete;
    let title = loading
      ? 'Calculating items to delete…'
      : `Deleting ${count} ${this._itemString}`;
    if (incomplete) title = "Couldn't count the items to delete";

    const hasRemaining = this._itemsRemaining !== 0;
    const requireTypedDelete = !loading
      && count != null
      && count >= DELETE_CONFIRM_THRESHOLD
      && count <= MAX_DELETE_COUNT;
    const requireYes = this._unpublish || requireTypedDelete;
    const yesUnconfirmed = requireYes && this._confirmText !== 'YES';

    let message = nothing;
    if (hasRemaining) {
      message = `${this._itemsRemaining} remaining`;
    } else if (loading) {
      message = this._deleteCountBusy
        ? 'Site busy, counting takes longer…'
        : 'Crawling selected folders…';
    } else if (checkingUnpublish) {
      message = 'Checking publish status…';
    }

    const action = {
      style: 'negative',
      label: this._unpublish ? 'Unpublish & delete' : 'Delete',
      click: async () => this.handleConfirmDelete(),
      disabled: yesUnconfirmed || hasRemaining || loading || checkingUnpublish || exceedsMax
        || incomplete,
    };

    let body;
    if (exceedsMax) {
      body = html`<p>This selection contains more than ${MAX_DELETE_COUNT} items. Bulk deletions of this size aren't supported here — please contact your administrator to proceed.</p>`;
    } else if (incomplete) {
      body = html`<p>Site busy, so some folders couldn't be listed. Close this and try again in a minute to see how many items will be deleted.</p>`;
    } else {
      body = this._confirmContent;
    }

    return this.renderDialog({ title, message, action, onClose: this.handleConfirmClose }, body);
  }

  renderPasteConfirm() {
    const action = {
      style: 'accent',
      label: 'Paste',
      click: async () => this.handleConfirmPaste(),
      disabled: !this._namedPasteItem,
    };

    return this.renderDialog({ title: 'Paste as', action, onClose: this.handleConfirmClose }, this.renderPasteNameInput());
  }

  renderDropConfirm() {
    const count = this._dropConflicts.length;
    const itemWord = count === 1 ? 'item' : 'items';

    const action = {
      style: 'negative',
      label: 'Replace',
      click: async () => this.handleDropConfirm(),
    };

    return this.renderDialog({ title: `Replace ${count} existing ${itemWord}`, action, onClose: this.handleDropCancel }, html`
      <p>The following ${count === 1 ? 'item already exists' : 'items already exist'} and will be replaced:</p>
      <ul class="da-drop-conflicts">
        ${this._dropConflicts.map((name) => html`<li>${name}</li>`)}
      </ul>
    `);
  }

  async _onCopyUrl(e, url) {
    const btn = e.currentTarget;
    try {
      await navigator.clipboard.writeText(url);
    } catch { return; }
    clearTimeout(btn.copiedTimeoutId);
    btn.classList.add('copied');
    btn.copiedTimeoutId = setTimeout(() => btn.classList.remove('copied'), COPIED_MS);
  }

  async _onCopyResults(results) {
    try {
      await navigator.clipboard.writeText(results.map(({ url }) => url).filter(Boolean).join('\n'));
    } catch { return; }
    this._onCloseResults();
    const { showToast } = await import(`${getNx2()}/blocks/shared/toast/toast.js`);
    showToast({ text: 'URLs copied to clipboard.' });
  }

  _onCloseResults() {
    this._confirm = null;
    this._aemActionState = null;
  }

  renderAemConfirm() {
    const { type, scheduled, checking } = this._confirm;
    const hasScheduled = scheduled?.length > 0;
    const count = this._selectedItems.filter((item) => item.ext && item.ext !== 'link').length;
    const label = type === 'publish' ? 'Publish' : 'Preview';

    let title;
    let closeHandler;
    let action;
    let body;

    if (type === 'results') {
      const { verb, results } = this._aemActionState;
      title = `${verb} results`;
      closeHandler = () => this._onCloseResults();
      action = {
        style: 'accent',
        label: 'Copy URLs',
        click: () => this._onCopyResults(results),
      };
      body = html`<ul class="da-results-list">${results.map(({ name, url }) => html`
        <li>
          <a href="${url}" target="_blank">${name}</a>
          ${url ? html`
            <button type="button" class="nx-action-btn-icon nx-btn-sm da-results-copy"
              title="Copy URL" aria-label="Copy URL for ${name}"
              @click=${(e) => this._onCopyUrl(e, url)}>
              <svg class="icon-paste" viewBox="0 0 20 20" aria-hidden="true"><use href="${COPY_ICON_SRC}#icon"></use></svg>
              <svg class="icon-checkmark" viewBox="0 0 20 20" aria-hidden="true"><use href="${CHECKMARK_ICON_SRC}#icon"></use></svg>
            </button>` : nothing}
        </li>
      `)}</ul>`;
    } else if (hasScheduled) {
      title = 'Scheduled content';
      closeHandler = this.handleConfirmClose;
      action = {
        style: 'accent',
        label: 'Confirm Publish',
        click: async () => {
          const { items, keepUnpublished } = this._confirm;
          this.handleConfirmClose();
          await this.runAemQueue('publish', { skipSchedule: true, items, keepUnpublished });
        },
      };
      const overrideCount = scheduled.length === 1 ? 'This item has' : `${scheduled.length} items have`;
      body = html`
        <p>${overrideCount} a scheduled publish - publishing now will override:</p>
        ${scheduled.map(({ name, scheduledPublish, userId }) => {
        const time = new Date(scheduledPublish).toLocaleString();
        return html`
            <strong class="dialog-item-label">${name}</strong>
            <p class="dialog-item-name">${userId ? `${time} by ${userId}` : time}</p>
          `;
      })}
      `;
    } else {
      title = label;
      closeHandler = this.handleConfirmClose;
      const handler = type === 'publish' ? this.handleConfirmPublish : this.handleConfirmPreview;
      action = {
        style: 'accent',
        label: checking ? 'Checking...' : label,
        click: async () => handler.call(this),
        disabled: !!checking,
      };
      const hasFolders = this._selectedItems.some((item) => !item.ext);
      const hasLinks = this._selectedItems.some((item) => item.ext === 'link');
      const excluded = [hasFolders && 'Folders', hasLinks && 'Links'].filter(Boolean).join(' and ');
      body = html`
        <p>${label} the ${count} selected ${count === 1 ? 'item' : 'items'}?</p>
        ${excluded ? html`<em>Note: <span class="da-list-note-excluded">${excluded}</span> are not ${label.toLowerCase()}ed.</em>` : nothing}
      `;
    }

    return this.renderDialog({ title, action, onClose: closeHandler, hideCancel: type === 'results' }, body);
  }

  renderErrors() {
    const action = {
      style: 'accent',
      label: 'Copy errors to clipboard',
      click: async () => {
        const { items2Clipboard } = await import('../shared/list.js');
        items2Clipboard(this._itemErrors);
      },
    };

    return this.renderDialog({ title: 'Errors', action, onClose: this.handleErrorClose }, html`
      ${this._itemErrors.map((item) => html`
        <p class="error-item-message">${item.message}</p>
        <p class="error-item-name">${item.name}</p>
      `)}
    `);
  }

  renderDropArea() {
    return html`
      <div class="da-drop-area" data-message=${this._dropMessage} @dragover=${this.dragover} @drop=${this.drop}></div>`;
  }

  setupObserver() {
    if (this._observer) return;
    this._observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) this.loadMore();
      });
    }, { root: null, rootMargin: '200px' });
  }

  hasPaginationStateChanges(changedProps = new Map()) {
    if (
      changedProps.has('fullpath')
      || changedProps.has('_continuationToken')
      || changedProps.has('_allPagesLoaded')
      || changedProps.has('_bulkLoading')
      || changedProps.has('_isLoadingMore')
    ) {
      return true;
    }

    if (!changedProps.has('_listItems')) return false;
    const previousItems = changedProps.get('_listItems');
    const previousLength = Array.isArray(previousItems) ? previousItems.length : 0;
    const nextLength = Array.isArray(this._listItems) ? this._listItems.length : 0;
    return previousLength !== nextLength;
  }

  checkLoadMore() {
    if (this._bulkLoading) return;
    if (this._allPagesLoaded) return;
    if (!this._continuationToken) return;
    const sentinel = this.shadowRoot?.querySelector('.da-list-sentinel');
    if (!sentinel) return;
    const panel = this.shadowRoot?.querySelector('.da-browse-panel');
    if (!panel) return;

    const rootRect = panel.getBoundingClientRect();
    const rect = sentinel.getBoundingClientRect();

    const rootHeight = rootRect.bottom - rootRect.top;
    const threshold = rootHeight * 2;
    if (this._forceLoadAll || rect.top <= rootRect.bottom + threshold) {
      this.loadMore();
    }
  }

  scheduleAutoCheck() {
    if (this._bulkLoading) return;
    if (this._allPagesLoaded) return;
    if (!this._continuationToken) return;
    if (this._autoCheckTimer) return;
    this._autoCheckTimer = setTimeout(() => {
      this._autoCheckTimer = null;
      this.checkLoadMore();
    }, 0);
  }

  async loadAllPages() {
    if (this._allPagesLoaded) return;
    let safety = 0;
    let stalledPages = 0;
    let previousToken = this._continuationToken;
    while (safety < 500 && !this._allPagesLoaded) {
      if (this._isLoadingMore) {
        // Wait for in-flight pagination requests before continuing.
        // eslint-disable-next-line no-await-in-loop
        await this.wait(25);
        safety += 1;
      } else {
        if (!this._continuationToken) break;
        // eslint-disable-next-line no-await-in-loop
        const { token, added } = await this.loadMore();
        if (!token) break;
        if (token === previousToken && added === 0) {
          stalledPages += 1;
        } else {
          stalledPages = 0;
        }
        if (stalledPages >= 2) break;
        previousToken = token;
        safety += 1;
      }
    }
  }
}
