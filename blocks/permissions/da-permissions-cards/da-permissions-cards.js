import { LitElement, html, nothing } from 'da-lit';
import { getNx, getNx2 } from '../../../scripts/utils.js';
import getSheet from '../../shared/sheet.js';
import { INHERITED_KEY, LEVEL_LABEL } from '../utils.js';

await import(`${getNx()}/blocks/shared/pills/pills.js`);
await import(`${getNx2()}/blocks/shared/popover/popover.js`);

const { loadStyle } = await import(`${getNx()}/utils/utils.js`);

const [form, buttons, style] = await Promise.all([
  getSheet(`${getNx2()}/styles/form.css`),
  getSheet(`${getNx2()}/styles/buttons.css`),
  loadStyle(import.meta.url),
]);

const CLOSE_ICON_SRC = '/img/icons/s2-icon-close-20-n.svg';
const DELETE_ICON_SRC = '/img/icons/s2-icon-delete-20-n.svg';
const COMMENT_ICON_SRC = '/img/icons/s2-icon-commenttext-20-n.svg';

const SECTION_LABEL = {
  config: (name) => `Configuration Permissions for: ${name}`,
  content: (name) => `Content Permissions for: ${name}`,
  paths: () => 'Path Permissions',
};

// The section heading already names config/content scopes; only these need a card title.
const TITLED_KINDS = ['folder', 'page', 'other'];

class DaPermissionsCards extends LitElement {
  static properties = {
    slots: { attribute: false },
    org: { type: String },
    scopeName: { type: String },
    canAdd: { type: Boolean },
    editable: { type: Boolean },
    busy: { type: Boolean },
    adding: { attribute: false },
    _comment: { state: true },
  };

  constructor() {
    super();
    this.slots = [];
    this.org = '';
    this.scopeName = '';
    this.canAdd = false;
    this.editable = false;
    this.busy = false;
    this.adding = null;
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [form, buttons, style];
  }

  disconnectedCallback() {
    this._closeComment();
    super.disconnectedCallback();
  }

  willUpdate(changed) {
    if (['slots', 'org', 'scopeName'].some((key) => changed.has(key))) this._closeComment();
  }

  updated(changed) {
    if (changed.has('adding') && this.adding) {
      this.shadowRoot.querySelector('.row-add-input')?.focus();
    }
  }

  _emit(name, detail = null) {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }

  _onAddKeydown(e, path, level) {
    if (e.key === 'Enter') {
      e.preventDefault();
      const value = e.target.value.trim();
      if (!value) return;
      this._emit('permissions-add', { path, level, value });
    } else if (e.key === 'Escape') {
      e.preventDefault();
      this._emit('permissions-add-cancel');
    }
  }

  _renderAddInput(path, level, label) {
    // preventDefault on the X's mousedown keeps focus in the input, so the input's blur
    // doesn't cancel first and swallow the click.
    return html`
      <div class="row-add-field">
        <input
          type="text"
          class="row-add-input nx-input"
          placeholder="Email or IMS group ID, then press Enter"
          aria-label="Add to ${label} ${LEVEL_LABEL[level]}"
          @keydown=${(e) => this._onAddKeydown(e, path, level)}
          @blur=${() => this._emit('permissions-add-cancel')}
        >
        <button
          type="button"
          class="row-add-cancel nx-action-btn-icon"
          aria-label="Cancel adding to ${label} ${LEVEL_LABEL[level]}"
          @mousedown=${(e) => e.preventDefault()}
          @click=${() => this._emit('permissions-add-cancel')}
        >
          <svg aria-hidden="true" viewBox="0 0 20 20"><use href="${CLOSE_ICON_SRC}#icon"></use></svg>
        </button>
      </div>`;
  }

  _renderAddButton(slot, level, isAdding) {
    // Stays in place (disabled) while the field is open, so the members column keeps its width.
    return html`
      <button
        type="button"
        class="row-add nx-form-btn-secondary"
        aria-label="Add to ${slot.label} ${LEVEL_LABEL[level]}"
        ?disabled=${this.busy || isAdding}
        @click=${() => this._emit('permissions-add-open', { path: slot.path, level })}
      >Add</button>`;
  }

