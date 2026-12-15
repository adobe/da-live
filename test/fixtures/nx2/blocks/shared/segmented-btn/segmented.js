// Test fixture mirroring da-nx's nx2/blocks/shared/segmented-btn/segmented.js, without styles.
import { LitElement, html, nothing } from '../../../../../../deps/lit/dist/index.js';

class NxSegmentedBtn extends LitElement {
  static properties = {
    items: { attribute: false },
    value: { type: String },
    label: { type: String },
  };

  select(value) {
    if (value === this.value) return;
    this.value = value;
    this.dispatchEvent(new CustomEvent('change', { detail: { value }, bubbles: true, composed: true }));
  }

  render() {
    return html`<div role="group" aria-label=${this.label || nothing}>
      ${this.items?.map((item) => html`<button type="button" aria-pressed=${this.value === item.value}
        @click=${() => this.select(item.value)}>${item.label}</button>`)}
    </div>`;
  }
}

if (!customElements.get('nx-segmented-btn')) customElements.define('nx-segmented-btn', NxSegmentedBtn);
