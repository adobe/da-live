import { LitElement, html, nothing } from 'da-lit';
import { getNx, getNx2 } from '../../../scripts/utils.js';

const nx = getNx();
await import(`${nx}/blocks/shared/dialog/dialog.js`);

const { loadStyle } = await import(`${nx}/utils/utils.js`);
const [formStyle, buttonStyle, styles] = await Promise.all([
  loadStyle(`${getNx2()}/styles/form.css`),
  loadStyle(`${getNx2()}/styles/buttons.css`),
  loadStyle(import.meta.url),
]);

class DaLinkDialog extends LitElement {
  static properties = {
    open: { type: Boolean, reflect: true },
    href: { type: String },
    text: { type: String },
    title: { type: String, attribute: 'dialog-title' },
    showTitle: { type: Boolean, attribute: 'show-title' },
    // Optional async picker, given the field's current URL; resolves to a new URL,
    // or nothing if cancelled.
    browse: { attribute: false },
    anchorTitle: { type: String },
    saveLabel: { type: String },
    _urlError: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [formStyle, buttonStyle, styles];
  }

  _onSave() {
    const form = this.shadowRoot.querySelector('.link-form');
    const href = form.elements['link-href'].value.trim();
    if (!href) {
      this._urlError = 'URL is required';
      return;
    }
    if (/^(javascript|data|vbscript):/i.test(href)) {
      this._urlError = 'Invalid URL protocol';
      return;
    }
    this._urlError = '';
    const text = form.elements['link-text'].value;
    const detail = { href, text };
    if (this.showTitle) {
      detail.title = form.elements['link-title'].value.trim();
    }
    this.dispatchEvent(new CustomEvent('da-link-submit', {
      detail,
      bubbles: true,
      composed: true,
    }));
  }

  async _onBrowse(e) {
    // The button sits inside the URL label; don't let the click activate the input.
    e.preventDefault();
    const input = this.shadowRoot.querySelector('input[name="link-href"]');
    const href = await this.browse(input.value.trim());
    if (!input.isConnected) return;
    if (href) {
      input.value = href;
      this._urlError = '';
    }
    input.focus();
  }

  _onCancel() {
    this.shadowRoot.querySelector('nx-dialog').close();
  }

  _onClose() {
    this._urlError = '';
  }

  render() {
    if (!this.open) return nothing;
    return html`
      <nx-dialog title="${this.title ?? 'Edit link'}" @close=${this._onClose}>
        <form class="link-form">
          <label class="nx-form-field ${this._urlError ? 'nx-field-error' : ''}">
            <span>URL</span>
            <span class="link-href-row">
              <input class="nx-input" name="link-href" type="text" autofocus placeholder="https://…"
                     aria-label="URL" autocomplete="off" .value=${this.href ?? ''}
                     @input=${() => { this._urlError = ''; }} />
              ${this.browse ? html`
                <button type="button" class="nx-action-btn-icon link-browse"
                  aria-label="Browse" title="Browse" @click=${this._onBrowse}>
                  <svg aria-hidden="true" class="icon" viewBox="0 0 20 20">
                    <use href="/img/icons/s2-icon-files-20-n.svg#icon"></use>
                  </svg>
                </button>` : nothing}
            </span>
            <span class="nx-input-error-msg" role="alert">${this._urlError}</span>
          </label>
          <label class="nx-form-field">
            <span>Display text</span>
            <input class="nx-input" name="link-text" type="text" placeholder="Link text"
                   autocomplete="off" .value=${this.text ?? ''} />
          </label>
          ${this.showTitle ? html`
            <label class="nx-form-field">
              <span>Title</span>
              <input class="nx-input" name="link-title" type="text" placeholder="Link title"
                     autocomplete="off" .value=${this.anchorTitle ?? ''} />
            </label>` : nothing}
        </form>
        <button type="button" slot="actions" class="nx-form-btn-secondary"
          @click=${this._onCancel}>Cancel</button>
        <button type="button" slot="actions" class="nx-form-btn-primary"
          @click=${this._onSave}>${this.saveLabel ?? 'Save'}</button>
      </nx-dialog>
    `;
  }
}

customElements.define('da-link-dialog', DaLinkDialog);
export default DaLinkDialog;
