import { LitElement, html, nothing } from 'da-lit';
import { VIEW, formEvents } from '../events.js';

const VIEWS = [
  { view: VIEW.CONTENT, label: 'Content' },
  { view: VIEW.JSON, label: 'JSON Preview', split: true },
];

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

let instances = 0;

/**
 * The header control that switches the editor view, see `VIEW`. Preview apps that show the
 * document follow Content and JSON: one app is a Preview button, several share a split button
 * whose menu picks the app.
 */
class ViewSwitch extends LitElement {
  static properties = { _state: { state: true } };

  constructor() {
    super();
    instances += 1;
    this._ids = { trigger: `form-preview-trigger-${instances}`, menu: `form-preview-menu-${instances}` };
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

  get _menu() { return this.querySelector(`#${this._ids.menu}`); }

  get _trigger() { return this.querySelector(`#${this._ids.trigger}`); }

  _items() {
    return [...(this._menu?.querySelectorAll('[role="menuitemradio"]') ?? [])];
  }

  /** Remembers a pointer press, so only keyboard opens move focus into the menu. */
  _onTriggerPointerDown = () => { this._pointerOpen = true; };

  _onTriggerKeyDown = (event) => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    if (this._menu?.matches(':popover-open')) {
      this._focusItem();
    } else {
      this._pointerOpen = false;
      this._trigger.click();
    }
  };

  _onMenuToggle = (event) => {
    const open = event.newState === 'open';
    this._trigger?.setAttribute('aria-expanded', String(open));
    if (!open) {
      this._pointerOpen = false;
      return;
    }
    if (!NATIVE_ANCHOR) this._placeMenu();
    if (!this._pointerOpen) this._focusItem();
  };

  /** Focuses the checked app, or the first. */
  _focusItem() {
    const items = this._items();
    const item = items.find((i) => i.getAttribute('aria-checked') === 'true') ?? items[0];
    item?.focus({ preventScroll: true });
  }

  /** Below the trigger, aligned to its end, flipped and clamped to stay in the viewport. */
  _placeMenu() {
    const menu = this._menu;
    const anchor = this._trigger.getBoundingClientRect();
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
    const items = this._items();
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
    if (this._menu?.contains(event.relatedTarget)) return;
    if (this._menu?.matches(':popover-open')) this._menu.hidePopover();
  };

  /** Hover follows focus, so the pointer and the keyboard share one active item. */
  _onItemPointerMove = (event) => {
    if (document.activeElement !== event.currentTarget) event.currentTarget.focus();
  };

  _onPick(view) {
    formEvents.viewRequest.emit(view);
    clearTimeout(this._closeTimer);
    this._closeTimer = setTimeout(() => {
      if (!this._menu?.matches(':popover-open')) return;
      this._trigger?.focus({ preventScroll: true });
      this._menu.hidePopover();
    }, CLOSE_DELAY);
  }

  _renderSegment({ view, label, split, title }) {
    const current = this._state?.view ?? VIEW.CONTENT;
    return html`<button type="button" class="form-view-segment"
      ?disabled=${!this._state?.ready}
      aria-pressed=${String(current === view)}
      title=${title ?? nothing}
      @click=${() => formEvents.viewRequest.emit(view)}
    >${split ? SPLIT_ICON : nothing}${label}</button>`;
  }

  _renderPreview() {
    const { previews = [], preview, checking, configured, view: current } = this._state ?? {};
    if (!previews.length) {
      if (!this._state?.ready) return nothing;
      if (checking) {
        return html`<button type="button" class="form-view-segment" disabled aria-busy="true"
          title="Checking which preview apps show this document">
          <span class="form-view-spinner" aria-hidden="true"></span>Preview</button>`;
      }
      if (!configured) return nothing;
      // Not `disabled`, so the reason still shows on hover and reaches keyboard users.
      return html`<button type="button" class="form-view-segment" aria-disabled="true"
        title="No preview available for this document">${SPLIT_ICON}Preview</button>`;
    }
    if (previews.length === 1) {
      const [app] = previews;
      return this._renderSegment({ ...app, label: 'Preview', split: true, title: app.label });
    }
    const { trigger, menu } = this._ids;
    const onPreview = previews.some((app) => app.view === current);
    return html`<span class="form-view-split">
      ${this._renderSegment({ ...preview, split: true, title: `Preview in ${preview.label}` })}
      <button type="button" id=${trigger} class="form-view-segment form-view-menu-trigger"
        aria-label="Choose preview app" aria-haspopup="menu" aria-expanded="false"
        data-active=${String(onPreview)}
        commandfor=${NATIVE_COMMAND ? menu : nothing}
        command=${NATIVE_COMMAND ? 'toggle-popover' : nothing}
        popovertarget=${NATIVE_COMMAND ? nothing : menu}
        ?disabled=${!this._state?.ready}
        @pointerdown=${this._onTriggerPointerDown}
        @keydown=${this._onTriggerKeyDown}
      >${CHEVRON_ICON}</button>
      <div id=${menu} class="form-view-menu" popover="auto"
        @toggle=${this._onMenuToggle} @focusout=${this._onMenuFocusOut}>
        <div focusgroup="menu nomemory" aria-labelledby=${trigger}
          role=${NATIVE_FOCUSGROUP ? nothing : 'menu'}
          @keydown=${this._onMenuKeyDown}>
          <div role="group" aria-label="Preview apps">
            ${previews.map((app) => html`<button type="button" role="menuitemradio"
              aria-checked=${String(app.view === preview.view)}
              @pointermove=${this._onItemPointerMove}
              @click=${() => this._onPick(app.view)}>${app.label}</button>`)}
          </div>
        </div>
      </div>
    </span>`;
  }

  render() {
    return html`<div class="form-view-switch" role="group" aria-label="Editor view">
      ${VIEWS.map((view) => this._renderSegment(view))}
      ${this._renderPreview()}
    </div>`;
  }
}

customElements.define('ew-form-view-switch', ViewSwitch);
