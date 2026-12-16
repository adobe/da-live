import { LitElement, html } from 'da-lit';
import { formEvents } from '../events.js';

class ViewSwitch extends LitElement {
  static properties = { _state: { state: true } };

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    this._unsubscribe = formEvents.editorViewState.subscribe((state) => {
      this._state = state;
    });
  }

  disconnectedCallback() {
    this._unsubscribe?.();
    super.disconnectedCallback();
  }

  render() {
    return html`<div class="form-view-switch" role="group" aria-label="Editor view">
      ${[['content', 'Content'], ['preview', 'JSON Preview'], ['split', 'Live Preview']].map(([view, label]) => html`
        <button type="button" class="form-view-segment"
          ?disabled=${!this._state?.ready}
          aria-pressed=${String((this._state?.view ?? 'content') === view)}
          @click=${() => formEvents.editorViewRequest.emit(view)}
        >${view !== 'content' ? html`<svg aria-hidden="true" viewBox="0 0 20 20">
          <rect x="3" y="4" width="14" height="12" rx="1" fill="none" stroke="currentColor"></rect>
          <path d="M10 4v12" stroke="currentColor"></path></svg>` : ''}
          ${label}</button>`)}
    </div>`;
  }
}

customElements.define('ew-form-view-switch', ViewSwitch);
