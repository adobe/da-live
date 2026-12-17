import { LitElement, html, nothing, repeat } from 'da-lit';
import { getNx2 } from '../../../scripts/utils.js';
import '../fields/button.js';

const { loadStyle } = await import(`${getNx2()}/utils/utils.js`);
await import(`${getNx2()}/blocks/shared/search/search.js`);

const style = await loadStyle(import.meta.url);

const EL_NAME = 'ew-form-schema-picker';

/** Sorts like Browse: case-insensitive, with numbers in natural order. */
const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * @typedef {object} Choice
 * @property {string} id The file name of the schema.
 * @property {string} title The title of the schema, or its file name without a title.
 * @property {boolean} sharedTitle Whether another schema has the same title.
 */

/**
 * Lists schemas by title, then by file name.
 * @param {Record<string, object>} schemas The schemas by file name.
 * @returns {Choice[]} The choices.
 */
function toChoices(schemas) {
  const choices = Object.entries(schemas ?? {})
    .map(([id, schema]) => ({
      id,
      title: schema?.title || id,
    }))
    .sort((a, b) => COLLATOR.compare(a.title, b.title) || COLLATOR.compare(a.id, b.id));
  return choices.map((choice, index) => ({
    ...choice,
    sharedTitle: [choices[index - 1], choices[index + 1]]
      .some((other) => other && !COLLATOR.compare(other.title, choice.title)),
  }));
}

/**
 * @param {number} count How many schemas there are.
 * @returns {string} The count, such as `1 schema` or `5 schemas`.
 */
const schemaCount = (count) => `${count} ${count === 1 ? 'schema' : 'schemas'}`;

/**
 * Picks the schema a new document starts with, from a list the author can search.
 * @property {Record<string, object>} schemas The site's schemas by file name.
 * @property {string} schemaEditorHref Where authors create a schema.
 * @fires schema-apply With `detail.id`, when the author creates the document with the
 *   selected schema.
 */
class SchemaPicker extends LitElement {
  static properties = {
    schemas: { attribute: false },
    schemaEditorHref: { attribute: false },

    _search: { state: true },
    _selectedId: { state: true },
  };

  /** The schemas in display order, derived when the schemas change. */
  _choices = [];

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
  }

  // New schemas keep the search, and the selection while its schema is still there.
  willUpdate(changed) {
    if (changed.has('schemas')) {
      this._choices = toChoices(this.schemas);
      if (!this.schemas?.[this._selectedId]) this._selectedId = '';
    }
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
    this.shadowRoot.querySelector('nx-search')?.focus();
  }

  _create() {
    if (!this.schemas?.[this._selectedId]) return;
    this.dispatchEvent(new CustomEvent('schema-apply', {
      detail: { id: this._selectedId },
      bubbles: true,
      composed: true,
    }));
  }

  /**
   * Announces the selection, and says so while the search hides its row.
   * @param {boolean} selectedVisible Whether the selected row is in the results.
   */
  _renderSelection(selectedVisible) {
    const selected = this._choices.find(({ id }) => id === this._selectedId);
    return html`
      <p class="ew-form-schema-selection" role="status">
        ${selected ? html`
          Selected: <strong>${selected.title}</strong>
          ${selected.sharedTitle ? html`<span class="ew-form-schema-id">${selected.id}</span>` : nothing}
          ${selectedVisible ? nothing : html`<span class="ew-form-schema-note">Not in current results.</span>`}
        ` : 'Select a schema to continue.'}
      </p>
    `;
  }

  /** @param {Choice} choice */
  _renderOption({ id, title }) {
    const selected = id === this._selectedId;
    return html`
      <label class="ew-form-schema-option" data-id=${id}>
        <input
          class="ew-form-schema-radio ew-form-visually-hidden"
          type="radio"
          name="schema"
          value=${id}
          .checked=${selected}
          @change=${() => { this._selectedId = id; }}
        >
        <span class="ew-form-schema-option-title" title=${title}>${title}</span>
        <span class="ew-form-schema-id" title=${id}>${id}</span>
      </label>
    `;
  }

  /** @param {Choice[]} choices The schemas matching the search. */
  _renderList(choices) {
    return html`
      <fieldset class="ew-form-schema-list">
        <legend class="ew-form-visually-hidden">Schemas</legend>
        ${repeat(choices, ({ id }) => id, (choice) => this._renderOption(choice))}
      </fieldset>
    `;
  }

  _renderEmpty() {
    return html`
      <div class="ew-form-schema-empty">
        <p>No schemas match your search.</p>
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
      ? this._choices.filter((choice) => [choice.id, choice.title]
        .some((text) => text.toLowerCase().includes(query)))
      : this._choices;
    const total = this._choices.length;
    const selectedVisible = results.some(({ id }) => id === this._selectedId);
    return html`
      <section class="ew-form-schema-picker" aria-labelledby="schema-heading"
        style="--ew-form-schema-rows: ${total}">
        <h2 class="ew-form-schema-heading" id="schema-heading">Choose a schema</h2>
        <div class="ew-form-schema-search-row">
          <nx-search
            class="ew-form-schema-search"
            variant="field"
            size="m"
            label="Search schemas"
            placeholder="Search schemas"
            .value=${this._search ?? ''}
            @input=${(event) => { this._search = event.currentTarget.value ?? ''; }}
            @keydown=${this._onSearchKeydown}
          ></nx-search>
          <p class="ew-form-schema-count ew-form-visually-hidden" role="status">
            ${results.length === total ? schemaCount(total) : `${results.length} of ${schemaCount(total)}`}
          </p>
        </div>
        <div class="ew-form-schema-results">
          ${results.length ? this._renderList(results) : this._renderEmpty()}
        </div>
        <div class="ew-form-schema-footer">
          ${this._renderSelection(selectedVisible)}
          <ew-form-button
            variant="accent"
            class="ew-form-schema-create"
            ?disabled=${!this.schemas?.[this._selectedId]}
            @click=${this._create}
          >Create</ew-form-button>
        </div>
        <p class="ew-form-schema-hint">
          To create a new schema, open
          <a class="ew-form-schema-text-link" href=${this.schemaEditorHref ?? nothing}
            target="_blank" rel="noopener noreferrer"
          >Schema Editor<span class="ew-form-visually-hidden"> (opens in a new tab)</span></a>.
        </p>
      </section>
    `;
  }
}

if (!customElements.get(EL_NAME)) {
  customElements.define(EL_NAME, SchemaPicker);
}