  get _commentPopover() {
    return this.shadowRoot.querySelector('#permission-comment');
  }

  _closeComment(restoreFocus = false) {
    const trigger = this._comment?.trigger;
    this._comment = null;
    this._commentPopover?.close();
    if (restoreFocus && trigger?.isConnected) trigger.focus({ preventScroll: true });
  }

  async _toggleComment(e, slot, key, index) {
    const trigger = e.currentTarget;
    if (this._comment?.trigger === trigger) {
      this._closeComment(true);
      return;
    }
    const active = {
      trigger,
      path: slot.path,
      key,
      index,
      label: slot[key][index],
      text: slot.comments[key][index].trim(),
    };
    this._comment = active;
    await this.updateComplete;
    if (this._comment !== active || !this.isConnected) return;
    const popover = this._commentPopover;
    popover.show({ anchor: trigger, placement: 'auto' });
    await popover.updateComplete;
    await new Promise(requestAnimationFrame);
    if (this._comment === active && popover.open) popover.focus({ preventScroll: true });
  }

  _onCommentKeydown(e) {
    if (e.key === 'Escape' || (e.key === 'Tab' && e.shiftKey)) {
      e.preventDefault();
      e.stopPropagation();
      this._closeComment(true);
    }
  }

  _onCommentFocusOut(e) {
    if (!e.currentTarget.contains(e.relatedTarget) && e.relatedTarget !== this._comment?.trigger) {
      this._closeComment();
    }
  }

  _renderComments(slot, key) {
    return slot[key].map((who, index) => {
      if (!slot.comments?.[key]?.[index]?.trim()) return nothing;
      const expanded = this._comment?.path === slot.path && this._comment?.key === key
        && this._comment?.index === index;
      return html`<button
        slot="item-${index}"
        class="permission-comment"
        type="button"
        aria-label="Show comment for ${who}"
        aria-haspopup="dialog"
        aria-expanded=${expanded ? 'true' : 'false'}
        aria-controls="permission-comment"
        @click=${(e) => this._toggleComment(e, slot, key, index)}
      ><svg viewBox="0 0 20 20" aria-hidden="true"><use href="${COMMENT_ICON_SRC}#icon"></use></svg></button>`;
    });
  }

  _renderCommentPopover() {
    return html`<nx-popover
      id="permission-comment"
      role="dialog"
      tabindex="-1"
      aria-label="Comment for ${this._comment?.label || ''}"
      aria-describedby="permission-comment-text"
      @close=${() => { this._comment = null; }}
      @keydown=${this._onCommentKeydown}
      @focusout=${this._onCommentFocusOut}
    >
      <p id="permission-comment-text">${this._comment?.text}</p>
      <button type="button" class="comment-close" aria-label="Close comment" @click=${() => this._closeComment(true)}>Close</button>
    </nx-popover>`;
  }

