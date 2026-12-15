import {
  html, repeat, nothing, virtualize, virtualizerRef, grid,
} from 'da-lit';
import { getTypeLabel, iconPathForExt } from '../../../shared/icons.js';
import { getConfiguredEditor } from '../../../shared/da-file-item/edit-path.js';
import { getNx, getNx2 } from '../../../../scripts/utils.js';
import DaListBase from '../da-list-base/da-list-base.js';
import { EMPTY_LIST_CSS } from '../../../shared/empty-list.js';

import '../../../shared/da-file-item/da-file-item.js';

await import(`${getNx()}/blocks/shared/popover/popover.js`);

const { loadStyle } = await import(`${getNx()}/utils/utils.js`);
const [FORM, BUTTONS, EMPTY_LIST, STYLE] = await Promise.all([
  loadStyle(`${getNx2()}/styles/form.css`),
  loadStyle(`${getNx2()}/styles/buttons.css`),
  loadStyle(EMPTY_LIST_CSS),
  loadStyle(import.meta.url),
]);

const VIRTUAL_LIST_THRESHOLD = 200;

function pluralizeTypeLabel(label, count) {
  return count === 1 ? label : `${label}s`;
}

function toggleInSet(set, value) {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
}

function sortTypeLabels(labels) {
  return [...labels].sort((a, b) => {
    if (a === 'Folder') return -1;
    if (b === 'Folder') return 1;
    return a.localeCompare(b);
  });
}

export default class DaList extends DaListBase {
  static sheets = [FORM, BUTTONS, EMPTY_LIST, STYLE];

  static properties = {
    ...DaListBase.properties,
    sortPreference: { attribute: false },
    groupByType: { type: Boolean },
    view: { type: String },
    size: { type: String },
    showFolder: { type: Boolean },
    canAskCoworker: { type: Boolean },
    editorConfs: { attribute: false },
    defaultEditor: { type: String },
    _collapsedTypes: { state: true },
    _hiddenTypes: { state: true },
    _sort: { state: true },
    _sorting: { state: true },
  };

  constructor() {
    super();
    this._collapsedTypes = new Set();
    this._hiddenTypes = new Set();
    this._attachedVirtualizers = new WeakSet();
  }

