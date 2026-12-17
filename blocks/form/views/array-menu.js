import { LitElement, html, nothing } from 'da-lit';
import { getNx2 } from '../../../scripts/utils.js';
import { icon } from '../icons.js';

const nx2 = getNx2();
const [{ loadStyle }] = await Promise.all([
  import(`${nx2}/utils/utils.js`),
  // Define `nx-dialog`.
  import(`${nx2}/blocks/shared/dialog/dialog.js`),
]);

const [style, formStyle] = await Promise.all([
  loadStyle(import.meta.url),
  loadStyle(`${nx2}/styles/form.css`),
]);

const EL_NAME = 'ew-form-array-menu';

class ArrayMenu extends LitElement {
  static properties = {
    pointer: { attribute: false },
    index: { attribute: false },
    pointers: { attribute: false },
    readonly: { attribute: false },
    itemCount: { attribute: false },
    minItems: { attribute: false },
    maxItems: { attribute: false },
    required: { attribute: false },
    active: { attribute: false },
    open: { attribute: false },
    _confirmingRemove: { state: true },
  };

  constructor() {
    super();
    this.active = false;
    this.open = false;
    this.required = false;
    this._confirmingRemove = false;
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [formStyle, style];
  }

  _count() {
    return this.itemCount ?? (this.pointers?.length ?? 0);
  }

  _canInsert() {
    if (this.readonly) return false;
    return this.maxItems === undefined || this._count() < this.maxItems;
  }

  _canReorder() {
    if (this.readonly) return false;
    return this._count() > 1;
  }

  _canRemove() {
    if (this.readonly) return false;
    // No minItems floor — mirrors the SDK's canRemove: below-min is flagged by
    // validation, not blocked. Keep in sync with the SDK guard.
    return this._count() > 0;
  }

  _emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, {
      detail,
      bubbles: true,
      composed: true,
    }));
  }

  _toggle(e) {
    e.stopPropagation();
    this._emit('array-menu-toggle', { pointer: this.pointer });
  }

  _insert(e) {
    e.stopPropagation();
    if (!this._canInsert()) return;
    this._emit('array-insert', { pointer: this.pointer });
  }

  _startReorder(e) {
    e.stopPropagation();
    if (!this._canReorder()) return;
    this._emit('array-reorder-start', { pointer: this.pointer, index: this.index ?? 0 });
  }

  _remove(e) {
    e.stopPropagation();
    if (!this._canRemove()) return;
    // The dropdown is open, so this closes it. The dialog does not need it.
    this._emit('array-menu-toggle', { pointer: this.pointer });
    this._confirmingRemove = true;
  }

  _closeRemoveDialog() {
    this.shadowRoot.querySelector('.remove-dialog')?.close();
  }

  _onRemoveDialogClose() {
    this._confirmingRemove = false;
    this.shadowRoot.querySelector('.menu-trigger')?.focus();
  }

  _confirmRemove() {
    this._closeRemoveDialog();
    this._emit('array-remove', { pointer: this.pointer });
  }

  _renderRemoveDialog() {
    if (!this._confirmingRemove) return nothing;
    return html`
      <nx-dialog class="remove-dialog" title="Remove item?"
        @close=${this._onRemoveDialogClose}>
        <p>The item will be removed from the form.</p>
        <button slot="actions" type="button" class="nx-form-btn-secondary" autofocus
          @click=${this._closeRemoveDialog}>Cancel</button>
        <button slot="actions" type="button" class="remove-confirm nx-form-btn-primary"
          @click=${this._confirmRemove}>Remove</button>
      </nx-dialog>
    `;
  }

  render() {
    const canInsert = this._canInsert();
    const canReorder = this._canReorder();
    const canRemove = this._canRemove();

    return html`
      <div class="array-item-menu ${this.open ? 'open' : ''}">
        <button
          type="button"
          class="menu-trigger ${this.active ? 'active' : ''}"
          title="Item actions"
          aria-label="Item actions"
          aria-expanded=${this.open ? 'true' : 'false'}
          aria-haspopup="menu"
          @click=${this._toggle}
        >
          ${icon('settingsEdit')}
        </button>
        ${this.open ? html`
          <div class="menu-dropdown" role="menu">
            <button
              type="button"
              class="menu-item"
              role="menuitem"
              ?disabled=${!canInsert}
              @click=${this._insert}
            >
              ${icon('add', 'insert-icon')}
              Insert before
            </button>
            <button
              type="button"
              class="menu-item"
              role="menuitem"
              ?disabled=${!canReorder}
              @click=${this._startReorder}
            >
              ${icon('reorder')}
              Reorder
            </button>
            <button
              type="button"
              class="menu-item"
              role="menuitem"
              ?disabled=${!canRemove}
              @click=${this._remove}
            >
              ${icon('remove')}
              Remove
            </button>
          </div>
        ` : nothing}
        ${this._renderRemoveDialog()}
      </div>
    `;
  }
}

if (!customElements.get(EL_NAME)) {
  customElements.define(EL_NAME, ArrayMenu);
}
