import { LitElement, html, nothing, render, repeat } from 'da-lit';
import { getNx2 } from '../../../scripts/utils.js';
import '../fields/button.js';

const { loadStyle } = await import(`${getNx2()}/utils/utils.js`);
await import(`${getNx2()}/blocks/shared/search/search.js`);

const [tableStyle, toolbarStyle, style] = await Promise.all([
  loadStyle(new URL('./schema-table.css', import.meta.url).href),
  loadStyle(new URL('../schema-toolbar.css', import.meta.url).href),
  loadStyle(import.meta.url),
]);

const EL_NAME = 'ew-form-schema-picker';

/** Sorts like Browse: case-insensitive, with numbers in natural order. */
const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Browsers without invoker commands sort from the header button's click instead. */
const SUPPORTS_COMMANDS = 'commandForElement' in HTMLButtonElement.prototype;

const DEFAULT_SORT = { column: 'title', direction: 'ascending' };

const SORT_OPTIONS = [
  ['title:ascending', 'Title (A to Z)'],
  ['title:descending', 'Title (Z to A)'],
  ['id:ascending', 'Name (A to Z)'],
  ['id:descending', 'Name (Z to A)'],
];

/**
 * Lists schemas in the given order, marking duplicate titles so their file names show.
 * @param {Record<string, object>} schemas The schemas by file name.
 * @param {{ column: 'title'|'id', direction: 'ascending'|'descending' }} sort The order.
 * @returns {{ id: string, title: string, description: string, showId: boolean }[]} The choices.
 */
function toChoices(schemas, { column, direction }) {
  const factor = direction === 'ascending' ? 1 : -1;
  const choices = Object.entries(schemas ?? {}).map(([id, schema]) => ({
    id,
    title: schema?.title || id,
    description: typeof schema?.description === 'string' ? schema.description : '',
  }));
  const titleKey = ({ title }) => title.trim().toLowerCase();
  const titleCounts = new Map();
  choices.forEach((choice) => {
    titleCounts.set(titleKey(choice), (titleCounts.get(titleKey(choice)) ?? 0) + 1);
  });
  return choices
    .sort((a, b) => factor
      * (COLLATOR.compare(a[column], b[column]) || COLLATOR.compare(a.id, b.id)))
    .map((choice) => ({ ...choice, showId: titleCounts.get(titleKey(choice)) > 1 }));
}

/**
 * Picks the schema a new document starts with, in a Browse-style table with search and
 * sorting.
 * @property {Record<string, object>} schemas The site's schemas by file name.
 * @property {string} schemaEditorHref Where authors create a schema.
 * @property {HTMLElement} [headerTarget] Where the toolbar renders, in the workspace header.
 *   Without it, the toolbar renders above the table.
 * @fires schema-apply With `detail.id`, when the author continues with the selected schema.
 */
class SchemaPicker extends LitElement {
  static properties = {
    schemas: { attribute: false },
    schemaEditorHref: { attribute: false },
    headerTarget: { attribute: false },

    _search: { state: true },
    _sort: { state: true },
    _selectedId: { state: true },
  };

