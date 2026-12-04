import { LitElement, html, nothing } from 'da-lit';
import { getNx2 } from '../../../scripts/utils.js';
import { icon } from '../icons.js';

const nx2 = getNx2();
const [{ loadStyle }] = await Promise.all([
  import(`${nx2}/utils/utils.js`),
  // Defines `nx-dialog`, which confirms the removal.
  import(`${nx2}/blocks/shared/dialog/dialog.js`),
]);

/** The stylesheets of the menu: its own and the nx form buttons of the dialog. */
const [style, formStyle] = await Promise.all([
  loadStyle(import.meta.url),
  loadStyle(`${nx2}/styles/form.css`),
]);

/** The tag name the menu is registered as. */
const ELEMENT_NAME = 'ew-form-array-menu';

/** The text of the menu and the removal dialog. */
const LABELS = {
  trigger: 'Item actions',
  addAbove: 'Add above',
  addBelow: 'Add below',
  moveUp: 'Move up',
  moveDown: 'Move down',
  remove: 'Remove',
  cancel: 'Cancel',
  removeTitle: 'Remove item?',
  removeBody: 'The item will be removed from this list.',
};

/** The actions of the menu, in menu order. */
export const ACTIONS = Object.freeze({
  ADD_ABOVE: 'add-above',
  ADD_BELOW: 'add-below',
  MOVE_UP: 'move-up',
  MOVE_DOWN: 'move-down',
  REMOVE: 'remove',
});

/**
 * The menu of an array item. A gear button opens a menu below it that adds an item above or
 * below, moves the item one position, or removes it after a confirmation dialog. The editor
 * owns the open state and applies the changes.
 * @property {string} pointer The JSON pointer of the item.
 * @property {number} index The position of the item.
 * @property {number} itemCount The number of items in the array.
 * @property {number} [maxItems] The most items the array allows.
 * @property {boolean} readonly Whether the array is read-only.
 * @property {boolean} open Whether the menu is open.
 * @property {string} [label] The name of the item, such as `#2 Photo`.
 * @fires array-menu-toggle When the author opens or closes the menu.
 * @fires array-insert When the author adds an item above or below.
 * @fires array-move When the author moves the item up or down.
 * @fires array-remove When the author confirms the removal.
 */
class ArrayMenu extends LitElement {
  static properties = {
    pointer: { attribute: false },
    index: { attribute: false },
    itemCount: { attribute: false },
    maxItems: { attribute: false },
    readonly: { attribute: false },
    open: { attribute: false },
    label: { attribute: false },
    _confirmingRemove: { state: true },
    _openAbove: { state: true },
  };

  constructor() {
    super();
    this.index = 0;
    this.itemCount = 0;
    this.readonly = false;
    this.open = false;
    this._confirmingRemove = false;
    this._openAbove = false;
    /** Whether the menu was opened with the keyboard, so the focus goes into it. */
    this._focusOnOpen = false;
    /** Whether the author confirmed the removal in the dialog. */
    this._removeConfirmed = false;
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [formStyle, style];
  }

  /**
   * Opens the menu above the gear when it does not fit below, and returns the focus to the
   * gear when the menu closes with the focus inside it.
   * @param {Map<string, unknown>} changedProperties The properties that changed.
   */
  updated(changedProperties) {
    if (!changedProperties.has('open')) {
      return;
    }
    if (this.open) {
      this._placeMenu();
      if (this._focusOnOpen) {
        this._focusOnOpen = false;
        this.focusAction();
      }
      return;
    }
    if (changedProperties.get('open') && this.shadowRoot.activeElement?.matches('.menu-item')) {
      this._trigger()?.focus();
    }
  }

  /** Opens the menu above the gear when the space below it is too small. */
  _placeMenu() {
    const menu = this.shadowRoot.querySelector('.menu-dropdown');
    if (!menu) {
      return;
    }
    const triggerBottom = this._trigger().getBoundingClientRect().bottom;
    this._openAbove = triggerBottom + menu.offsetHeight > window.innerHeight;
  }

  /** @returns {HTMLButtonElement|null} The gear button. */
  _trigger() {
    return this.shadowRoot.querySelector('.menu-trigger');
  }

  /**
   * Moves the focus to the gear without scrolling, so the caller controls the scroll.
   * The editor calls this after a move.
   */
  async focusTrigger() {
    await this.updateComplete;
    this._trigger()?.focus({ preventScroll: true });
  }

  /**
   * Moves the focus to an action of the open menu, or to its first enabled action when the
   * action is disabled.
   * @param {string} [action] The action, see `ACTIONS`.
   */
  async focusAction(action) {
    await this.updateComplete;
    const items = [...this.shadowRoot.querySelectorAll('.menu-item:not(:disabled)')];
    (items.find((item) => item.dataset.action === action) ?? items[0])?.focus();
  }

  /** @returns {boolean} Whether an item can be added to the array. */
  _canInsert() {
    if (this.readonly) {
      return false;
    }
    return this.maxItems === undefined || this.itemCount < this.maxItems;
  }

  /**
   * No minItems floor: it mirrors the SDK's canRemove, where below-min is flagged by
   * validation, not blocked. Keep in sync with the SDK guard.
   * @returns {boolean} Whether the item can be removed.
   */
  _canRemove() {
    return !this.readonly && this.itemCount > 0;
  }

