import { LitElement, html, nothing } from 'da-lit';
import { VIEW, formEvents } from '../events.js';

const SPLIT_ICON = html`<svg aria-hidden="true" viewBox="0 0 20 20">
  <rect x="3" y="4" width="14" height="12" rx="1" fill="none" stroke="currentColor"></rect>
  <path d="M10 4v12" stroke="currentColor"></path>
</svg>`;

const CHEVRON_ICON = html`<svg aria-hidden="true" viewBox="0 0 20 20">
  <path d="m6 8 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5"
    stroke-linecap="round" stroke-linejoin="round"></path>
</svg>`;

const NATIVE_FOCUSGROUP = 'focusGroup' in HTMLElement.prototype;
const NATIVE_COMMAND = 'command' in HTMLButtonElement.prototype;
const NATIVE_ANCHOR = CSS.supports('position-area: block-end');

/** How long the new check mark shows before the menu closes. */
const CLOSE_DELAY = 300;

const MENU_ITEM = '[role="menuitemradio"], [role="menuitemcheckbox"]';

/** Why the Split toggle is off for views whose layout fixes where they show. */
const FIXED_LAYOUT = {
  full: (label) => `${label} fills the editor`,
  split: (label) => `${label} always shows next to the content`,
};

let instances = 0;

/**
 * The header control that switches the editor view: Content, then the tabs the author pinned
 * from the Views menu. Views sharing a group share one tab, whose caret menu picks the view.
 * The Split toggle shows a view that allows both layouts next to the fields or alone.
 */
class ViewSwitch extends LitElement {
  static properties = { _state: { state: true } };