  /** The schemas in display order, derived when the schemas or the order change. */
  _choices = [];

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [tableStyle, toolbarStyle, style];
  }

  disconnectedCallback() {
    this._clearHeader(this.headerTarget);
    super.disconnectedCallback();
  }

  willUpdate(changed) {
    if (changed.has('schemas')) {
      this._search = '';
      this._sort = undefined;
      this._selectedId = '';
    }
    if (changed.has('schemas') || changed.has('_sort')) {
      this._choices = toChoices(this.schemas, this._sort ?? DEFAULT_SORT);
    }
  }

  updated(changed) {
    const previousHeader = changed.get('headerTarget');
    if (previousHeader && previousHeader !== this.headerTarget) {
      this._clearHeader(previousHeader);
    }
    if (this.headerTarget) {
      render(this._renderToolbar(), this.headerTarget);
      this.headerTarget.hidden = false;
    }
  }

  /** @param {HTMLElement} [target] A header the toolbar rendered into. */
  _clearHeader(target) {
    if (!target) return;
    render(nothing, target);
    target.hidden = true;
  }

  /**
   * Sorts by a column, toggling its direction or starting a new column ascending.
   * @param {'title'|'id'} column The displayed title or the schema file name.
   * @param {'ascending'|'descending'} [direction] An explicit direction.
   */
  _sortBy(column, direction) {
    const current = this._sort ?? DEFAULT_SORT;
    const toggled = current.column === column && current.direction === 'ascending'
      ? 'descending'
      : 'ascending';
    this._sort = { column, direction: direction ?? toggled };
  }

  /** @param {CommandEvent} event A command from a sortable column header. */
  _onSortCommand(event) {
    if (event.command === '--sort') this._sortBy(event.source.dataset.column);
  }

  /** @param {Event} event The narrow view's sort select `change`. */
  _onSortSelectChange(event) {
    const [column, direction] = event.currentTarget.value.split(':');
    this._sortBy(column, direction);
  }

  /** @param {KeyboardEvent} event The search field's `keydown`. */
  _onSearchKeydown(event) {
    if (event.key !== 'ArrowDown') return;
    const radios = [...this.shadowRoot.querySelectorAll('.ew-form-schema-radio')];
    if (!radios.length) return;
    event.preventDefault();
    (radios.find((radio) => radio.checked) ?? radios[0]).focus();
  }

  async _clearSearch() {
    this._search = '';
    await this.updateComplete;
    (this.headerTarget ?? this.shadowRoot).querySelector('nx-search')?.focus();
  }

  /** @param {MouseEvent} event A click anywhere in a schema row. */
  _onRowClick(event) {
    this._selectedId = event.currentTarget.dataset.id;
    event.currentTarget.querySelector('input').focus();
  }

  _continue() {
    if (!this.schemas?.[this._selectedId]) return;
    this.dispatchEvent(new CustomEvent('schema-apply', {
      detail: { id: this._selectedId },
      bubbles: true,
      composed: true,
    }));
  }

  // The toolbar may render into a header outside this element, where Lit binds event
  // listeners to whichever host first rendered there. Arrow functions keep `this` right.
  _renderToolbar() {
    return html`
      <div class="ew-form-schema-toolbar">
        <h2 class="ew-form-schema-heading" title="Select schema"
          ><span class="ew-form-schema-heading-prefix">Select </span>schema</h2>
        <nx-search
          class="ew-form-schema-search"
          variant="field"
          size="m"
          label="Search schemas"
          placeholder="Search schemas"
          .value=${this._search ?? ''}
          @input=${(event) => { this._search = event.currentTarget.value ?? ''; }}
          @keydown=${(event) => this._onSearchKeydown(event)}
        ></nx-search>
        <ew-form-button
          variant="accent"
          class="ew-form-schema-start"
          ?disabled=${!this.schemas?.[this._selectedId]}
          @click=${() => this._continue()}
        >Continue</ew-form-button>
      </div>
    `;
  }

  _renderSortSelect() {
    const { column, direction } = this._sort ?? DEFAULT_SORT;
    return html`
      <label class="ew-form-schema-sort">
        Sort by
        <select .value=${`${column}:${direction}`} @change=${this._onSortSelectChange}>
          ${SORT_OPTIONS.map(([value, label]) => html`<option value=${value}>${label}</option>`)}
        </select>
      </label>
      <p class="ew-form-visually-hidden ew-form-schema-sort-status" role="status">
        ${this._sort ? `Sorted by ${column === 'id' ? 'name' : 'title'}, ${direction}.` : ''}
      </p>
    `;
  }

  /**
   * Announces the selection, and shows it while the search hides its row.
   * @param {boolean} selectedVisible Whether the selected row is in the results.
   */
  _renderSelection(selectedVisible) {
    const selected = this._choices.find(({ id }) => id === this._selectedId);
    const hidden = !selected || selectedVisible;
    return html`
      <p class="ew-form-schema-selection ${hidden ? 'ew-form-visually-hidden' : ''}" role="status">
        ${selected ? html`
          Selected: <strong>${selected.title}</strong>
          ${selected.showId ? html`(${selected.id})` : nothing}
          ${selectedVisible ? nothing : html`<span>Not in current results.</span>`}
        ` : 'Select a schema to continue.'}
      </p>
    `;
  }

  /**
   * A sortable heading with the same button and icons as Browse.
   * @param {'title'|'id'} column The sort column.
   * @param {string} label The visible heading.
   */
  _renderColumnHeader(column, label) {
    const { column: active, direction } = this._sort ?? DEFAULT_SORT;
    return html`
      <th
        class="da-browse-header-cell"
        scope="col"
        role="columnheader"
        aria-sort=${active === column ? direction : nothing}
      >
        <button
          type="button"
          class="da-browse-header-name"
          data-column=${column}
          aria-description="Sortable"
          commandfor="schema-table"
          command="--sort"
          @click=${SUPPORTS_COMMANDS ? nothing : () => this._sortBy(column)}
        >
          ${label}
          <svg class="da-browse-sort-icon" viewBox="0 0 20 20" aria-hidden="true">
            <use class="ascending" href="/img/icons/s2-icon-sortup-20-n.svg#icon"></use>
            <use class="descending" href="/img/icons/s2-icon-sortdown-20-n.svg#icon"></use>
          </svg>
        </button>
      </th>
    `;
  }

  /** @param {{ id: string, title: string, description: string, showId: boolean }} choice */
  _renderRow({ id, title, description, showId }) {
    const selected = id === this._selectedId;
    return html`
      <tr
        class="da-item-list-item-inner ew-form-schema-option"
        role="row"
        data-id=${id}
        data-selected=${selected}
        @click=${this._onRowClick}
      >
        <td class="ew-form-schema-select-cell" role="cell">
          <input
            class="ew-form-schema-radio"
            type="radio"
            name="schema"
            value=${id}
            aria-label=${showId ? `Select ${title} (${id})` : `Select ${title}`}
            .checked=${selected}
            @change=${() => { this._selectedId = id; }}
          >
        </td>
        <th class="ew-form-schema-title-cell" scope="row" role="rowheader">
          <span class="da-item-list-item-name-text ew-form-schema-option-title"
            title=${title}>${title}</span>
        </th>
        <td class="ew-form-schema-name-cell" role="cell">
          <span class="da-item-list-item-name-text da-item-list-item-meta ew-form-schema-option-id"
            title=${id}>${id}</span>
        </td>
        <td class="ew-form-schema-description-cell" role="cell">
          <span class="da-item-list-item-name-text da-item-list-item-meta ew-form-schema-option-description"
            title=${description}>${description}</span>
        </td>
      </tr>
    `;
  }

  /** @param {object[]} choices The schemas matching the search. */
  _renderTable(choices) {
    return html`
      <table
        id="schema-table"
        class="ew-form-schema-table"
        role="table"
        aria-label="Schemas"
        @command=${this._onSortCommand}
      >
        <thead role="rowgroup">
          <tr class="da-browse-table-header" role="row">
            <th class="da-browse-header-cell" scope="col" role="columnheader">
              <span class="ew-form-visually-hidden">Select</span>
            </th>
            ${this._renderColumnHeader('title', 'Title')}
            ${this._renderColumnHeader('id', 'Name')}
            <th class="da-browse-header-cell" scope="col" role="columnheader">Description</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          ${repeat(choices, ({ id }) => id, (choice) => this._renderRow(choice))}
        </tbody>
      </table>
    `;
  }

  _renderEmpty() {
    return html`
      <div class="ew-form-schema-empty">
        <p role="status">No schemas match your search.</p>
        <ew-form-button
          variant="secondary"
          class="ew-form-schema-clear"
          @click=${this._clearSearch}
        >Clear search</ew-form-button>
      </div>
    `;
  }

  render() {
    const query = (this._search ?? '').trim().toLowerCase();
    const results = query
      ? this._choices.filter(({ id, title, description }) => [id, title, description]
        .some((text) => text.toLowerCase().includes(query)))
      : this._choices;
    const selectedVisible = results.some(({ id }) => id === this._selectedId);
    return html`
      <section class="ew-form-schema-browser">
        ${this.headerTarget ? nothing : this._renderToolbar()}
        <p class="ew-form-schema-intro">
          Select the schema that defines this document's structure. To add a schema, use
          <a class="ew-form-schema-text-link" href=${this.schemaEditorHref ?? nothing}
            target="_blank" rel="noopener noreferrer"
          >Schema Editor<span class="ew-form-visually-hidden"> (opens in a new tab)</span></a>.
        </p>
        ${this._renderSortSelect()}
        ${this._renderSelection(selectedVisible)}
        <div class="ew-form-schema-results" role="region" aria-label="Available schemas" tabindex="0">
          ${results.length ? this._renderTable(results) : this._renderEmpty()}
        </div>
      </section>
    `;
  }
}

if (!customElements.get(EL_NAME)) {
  customElements.define(EL_NAME, SchemaPicker);
}