  /**
   * Lists the actions of the menu and whether each one is available.
   * @returns {{ action: string, label: string, icon: string, enabled: boolean }[]} The
   *   actions, in menu order.
   */
  _actions() {
    const canInsert = this._canInsert();
    const canMove = !this.readonly;
    return [
      { action: ACTIONS.ADD_ABOVE, label: LABELS.addAbove, icon: 'add', enabled: canInsert },
      { action: ACTIONS.ADD_BELOW, label: LABELS.addBelow, icon: 'add', enabled: canInsert },
      { action: ACTIONS.MOVE_UP, label: LABELS.moveUp, icon: 'chevronUp', enabled: canMove && this.index > 0 },
      {
        action: ACTIONS.MOVE_DOWN,
        label: LABELS.moveDown,
        icon: 'chevronDown',
        enabled: canMove && this.index < this.itemCount - 1,
      },
    ];
  }

  _emit(type, detail = {}) {
    this.dispatchEvent(new CustomEvent(type, {
      detail: { pointer: this.pointer, index: this.index, ...detail },
      bubbles: true,
      composed: true,
    }));
  }

  _toggle(event) {
    event.stopPropagation();
    // A keyboard select (`detail` 0) moves the focus into the menu once it opens.
    this._focusOnOpen = !this.open && event.detail === 0;
    this._emit('array-menu-toggle');
  }

  /**
   * Runs an action of the menu.
   * @param {Event} event The action's `click` event.
   * @param {string} action The action, see `ACTIONS`.
   */
  _run(event, action) {
    event.stopPropagation();
    if (action === ACTIONS.ADD_ABOVE || action === ACTIONS.ADD_BELOW) {
      this._emit('array-insert', { position: action === ACTIONS.ADD_ABOVE ? 'before' : 'after' });
    } else if (action === ACTIONS.MOVE_UP || action === ACTIONS.MOVE_DOWN) {
      this._emit('array-move', { offset: action === ACTIONS.MOVE_UP ? -1 : 1 });
    }
  }

  /** Asks the author to confirm the removal. */
  _openRemoveDialog(event) {
    event.stopPropagation();
    if (this._canRemove()) {
      this._confirmingRemove = true;
    }
  }

  /** Closes the removal dialog. */
  _closeRemoveDialog() {
    this.shadowRoot.querySelector('.array-remove-dialog')?.close();
  }

  /** Removes the item and closes the dialog. */
  _confirmRemove() {
    this._removeConfirmed = true;
    this._closeRemoveDialog();
  }

  /**
   * Ends the confirmation. A confirmed removal goes to the editor. A cancelled one closes
   * the menu and returns the focus to the gear.
   */
  _onRemoveDialogClose() {
    this._confirmingRemove = false;
    if (this._removeConfirmed) {
      this._removeConfirmed = false;
      this._emit('array-remove');
      return;
    }
    if (this.open) {
      this._emit('array-menu-toggle');
    }
    this._trigger()?.focus();
  }

  /**
   * Moves the focus between the enabled actions with the arrow, Home and End keys.
   * @param {KeyboardEvent} event The menu's `keydown` event.
   */
  _onMenuKeydown(event) {
    const items = [...this.shadowRoot.querySelectorAll('.menu-item:not(:disabled)')];
    const current = items.indexOf(this.shadowRoot.activeElement);
    const next = {
      ArrowDown: items[(current + 1) % items.length],
      ArrowUp: items[(current - 1 + items.length) % items.length],
      Home: items[0],
      End: items[items.length - 1],
    }[event.key];
    if (next) {
      event.preventDefault();
      next.focus();
    }
  }

  _renderRemoveDialog() {
    if (!this._confirmingRemove) {
      return nothing;
    }
    return html`
      <nx-dialog class="array-remove-dialog" title=${LABELS.removeTitle}
        @close=${this._onRemoveDialogClose}>
        <p>${LABELS.removeBody}</p>
        <button slot="actions" type="button" class="nx-form-btn-secondary" autofocus
          @click=${this._closeRemoveDialog}>${LABELS.cancel}</button>
        <button slot="actions" type="button" class="array-remove-confirm nx-form-btn-primary"
          @click=${this._confirmRemove}>${LABELS.remove}</button>
      </nx-dialog>
    `;
  }

  _renderMenu() {
    if (!this.open || this._confirmingRemove) {
      return nothing;
    }
    return html`
      <div class="menu-dropdown ${this._openAbove ? 'above' : ''}" role="menu"
        aria-label=${this.label ? `${LABELS.trigger}: ${this.label}` : LABELS.trigger}
        @keydown=${this._onMenuKeydown}>
        ${this._actions().map((item) => html`
          <button type="button" class="menu-item" role="menuitem" data-action=${item.action}
            ?disabled=${!item.enabled} @click=${(event) => this._run(event, item.action)}>
            ${icon(item.icon)}<span>${item.label}</span>
          </button>
        `)}
        <div class="menu-divider" role="separator"></div>
        <button type="button" class="menu-item" role="menuitem"
          data-action=${ACTIONS.REMOVE} ?disabled=${!this._canRemove()}
          @click=${this._openRemoveDialog}>
          ${icon('remove')}<span>${LABELS.remove}</span>
        </button>
      </div>
    `;
  }

  render() {
    return html`
      <div class="array-item-menu">
        <button
          type="button"
          class="menu-trigger"
          title=${LABELS.trigger}
          aria-label=${this.label ? `${LABELS.trigger}: ${this.label}` : LABELS.trigger}
          aria-expanded=${this.open ? 'true' : 'false'}
          aria-haspopup="menu"
          @click=${this._toggle}
        >${icon('settings')}</button>
        ${this._renderMenu()}
      </div>
      ${this._renderRemoveDialog()}
    `;
  }
}

if (!customElements.get(ELEMENT_NAME)) {
  customElements.define(ELEMENT_NAME, ArrayMenu);
}
