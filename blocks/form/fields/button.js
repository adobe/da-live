import { LitElement, html, nothing } from 'da-lit';
import { getNx2 } from '../../../scripts/utils.js';

const { loadStyle } = await import(`${getNx2()}/utils/utils.js`);

const style = await loadStyle(import.meta.url);

class FormButton extends LitElement {
  static properties = {
    disabled: { type: Boolean, reflect: true },
    // Spectrum variant: 'accent' (default) or 'secondary'.
    variant: { reflect: true },
    // Set by a wrapper such as `nx-menu` on this host, but they belong on the button.
    _popup: { attribute: 'aria-haspopup' },
    _expanded: { attribute: 'aria-expanded' },
  };

  constructor() {
    super();
    this.variant = 'accent';
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
  }

  render() {
    // Disabled <button> swallows the click; callers bind @click on the host.
    return html`
      <button class="form-button" type="button" ?disabled=${this.disabled}
        aria-haspopup=${this._popup ?? nothing} aria-expanded=${this._expanded ?? nothing}>
        <slot></slot>
      </button>
    `;
  }
}

if (!customElements.get('ew-form-button')) customElements.define('ew-form-button', FormButton);

export default FormButton;
