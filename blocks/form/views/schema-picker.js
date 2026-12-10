import { LitElement, html, nothing, render, repeat } from 'da-lit';
import { getNx2 } from '../../../scripts/utils.js';
import '../fields/button.js';

const { loadStyle } = await import(`${getNx2()}/utils/utils.js`);
await import(`${getNx2()}/blocks/shared/search/search.js`);

const [toolbarStyle, style] = await Promise.all([
  loadStyle(new URL('../schema-toolbar.css', import.meta.url).href),
  loadStyle(import.meta.url),
]);

const EL_NAME = 'ew-form-schema-picker';

/** Sorts like Browse: case-insensitive, with numbers in natural order. */
const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * @typedef {object} Choice
 * @property {string} id The file name of the schema.
 * @property {string} title The title of the schema, or its file name while it loads.
 * @property {string} description The description of the schema.
 * @property {boolean} [pending] Whether the schema is still loading.
 */

/**
 * Lists schemas by title. The schemas that are still loading follow, by file name.
 * @param {Record<string, object>} schemas The schemas by file name.
 * @param {string[]} [pending] The file names of the schemas that are still loading.
 * @returns {Choice[]} The choices.
 */
function toChoices(schemas, pending = []) {
  const choices = Object.entries(schemas ?? {}).map(([id, schema]) => ({
    id,
    title: schema?.title || id,
    description: typeof schema?.description === 'string' ? schema.description : '',
  }));
  const loading = pending
    .filter((id) => !schemas?.[id])
    .sort(COLLATOR.compare)
    .map((id) => ({ id, title: id, description: '', pending: true }));
  return choices
    .sort((a, b) => COLLATOR.compare(a.title, b.title) || COLLATOR.compare(a.id, b.id))
    .concat(loading);
}

/**
 * Picks the schema a new document starts with, from a Browse-style list with search.
 * @property {Record<string, object>} schemas The site's schemas by file name.
 * @property {string[]} [pending] The file names of the schemas that are still loading. They
 *   show in the list, and can be selected once they load.
 * @property {string} schemaEditorHref Where authors create a schema.
 * @property {HTMLElement} [headerTarget] Where the toolbar renders, in the workspace header.
 *   Without it, the toolbar renders above the list.
 * @fires schema-apply With `detail.id`, when the author continues with the selected schema.
 */
class SchemaPicker extends LitElement {
  static properties = {
    schemas: { attribute: false },
    pending: { attribute: false },
    schemaEditorHref: { attribute: false },
    headerTarget: { attribute: false },

    _search: { state: true },
    _selectedId: { state: true },
  };

  /** The schemas in display order, derived when the schemas change. */
  _choices = [];

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [toolbarStyle, style];
  }

  disconnectedCallback() {
    this._clearHeader(this.headerTarget);
    super.disconnectedCallback();
  }

  // The schemas change while they load, so the search and the selection stay.
  willUpdate(changed) {
    if (changed.has('schemas') || changed.has('pending')) {
      this._choices = toChoices(this.schemas, this.pending);
      if (!this.schemas?.[this._selectedId]) this._selectedId = '';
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

  /** @param {KeyboardEvent} event The search field's `keydown`. */
  _onSearchKeydown(event) {
    if (event.key !== 'ArrowDown') return;
    const radios = [...this.shadowRoot.querySelectorAll('.ew-form-schema-radio:enabled')];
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
    if (!this.schemas?.[event.currentTarget.dataset.id]) return;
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
          Selected: <strong>${selected.title}</strong> (${selected.id})
          ${selectedVisible ? nothing : html`<span>Not in current results.</span>`}
        ` : 'Select a schema to continue.'}
      </p>
    `;
  }

  /** @param {Choice} choice */
  _renderOption({ id, title, description, pending }) {
    const selected = id === this._selectedId;
    const label = pending ? `${id}, loading` : `${title} (${id})`;
    return html`
      <label
        class="ew-form-schema-option"
        data-id=${id}
        data-selected=${selected}
        ?data-pending=${pending}
        @click=${this._onRowClick}
      >
        <input
          class="ew-form-schema-radio"
          type="radio"
          name="schema"
          value=${id}
          aria-label=${label}
          ?disabled=${pending}
          .checked=${selected}
          @change=${() => { this._selectedId = id; }}
        >
        <span class="ew-form-schema-option-text">
          ${pending
            ? html`<span class="ew-form-schema-option-title" title=${id}>${id}</span>
              <span class="ew-form-schema-option-placeholder"></span>`
            : html`<span class="ew-form-schema-option-title" title="${title} (${id})"
              >${title} <span class="ew-form-schema-option-id">(${id})</span></span>`}
          ${description ? html`<span class="ew-form-schema-option-description"
            title=${description}>${description}</span>` : nothing}
        </span>
      </label>
    `;
  }

  /** @param {Choice[]} choices The schemas matching the search. */
  _renderList(choices) {
    return html`
      <div class="ew-form-schema-list" role="radiogroup" aria-label="Schemas">
        ${repeat(choices, ({ id }) => id, (choice) => this._renderOption(choice))}
      </div>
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
        ${this._renderSelection(selectedVisible)}
        <div class="ew-form-schema-results" role="region" aria-label="Available schemas"
          aria-busy=${this.pending?.length ? 'true' : 'false'} tabindex="0">
          ${results.length ? this._renderList(results) : this._renderEmpty()}
        </div>
      </section>
    `;
  }
}

if (!customElements.get(EL_NAME)) {
  customElements.define(EL_NAME, SchemaPicker);
}