  _renderLevelRow(slot, level) {
    const direct = slot[level];
    const inherited = slot[INHERITED_KEY[level]];
    const total = direct.length + inherited.length;
    // `hidden` is only set while a member filter is active; rows without matches drop out then.
    const hidden = slot.hidden?.[level];
    if (total === 0 && (level === 'none' || slot.hidden)) return nothing;
    const isAdding = this.adding?.path === slot.path && this.adding?.level === level;
    const removable = this.editable && !this.busy;
    const levelLabel = LEVEL_LABEL[level];
    const directLabel = `${slot.label} ${levelLabel}`;
    const inheritedLabel = `${directLabel} inherited from ${this.org}`;

    return html`
      <div class="level-row" data-level=${level}>
        <span class="level-label">${levelLabel.toUpperCase()}</span>
        <div class="row-members ${(direct.length && inherited.length) || isAdding ? 'stacked' : ''}">
          ${total === 0 ? html`<span class="row-empty">No one</span>` : nothing}
          ${direct.length ? html`
            <nx-pills
              size="m"
              class="direct-pills"
              .label=${directLabel}
              .items=${direct.map((who) => ({ id: who, label: who, removable }))}
              @nx-pill-remove=${(e) => this._emit('permissions-remove', { path: slot.path, level, who: e.detail.id })}
            >${this._renderComments(slot, level)}</nx-pills>
          ` : nothing}
          ${inherited.length ? html`
            <div class="inherited-group">
              <span class="from-label">Inherited from ${this.org}:</span>
              <nx-pills
                size="m"
                class="inherited-pills"
                .label=${inheritedLabel}
                .items=${inherited.map((who) => ({ id: who, label: who, removable: false }))}
              >${this._renderComments(slot, INHERITED_KEY[level])}</nx-pills>
            </div>
          ` : nothing}
          ${hidden ? html`<span class="row-hidden">+${hidden} hidden by filter</span>` : nothing}
          ${isAdding ? this._renderAddInput(slot.path, level, slot.label) : nothing}
        </div>
        ${level !== 'none' && this.editable ? this._renderAddButton(slot, level, isAdding) : nothing}
      </div>`;
  }

  _renderRemoveScope(slot) {
    const label = `Remove all permissions for ${slot.label}`;
    return html`
      <button
        type="button"
        class="remove-scope nx-action-btn-icon nx-btn-sm"
        aria-label=${label}
        title=${label}
        ?disabled=${this.busy}
        @click=${() => this._emit('permissions-remove-scope', { path: slot.path })}
      >
        <svg aria-hidden="true" viewBox="0 0 20 20"><use href="${DELETE_ICON_SRC}#icon"></use></svg>
      </button>`;
  }

  _renderCard(slot) {
    // A card the filter narrows hides members that removing all would remove too.
    const removable = this.editable && !slot.hidden
      && (slot.kind === 'folder' || slot.kind === 'page');
    return html`
      <article class="scope-card" data-path=${slot.path} aria-label=${slot.label}>
        ${TITLED_KINDS.includes(slot.kind) ? html`
          <div class="card-header">
            <h4 class="card-title">${slot.label}</h4>
            ${removable ? this._renderRemoveScope(slot) : nothing}
          </div>
        ` : nothing}
        <div class="card-body">
          ${this._renderLevelRow(slot, 'read')}
          ${this._renderLevelRow(slot, 'write')}
          ${this._renderLevelRow(slot, 'none')}
        </div>
      </article>`;
  }

  _renderSection(kind, slots) {
    const withAdd = kind === 'paths' && this.canAdd;
    if (!slots.length && !withAdd) return nothing;
    const body = slots.length
      ? slots.map((slot) => this._renderCard(slot))
      : html`<p class="row-empty section-empty">No folder or page permissions yet.</p>`;
    return html`
      <section class="scope-section" data-section=${kind}>
        <div class="scope-section-header">
          <h3>${SECTION_LABEL[kind](this.scopeName)}</h3>
          ${withAdd ? html`
            <button
              type="button"
              class="add-path nx-form-btn-secondary"
              ?disabled=${this.busy}
              @click=${() => this._emit('permissions-add-path')}
            >Add folder or page</button>
          ` : nothing}
        </div>
        ${body}
      </section>`;
  }

  render() {
    const configSlots = this.slots.filter((slot) => slot.kind === 'config');
    const pathSlots = this.slots.filter((slot) => slot.kind === 'folder' || slot.kind === 'page');
    const contentSlots = this.slots.filter((slot) => !['config', 'folder', 'page'].includes(slot.kind));

    return html`
      ${this._renderSection('config', configSlots)}
      ${this._renderSection('content', contentSlots)}
      ${this._renderSection('paths', pathSlots)}
      ${this._renderCommentPopover()}
    `;
  }
}

if (!customElements.get('da-permissions-cards')) {
  customElements.define('da-permissions-cards', DaPermissionsCards);
}
