import { LitElement, html } from 'da-lit';
import { getNx2 } from '../../../scripts/utils.js';

const { loadStyle } = await import(`${getNx2()}/utils/utils.js`);

const style = await loadStyle(import.meta.url);

const EL_NAME = 'ew-form-preview';

let prismLoading;
async function loadPrism() {
  if (window.Prism) return window.Prism;
  if (!prismLoading) {
    prismLoading = (async () => {
      await import('../deps/prism.js');
      await import('../deps/prism-json.min.js');
      return window.Prism;
    })();
  }
  return prismLoading;
}

class Preview extends LitElement {
  static properties = { state: { attribute: false } };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
  }

  updated(changed) {
    if (changed.has('state')) this._paint();
  }

  // Owns <code>'s contents imperatively: Prism mutates the element, so Lit
  // template interpolation inside it would fight the highlighter on every paint.
  async _paint() {
    const code = this.shadowRoot?.querySelector('code');
    if (!code) return;
    code.textContent = JSON.stringify(this.state?.document ?? {}, null, 2);
    const Prism = await loadPrism();
    if (Prism) Prism.highlightElement(code);
  }

  render() {
    return html`
      <div class="vis-wrapper is-visible">
        <pre><code class="language-json"></code></pre>
      </div>
    `;
  }
}

if (!customElements.get(EL_NAME)) {
  customElements.define(EL_NAME, Preview);
}