  constructor() {
    super();
    instances += 1;
    this._prefix = `form-view-${instances}`;
  }

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    this._unsubscribe = formEvents.viewState.subscribe((state) => { this._state = state; });
  }

  disconnectedCallback() {
    this._unsubscribe?.();
    this._unsubscribe = null;
    clearTimeout(this._closeTimer);
    super.disconnectedCallback();
  }

  _menuId(key) { return `${this._prefix}-menu-${key.replace(/[^\w-]/g, '_')}`; }

  _triggerOf(menu) { return this.querySelector(`[data-menu="${menu.id}"]`); }

  _menuOf(trigger) { return this.querySelector(`#${trigger.dataset.menu}`); }

  /** Remembers a pointer press, so only keyboard opens move focus into the menu. */
  _onTriggerPointerDown = () => { this._pointerOpen = true; };

  _onTriggerKeyDown = (event) => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    const menu = this._menuOf(event.currentTarget);
    if (menu.matches(':popover-open')) {
      this._focusItem(menu);
    } else {
      this._pointerOpen = false;
      event.currentTarget.click();
    }
  };

  _onMenuToggle = (event) => {
    const menu = event.currentTarget;
    const open = event.newState === 'open';
    this._triggerOf(menu)?.setAttribute('aria-expanded', String(open));
    if (!open) {
      this._pointerOpen = false;
      return;
    }
    if (!NATIVE_ANCHOR) this._placeMenu(menu);
    if (!this._pointerOpen) this._focusItem(menu);
  };

  /** Focuses the checked item, or the first. */
  _focusItem(menu) {
    const items = [...menu.querySelectorAll(MENU_ITEM)];
    const item = items.find((i) => i.getAttribute('aria-checked') === 'true') ?? items[0];
    item?.focus({ preventScroll: true });
  }

  /** Below the trigger, aligned to its end, flipped and clamped to stay in the viewport. */
  _placeMenu(menu) {
    const anchor = this._triggerOf(menu).getBoundingClientRect();
    const { width, height } = menu.getBoundingClientRect();
    const fitsBelow = anchor.bottom + height <= window.innerHeight;
    const top = fitsBelow ? anchor.bottom + 4 : anchor.top - height - 4;
    const left = Math.min(Math.max(anchor.right - width, 8), window.innerWidth - width - 8);
    menu.style.top = `${Math.max(top, 8)}px`;
    menu.style.left = `${left}px`;
  }

  /** Arrow keys, Home and End where the browser has no `focusgroup`. */
  _onMenuKeyDown = (event) => {
    if (NATIVE_FOCUSGROUP || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = [...event.currentTarget.querySelectorAll(MENU_ITEM)];
    const current = items.indexOf(document.activeElement);
    if (current < 0) return;
    const step = event.key === 'ArrowUp' ? -1 : 1;
    let next = (current + step + items.length) % items.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = items.length - 1;
    event.preventDefault();
    items[next].focus({ preventScroll: true });
  };

  /** Tab leaves the menu and closes it. */
  _onMenuFocusOut = (event) => {
    const menu = event.currentTarget;
    if (menu.contains(event.relatedTarget)) return;
    if (menu.matches(':popover-open')) menu.hidePopover();
  };

  /** Hover follows focus, so the pointer and the keyboard share one active item. */
  _onItemPointerMove = (event) => {
    if (document.activeElement !== event.currentTarget) event.currentTarget.focus();
  };

  /** Closes the menu of `item` once its new check mark has shown. */
  _closeSoon(item) {
    const menu = item.closest('[popover]');
    clearTimeout(this._closeTimer);
    this._closeTimer = setTimeout(() => {
      if (!menu?.matches(':popover-open')) return;
      this._triggerOf(menu)?.focus({ preventScroll: true });
      menu.hidePopover();
    }, CLOSE_DELAY);
  }

  _onPickMember(event, view) {
    formEvents.viewRequest.emit(view);
    this._closeSoon(event.currentTarget);
  }

  /** Pinning a tab also opens it; unpinning keeps the menu open for more changes. */
  _onTogglePin(event, tab) {
    formEvents.viewRequest.emit({ pin: tab.key, pinned: !tab.pinned });
    if (tab.pinned) return;
    formEvents.viewRequest.emit(tab.view);
    this._closeSoon(event.currentTarget);
  }

  _renderTrigger({ menu, label, className, content = CHEVRON_ICON, active = false }) {
    return html`<button type="button" class="form-view-segment ${className}"
      data-menu=${menu} aria-label=${label} title=${label}
      aria-haspopup="menu" aria-expanded="false" data-active=${String(active)}
      commandfor=${NATIVE_COMMAND ? menu : nothing}
      command=${NATIVE_COMMAND ? 'toggle-popover' : nothing}
      popovertarget=${NATIVE_COMMAND ? nothing : menu}
      ?disabled=${!this._state?.ready}
      @pointerdown=${this._onTriggerPointerDown}
      @keydown=${this._onTriggerKeyDown}
    >${content}</button>`;
  }

  _renderMenu({ menu, label, items }) {
    return html`<div id=${menu} class="form-view-menu" popover="auto"
      @toggle=${this._onMenuToggle} @focusout=${this._onMenuFocusOut}>
      <div focusgroup="menu nomemory" aria-label=${label}
        role=${NATIVE_FOCUSGROUP ? nothing : 'menu'}
        @keydown=${this._onMenuKeyDown}>${items}</div>
    </div>`;
  }

  _renderSegment({ view, label, title }) {
    const current = this._state?.view ?? VIEW.CONTENT;
    return html`<button type="button" class="form-view-segment"
      ?disabled=${!this._state?.ready}
      aria-pressed=${String(current === view)}
      title=${title ?? nothing}
      @click=${() => formEvents.viewRequest.emit(view)}
    >${label}</button>`;
  }

  /** A tab of one view, or of a group with a caret menu that picks the group's view. */
  _renderTab(tab) {
    if (tab.members.length === 1) return this._renderSegment(tab);
    const menu = this._menuId(tab.key);
    const onTab = tab.members.some((member) => member.id === this._state?.view);
    const items = tab.members.map((member) => html`<button type="button" role="menuitemradio"
      aria-checked=${String(member.id === tab.view)}
      @pointermove=${this._onItemPointerMove}
      @click=${(e) => this._onPickMember(e, member.id)}>${member.label}</button>`);
    const label = `Choose ${tab.name} view`;
    const trigger = { menu, label, className: 'form-view-menu-trigger', active: onTab };
    return html`<span class="form-view-split">
      ${this._renderSegment({ ...tab, title: `${tab.label} (${tab.name})` })}
      ${this._renderTrigger(trigger)}
      ${this._renderMenu({ menu, label: tab.name, items })}
    </span>`;
  }

  /** The Views menu, which pins and unpins tabs. */
  _renderPins(tabs) {
    const menu = this._menuId('pins');
    const items = tabs.map((tab) => html`<button type="button" role="menuitemcheckbox"
      aria-checked=${String(tab.pinned)}
      @pointermove=${this._onItemPointerMove}
      @click=${(e) => this._onTogglePin(e, tab)}>${tab.name}</button>`);
    const content = html`Views${CHEVRON_ICON}`;
    return html`
      ${this._renderTrigger({ menu, label: 'Choose views', className: 'form-view-pins', content })}
      ${this._renderMenu({ menu, label: 'Views in the header', items })}`;
  }

  /** Shows a view next to the fields or alone; fixed for views whose layout decides it. */
  _renderSplit() {
    const { view, mode, layout, tabs = [] } = this._state ?? {};
    if (!this._state?.ready || !layout) return nothing;
    const label = tabs.find((tab) => tab.view === view)?.label ?? '';
    const fixed = FIXED_LAYOUT[layout];
    const split = mode === 'split';
    // Not `disabled`, so the reason still shows on hover and reaches keyboard users.
    return html`<button type="button" class="form-view-segment form-view-split-toggle"
      aria-pressed=${String(split)}
      aria-disabled=${fixed ? 'true' : nothing}
      title=${fixed ? fixed(label) : `Show ${label} next to the content`}
      @click=${() => { if (!fixed) formEvents.viewRequest.emit({ split: !split }); }}
    >${SPLIT_ICON}Split</button>`;
  }

  render() {
    const tabs = this._state?.tabs ?? [];
    return html`<div class="form-view-bar">
      <div class="form-view-switch" role="group" aria-label="Editor view">
        ${this._renderSegment({ view: VIEW.CONTENT, label: 'Content' })}
        ${tabs.filter((tab) => tab.pinned).map((tab) => this._renderTab(tab))}
      </div>
      ${tabs.length ? this._renderPins(tabs) : nothing}
      ${this._renderSplit()}
    </div>`;
  }
}

customElements.define('ew-form-view-switch', ViewSwitch);
