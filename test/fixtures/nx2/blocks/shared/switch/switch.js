// Test fixture mirroring da-nx's nx2/blocks/shared/switch/switch.js, without styles.
import { LitElement, html } from '../../../../../../deps/lit/dist/index.js';

class NxSwitch extends LitElement {
  static properties = {
    checked: { type: Boolean, reflect: true },
    label: { type: String },
  };

  toggle() {
    this.checked = !this.checked;
    this.dispatchEvent(new CustomEvent('change', { detail: { checked: this.checked }, bubbles: true, composed: true }));
  }

  render() {
    return html`<button type="button" role="switch" aria-checked=${!!this.checked}
      @click=${() => this.toggle()}>${this.label}</button>`;
  }
}

if (!customElements.get('nx-switch')) customElements.define('nx-switch', NxSwitch);