  connectedCallback() {
    super.connectedCallback();
    this._layoutObserver = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === this._layoutWidth) return;
      this._layoutWidth = entry.contentRect.width;
      cancelAnimationFrame(this._layoutFrame);
      this._layoutFrame = requestAnimationFrame(() => this.requestUpdate());
    });
    this._layoutObserver.observe(this);
    this.requestUpdate();
  }

  disconnectedCallback() {
    this._layoutObserver?.disconnect();
    cancelAnimationFrame(this._layoutFrame);
    this._attachedVirtualizers = new WeakSet();
    this._sortLoading = null;
    this._sorting = false;
    super.disconnectedCallback();
  }

  async loadDialog() {
    await import('../../../shared/da-confirm-dialog/da-confirm-dialog.js');
  }

  renderDialog({ title, message, action, onClose, hideCancel }, content) {
    return html`
      <da-confirm-dialog title=${title} .message=${message} .action=${action} .hideCancel=${hideCancel} @close=${onClose}>
        ${content}
      </da-confirm-dialog>
    `;
  }

  renderYesInput() {
    return html`
      <div class="nx-form-field ${this._confirmError ? 'nx-field-error' : ''}">
        <input
          class="nx-input"
          type="text"
          placeholder="YES"
          autofocus
          @input=${this.handleConfirmInput}
          aria-label="Type YES to confirm"
          aria-invalid=${this._confirmError ? 'true' : 'false'}
          aria-describedby=${this._confirmError ? 'confirm-error' : nothing}
          value=${this._confirmText ?? ''}>
        <span id="confirm-error" class="nx-input-error-msg" role="alert">${this._confirmError}</span>
      </div>
    `;
  }

  renderUnpublishToggle() {
    return html`
      <label class="nx-checkbox">
        <input
          type="checkbox"
          name="confirm-unpublish"
          .checked=${this._unpublish}
          @change=${(e) => { this._unpublish = e.target.checked; }}>
        Unpublish ${this._itemString}
      </label>
    `;
  }

  afterListChange() {
    const { property, direction } = this.sortState;
    if (property) {
      const lastChecked = this._listItems[this._lastCheckedIndex];
      this.handleSort(direction, property);
      if (lastChecked) this._lastCheckedIndex = this._listItems.indexOf(lastChecked);
    }
  }

  connectAttachedVirtualizers() {
    this.shadowRoot.querySelectorAll('.da-virtual-list').forEach((host) => {
      const virtualizer = host[virtualizerRef];
      if (!host.isConnected || !virtualizer || this._attachedVirtualizers.has(virtualizer)) return;
      // The directive first connects in a detached template, before scroll ancestors exist.
      virtualizer.disconnected();
      virtualizer.connected();
      this._attachedVirtualizers.add(virtualizer);
    });
  }

  updated(changedProps) {
    super.updated(changedProps);
    if (changedProps.has('_sort') || changedProps.has('_sorting') || changedProps.has('_bulkLoading')) {
      this.notifySortState();
    }
    if (changedProps.has('_hiddenTypes') || changedProps.has('_listItems')) this.notifyTypesFilter();
  }

  async update(props) {
    // List Items can be provided externally (via search)
    if (props.has('listItems') && this.listItems) {
      this._listItems = this.listItems;
      this.resetListItemPaths(this._listItems);
      if (this.fullpath) {
        this.applyFavoritesToItems(this._listItems);
        this.applyFavoriteOrder();
      }
    }

    if (props.has('fullpath') && this.fullpath) {
      const path = this.fullpath;
      this._sortLoading = null;
      this._sorting = false;
      this._sort = undefined;
      this.notifySortState();
      this._allPagesLoaded = false;
      // Resolve the delete allowlist alongside the listing so the action bar's
      // Delete button is decided before any selection can surface it. The site
      // config is already warm (da-browse fetches it first) so this is cheap.
      this._directoryReady = Promise.all([this.getList(), this.updateDeletePermission()]);
      const [items] = await this._directoryReady;
      if (path !== this.fullpath) {
        super.update(props);
        this.connectAttachedVirtualizers();
        return;
      }
      this._listItems = items;
      if (this.sort && this.sortPreference) {
        await this.setSort(this.sortPreference.property, this.sortPreference.direction);
      }
      this.notifySortState();
    }

    if (props.has('newItem') && this.newItem) {
      this.handleNewItem();
    }

    super.update(props);
    this.connectAttachedVirtualizers();
  }

  get items() {
    return this._listItems;
  }

  async getDirectorySnapshot() {
    await this.updateComplete;
    await this._directoryReady;
    if (this._directoryError) throw new Error(this._directoryError);
    return {
      fullpath: this.fullpath,
      items: this._listItems,
      version: this._listItems,
      continuationToken: this._continuationToken,
      complete: this._allPagesLoaded,
    };
  }

  handleItemChecked(e, item, index) {
    const visibleItems = this.groupedItems
      .filter(({ label }) => !this._collapsedTypes.has(label))
      .flatMap((group) => group.items);
    const previousIndex = visibleItems.indexOf(this._listItems[this._lastCheckedIndex]);
    const currentIndex = visibleItems.indexOf(item);
    if (e.detail.shiftKey && previousIndex >= 0 && currentIndex >= 0) {
      const start = Math.min(previousIndex, currentIndex);
      const end = Math.max(previousIndex, currentIndex);

      for (let i = start; i <= end; i += 1) {
        visibleItems[i].isChecked = e.detail.checked;
      }
      this._lastCheckedIndex = index;
    } else {
      item.isChecked = e.detail.checked;
      this._lastCheckedIndex = e.detail.checked ? index : null;
    }

    if (!e.detail.checked) {
      item.rename = false;
    }

    this.handleSelectionState();
  }

  // Timers that touch component state are cancelled on disconnect.
  handleSort(direction, prop) {
    const first = direction === 'ascending' ? 1 : -1;
    const last = -first;

    const sortFn = this.getSortFn(first, last, prop);
    this._listItems.sort(sortFn);
    this.applyFavoriteOrder();
    this._sort = { property: prop, direction };
    this._lastCheckedIndex = null;
    this.requestUpdate();
  }

  get sortState() {
    return {
      property: this._sort?.property ?? null,
      direction: this._sort?.direction ?? 'none',
      loading: !!this._sorting,
    };
  }

  async setSort(property, direction) {
    if (this._bulkLoading) return;
    this.handleSort(direction, property);
    if (this._sortLoading || !this._continuationToken || this._allPagesLoaded) return;
    const task = { path: this.fullpath };
    this._sortLoading = task;
    this._sorting = true;
    task.promise = this.loadRemainingSortedPages(task);
  }

  async loadRemainingSortedPages(task) {
    const isCurrent = () => this._sortLoading === task && task.path === this.fullpath;
    try {
      await this.loadAllPages(isCurrent);
      if (isCurrent() && this._continuationToken && !this._allPagesLoaded) {
        this.setStatus('Could not load all files', 'Only loaded files are sorted. Please try sorting again to load the remaining files.', 'error');
      }
    } catch (error) {
      if (isCurrent()) this.setStatus('Could not load all files', error.message, 'error');
    } finally {
      if (this._sortLoading === task) {
        this._sortLoading = null;
        this._sorting = false;
      }
    }
  }

  notifySortState() {
    this.dispatchEvent(new CustomEvent('sortchange', {
      detail: { ...this.sortState, loading: !!this._sorting || !!this._bulkLoading },
      bubbles: true,
      composed: true,
    }));
  }

  async toggleSort(property) {
    const descending = this._sort?.property === property && this._sort.direction === 'descending';
    await this.setSort(property, descending ? 'ascending' : 'descending');
  }

  sortDirectionFor(property) {
    return this._sort?.property === property ? this._sort.direction : 'none';
  }

  renderSortIcon() {
    return html`
      <svg class="da-browse-sort-icon" viewBox="0 0 20 20" aria-hidden="true">
        <use class="ascending" href="/img/icons/s2-icon-sortup-20-n.svg#icon"></use>
        <use class="descending" href="/img/icons/s2-icon-sortdown-20-n.svg#icon"></use>
      </svg>
    `;
  }

  renderSortButton(property) {
    const label = property === 'lastModified' ? 'Modified' : 'Name';
    if (this.sort === false) return label;
    const loading = this._sorting || this._bulkLoading;
    return html`
      <button
        class="da-browse-header-name ${this.sortDirectionFor(property)} ${loading ? 'loading' : ''}"
        @click=${() => this.toggleSort(property)}
        ?disabled=${this._bulkLoading}
        aria-disabled=${this._bulkLoading ? 'true' : 'false'}>
        ${label}
        ${this.renderSortIcon()}
      </button>`;
  }

  get selectableItems() {
    return this.filteredItems;
  }

  getEditorForItem(item) {
    return this.editorConfs
      ? getConfiguredEditor(item.path, this.editorConfs, this.defaultEditor)
      : this.editor;
  }

  get filteredItems() {
    return this._hiddenTypes.size
      ? this._listItems.filter((item) => !this._hiddenTypes.has(getTypeLabel(item.ext)))
      : this._listItems;
  }

  get allTypeLabels() {
    return sortTypeLabels(new Set(this._listItems.map((item) => getTypeLabel(item.ext))));
  }

  get groupedItems() {
    const items = this.filteredItems;
    if (!this.groupByType) return [{ label: null, items }];

    const buckets = new Map();
    items.forEach((item) => {
      const label = getTypeLabel(item.ext);
      if (!buckets.has(label)) buckets.set(label, []);
      buckets.get(label).push(item);
    });

    return sortTypeLabels(buckets.keys()).map((label) => ({ label, items: buckets.get(label) }));
  }

  toggleTypeGroup(label) {
    this._collapsedTypes = toggleInSet(this._collapsedTypes, label);
  }

  get _typesPopover() {
    return this.shadowRoot.querySelector('.da-list-types-popover');
  }

  async toggleTypesPopover(anchor) {
    const popover = this._typesPopover;
    if (popover.open) {
      popover.close();
      return;
    }
    popover.show({ anchor });
    this.notifyTypesFilter();
    await this.loadAllPagesBulk();
  }

  notifyTypesFilter() {
    this.dispatchEvent(new CustomEvent('typesfilterchange', {
      detail: {
        open: !!this._typesPopover?.open,
        hiddenCount: this.allTypeLabels.filter((label) => this._hiddenTypes.has(label)).length,
      },
      bubbles: true,
      composed: true,
    }));
  }

  toggleTypeVisibility(label) {
    this._hiddenTypes = toggleInSet(this._hiddenTypes, label);
    this.handleSelectionState();
  }

  toggleAllTypesVisibility() {
    this._hiddenTypes = this._hiddenTypes.size ? new Set() : new Set(this.allTypeLabels);
    this.handleSelectionState();
  }

  getGroupItems(label) {
    return this.groupedItems.find((group) => group.label === label)?.items || [];
  }

  async handleGroupCheckAll(label) {
    const items = this.getGroupItems(label);
    const check = items.some((item) => !item.isChecked);

    if (check) await this.loadAllPagesBulk();

    this.getGroupItems(label).forEach((item) => { item.isChecked = check; });
    this.handleSelectionState();
  }

  renderGroupItems(items, indexByPath, label = null) {
    if (this._listItems.length > VIRTUAL_LIST_THRESHOLD) {
      const card = this.view === 'card';
      const sizes = { s: [151, 200], m: [226, 300], l: [301, 400] };
      const [width, height] = sizes[this.getAttribute('size')] ?? sizes.m;
      const style = card && getComputedStyle(this);
      const gap = card ? parseFloat(style.getPropertyValue('--s2-spacing-200')) || 16 : 0;
      const selectWidth = card ? parseFloat(style.getPropertyValue('--da-list-select-width')) || 56 : 0;
      const padding = card ? parseFloat(style.getPropertyValue('--da-list-pad-inline')) || 16 : 0;
      const availableWidth = (this._layoutWidth || width + selectWidth + padding)
        - selectWidth - padding;
      const itemWidth = Math.max(1, Math.min(width, availableWidth));
      const rowHeight = { s: 40, m: 56, l: 72 }[this.getAttribute('size')] ?? 56;
      return html`
        <div class="da-virtual-list ${card ? 'da-card-grid' : ''}" data-group=${label ?? ''} role="presentation" part=${card ? 'grid' : nothing}
          style=${card ? `--da-card-width: ${itemWidth}px` : nothing}>
          ${virtualize({
    items,
    keyFunction: (item) => item.path,
    renderItem: (item) => this.renderGroupRow(item, indexByPath),
    layout: grid({
      itemSize: {
        width: `${card ? itemWidth : this._layoutWidth || this.clientWidth || 1}px`,
        height: `${card ? height : rowHeight}px`,
      },
      gap: `${gap}px`,
      padding: `${gap}px ${padding}px ${gap}px ${selectWidth}px`,
      justify: 'start',
    }),
  })}
        </div>`;
    }
    const rows = this.renderGroupRows(items, indexByPath);
    return this.view === 'card' ? html`<div class="da-card-grid" part="grid" role="presentation">${rows}</div>` : rows;
  }

  async revealItem(index) {
    if ([...this.shadowRoot.querySelectorAll('da-file-item')].some((row) => row.idx === index)) return;
    const item = this._listItems[index];
    if (!item) return;
    const group = this.groupedItems.find(({ items }) => items.includes(item));
    if (!group || this._collapsedTypes.has(group.label)) return;
    const host = [...this.shadowRoot.querySelectorAll('.da-virtual-list')]
      .find((element) => element.dataset.group === (group.label ?? ''));
    const virtualizer = host?.[virtualizerRef];
    if (!virtualizer) return;
    virtualizer.element(group.items.indexOf(item))?.scrollIntoView({ block: 'nearest' });
    for (let frame = 0; frame < 60 && this.isConnected; frame += 1) {
      if ([...host.querySelectorAll('da-file-item')].some((row) => row.idx === index)) return;
      // eslint-disable-next-line no-await-in-loop
      await new Promise(requestAnimationFrame);
    }
  }

  _onFavoriteChange(event, item) {
    if (this.fullpath) {
      this.toggleItemFavorite(item);
      return;
    }
    event.stopPropagation();
    this.dispatchEvent(new CustomEvent('favoritechange', {
      detail: { item },
      bubbles: true,
      composed: true,
    }));
  }

  renderGroupRows(items, indexByPath) {
    return repeat(items, (item) => item.path, (item) => this.renderGroupRow(item, indexByPath));
  }

  renderGroupRow(item, indexByPath) {
    const idx = indexByPath.get(item.path);
    const folder = this.showFolder ? item.path.slice(0, item.path.lastIndexOf('/')) : undefined;
    return html`
        <da-file-item
          role="row"
          @checked=${(e) => this.handleItemChecked(e, item, idx)}
          @favoritechange=${(event) => this._onFavoriteChange(event, item)}
          @onstatus=${({ detail }) => this.setStatus(detail.text, detail.description, detail.type)}
          @renamecompleted=${(e) => this.handleRenameCompleted(e)}
          allowselect="${this.select ? true : nothing}"
          view="${this.view === 'card' ? 'card' : nothing}"
          ischecked="${item.isChecked ? true : nothing}"
          isfavorited="${item.isFavorited ? true : nothing}"
          rename="${item.rename ? true : nothing}"
          name="${item.name}"
          path="${item.path}"
          date="${item.lastModified}"
          ext="${item.ext}"
          editor="${this.getEditorForItem(item)}"
          .href=${item.href}
          .imagePreview=${item.imagePreview}
          .folder=${this.showFolder ? {
    path: folder,
    label: item.folderLabel ?? `/${folder.split('/').slice(3).join('/')}`,
    href: item.folderHref ?? `#${folder}`,
  } : undefined}
          idx=${idx}>
        </da-file-item>`;
  }

  getDisplayTypeLabel(label, count = 1) {
    const isOrgRoot = this.fullpath?.split('/').filter(Boolean).length === 1;
    if (isOrgRoot && label === 'Folder') return count === 1 ? 'Site' : 'Sites';
    return pluralizeTypeLabel(label, count);
  }

  renderGroupHeader(label, groupItems) {
    const collapsed = this._collapsedTypes.has(label);
    const count = groupItems.length;
    const checkedCount = groupItems.filter((item) => item.isChecked).length;
    const isGroupSelectAll = count > 0 && checkedCount === count;
    const isGroupIndeterminate = checkedCount > 0 && checkedCount < count;
    const typeLabel = this.getDisplayTypeLabel(label, count);
    return html`
      <div class="da-list-group-header ${collapsed ? 'is-collapsed' : ''}">
        ${this.select ? html`
          <label class="nx-checkbox ${isGroupIndeterminate ? 'indeterminate' : ''} ${this._bulkLoading ? 'loading' : ''}">
            <input
              type="checkbox"
              .checked="${isGroupSelectAll}"
              @click=${() => this.handleGroupCheckAll(label)}
              aria-label="Select all ${typeLabel.toLowerCase()}"
              ?disabled=${this._bulkLoading}
              aria-disabled=${this._bulkLoading ? 'true' : 'false'}>
          </label>
        ` : nothing}
        <button
          type="button"
          class="da-list-group-toggle"
          aria-expanded="${!collapsed}"
          @click=${() => this.toggleTypeGroup(label)}>
          <svg class="da-list-group-chevron" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M6 8l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"></path>
          </svg>
          <span class="da-list-group-label">${typeLabel}</span>
          <span class="da-list-group-count">${count}</span>
        </button>
      </div>`;
  }

  renderList(items) {
    const showSentinel = this._continuationToken && !this._allPagesLoaded;
    const indexByPath = new Map(this._listItems.map((item, i) => [item.path, i]));
    const groups = this.groupedItems;

    return html`
      <div class="da-item-list" part="items" role="presentation">
      ${!this.groupByType
        ? this.renderGroupItems(items, indexByPath)
        : groups.map(({ label, items: groupItems }) => html`
            ${this.renderGroupHeader(label, groupItems)}
            ${!this._collapsedTypes.has(label) ? this.renderGroupItems(groupItems, indexByPath, label) : nothing}
          `)}
        ${showSentinel ? html`<div class="da-list-sentinel" aria-hidden="true"></div>` : nothing}
      </div>
    `;
  }

  renderCheckBox() {
    return html`
      <label class="nx-checkbox ${this._bulkLoading ? 'loading' : ''} ${this._selectedItems.length > 0 && !this.isSelectAll ? 'indeterminate' : ''}" role="columnheader">
        <input type="checkbox" id="select-all" name="select-all" .checked="${this.isSelectAll}" @click="${this.handleCheckAll}" aria-label="Select all items" ?disabled=${this._bulkLoading} aria-disabled=${this._bulkLoading ? 'true' : 'false'}>
        ${this.view === 'card' ? html`<span class="da-browse-header-name">Select all</span>` : nothing}
      </label>
    `;
  }

  render() {
    const hasMorePages = this._continuationToken && !this._allPagesLoaded;
    const { filteredItems } = this;
    const showList = filteredItems?.length > 0 || hasMorePages;

    return html`
      <div class="da-browse-panel-header da-browse-table-header ${this.view === 'card' ? 'is-card' : ''}" part="header" role="row">
        <div class="da-browse-header-cell da-browse-header-cell-select" data-column="select">
          ${this.select ? this.renderCheckBox() : nothing}
        </div>
        ${this.view === 'card' && this._sort?.property
          && ['ascending', 'descending'].includes(this._sort.direction) ? html`
          <div class="da-browse-header-cell da-card-sort" role="columnheader"
            aria-sort=${this._sort.direction}>
            ${this.renderSortButton(this._sort.property)}
          </div>` : nothing}
        <div class="da-browse-header-cell da-browse-header-cell-name" data-column="name" role="columnheader" aria-sort="${this.sortDirectionFor('name')}">
          <div class="da-browse-header-container">
            ${this.renderSortButton('name')}
          </div>
        </div>
        <div class="da-browse-header-cell da-browse-header-cell-type" data-column=${this.showFolder ? 'folder' : 'type'} role="columnheader">${this.showFolder ? 'Folder' : 'Type'}</div>
        <div class="da-browse-header-cell da-browse-header-cell-modified" data-column="modified" role="columnheader" aria-sort="${this.sortDirectionFor('lastModified')}">
          <div class="da-browse-header-container">
            ${this.renderSortButton('lastModified')}
          </div>
        </div>
        <div class="da-browse-header-cell da-browse-header-cell-actions" data-column="actions" aria-hidden="true"></div>
      </div>
      ${this._sort?.property && hasMorePages ? html`
        <p class="da-list-loading" role="status">${this._sorting
    ? 'Loading remaining files. Sorted order may change as files arrive.'
    : 'Only loaded files are sorted. More files remain to be loaded.'}</p>
      ` : nothing}
      <div class="da-browse-panel ${this.view === 'card' ? 'card-view' : ''}" role="rowgroup" aria-label="File list" @dragenter=${this.drag ? this.dragenter : nothing} @dragleave=${this.drag ? this.dragleave : nothing}>
        ${showList ? this.renderList(filteredItems) : this.renderEmpty()}
        ${this.drag ? this.renderDropArea() : nothing}
      </div>
      <da-actionbar
        class="full-width"
        .canAskCoworker=${this.canAskCoworker}
        .permissions=${this._permissions}
        .canDelete=${this._canDelete}
        @clearselection=${this.handleClearSelection}
        @rename=${this.handleRename}
        @onfavorite=${this.handleFavorite}
        @onpaste=${this.handlePaste}
        @ondelete=${this.handleDelete}
        @onpreview=${this.handlePreview}
        @onpublish=${this.handlePublish}
        @onpreflight=${this.handleOpenPreflight}
        @onshare=${this.handleShare}
        .loading=${typeof this._aemActionState === 'string' ? this._aemActionState : null}
        .hidePublishConfs=${this.hidePublishConfs}
        .enforcePreflight=${this.enforcePreflight ?? false}
        .preflightEnabled=${this.preflightEnabled ?? false}
        currentPath="${this.fullpath}"
        .isHlx6=${this._isHlx6 ?? false}
        role="row"
        data-visible="${this._selectedItems?.length > 0}"></da-actionbar>
      ${this._status ? this.renderStatus() : nothing}
      ${this._aemActionState?.results ? this.renderAemResults() : nothing}
      ${this.renderConfirmDialog()}
      ${this._preflight ? this.renderPreflight() : nothing}
      ${this._dropConflicts?.length ? this.renderDropConfirm() : nothing}
      ${!this._confirm && this._itemErrors.length ? this.renderErrors() : nothing}
      ${this.renderTypesPopover()}
      `;
  }

  renderTypesPopover() {
    const labels = this.allTypeLabels;
    const allVisible = this._hiddenTypes.size === 0;

    return html`
      <nx-popover class="da-list-types-popover" role="dialog" aria-label="Show all types"
        aria-busy=${!!this._bulkLoading} @close=${this.notifyTypesFilter}>
        <h4 class="da-list-types-title">Types</h4>
        <div class="da-list-types-options">
        ${labels.map((label) => {
      const item = this._listItems.find((entry) => getTypeLabel(entry.ext) === label);
      return html`
          <label class="nx-checkbox da-list-types-row">
            <input
              type="checkbox"
              .checked=${!this._hiddenTypes.has(label)}
              ?disabled=${this._bulkLoading}
              @click=${() => this.toggleTypeVisibility(label)}>
            <svg class="da-list-type-icon" viewBox="0 0 20 20" aria-hidden="true">
              <use href="${iconPathForExt(item.ext)}#icon"></use>
            </svg>
            <span>${this.getDisplayTypeLabel(label)}</span>
          </label>
        `;
    })}
        </div>
        <hr class="menu-divider">
        <label class="nx-checkbox da-list-types-row da-list-types-select-all">
          <input
            type="checkbox"
            .checked=${allVisible}
            ?disabled=${this._bulkLoading}
            @click=${() => this.toggleAllTypesVisibility()}>
          <span>Select all</span>
        </label>
      </nx-popover>`;
  }
}

customElements.define('da-list', DaList);
