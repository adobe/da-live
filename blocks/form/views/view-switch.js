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

/** The header control that switches the editor view, see `VIEW`. */
class ViewSwitch extends LitElement {
  static properties = { _state: { state: true } };

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    this._unsubscribe = formEvents.viewState.subscribe((state) => { this._state = state; });
  }

  disconnectedCallback() {
    this._unsubscribe?.();
    this._unsubscribe = null;
    super.disconnectedCallback();
  }

  render() {
    const current = this._state?.view ?? VIEW.CONTENT;
    const previews = (this._state?.previews ?? []).map((preview) => ({ ...preview, split: true }));
    return html`<div class="form-view-switch" role="group" aria-label="Editor view">
      ${[...VIEWS, ...previews].map(({ view, label, split }) => html`<button type="button" class="form-view-segment"
          ?disabled=${!this._state?.ready}
          aria-pressed=${String(current === view)}
          @click=${() => formEvents.viewRequest.emit(view)}
        >${split ? SPLIT_ICON : nothing}${label}</button>`)}
    </div>`;
  }
}

customElements.define('ew-form-view-switch', ViewSwitch);
