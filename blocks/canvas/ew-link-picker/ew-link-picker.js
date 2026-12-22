import { LitElement, html, nothing } from 'da-lit';
import { getNx } from '../../../scripts/utils.js';
import createHeadingSlugger from '../../shared/heading-ids.js';
import '../ew-file-explorer/ew-file-explorer.js';

const { loadStyle } = await import(`${getNx()}/utils/utils.js`);
await import(`${getNx()}/blocks/shared/segmented-btn/segmented.js`);

const styles = await loadStyle(import.meta.url);

const MODES = [
  { value: 'pages', label: 'Pages' },
  { value: 'headings', label: 'Headings' },
];

/** Nests the doc's headings by level, with the anchor ids the delivery pipeline assigns. */
export function getHeadingTree(doc) {
  const headingId = createHeadingSlugger();
  const root = { level: 0, children: [] };
  const stack = [root];
  doc?.descendants((node) => {
    if (node.type.name !== 'heading') return true;
    const id = headingId(node.textContent);
    if (!id) return false;
    const item = { level: node.attrs.level, text: node.textContent.trim(), id, children: [] };
    while (stack.at(-1).level >= item.level) stack.pop();
    stack.at(-1).children.push(item);
    stack.push(item);
    return false;
  });
  return root.children;
}

class EwLinkPicker extends LitElement {
  static properties = {
    doc: { attribute: false },
    // The link's current URL: a `#heading` opens the Headings tab with it selected,
    // a `/path` selects that page in the tree.
    href: { type: String },
    onPick: { attribute: false },
    _mode: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this._mode ??= this.href?.startsWith('#') ? 'headings' : 'pages';
    this.shadowRoot.adoptedStyleSheets = [styles];
  }

  updated() {
    if (this._mode !== 'headings' || this._headingFocused) return;
    this._headingFocused = true;
    const selected = this.shadowRoot.querySelector('.heading.selected');
    selected?.focus({ preventScroll: true });
    selected?.scrollIntoView({ block: 'nearest' });
  }

  get _selectedHeadingId() {
    if (!this.href?.startsWith('#')) return undefined;
    try {
      return decodeURIComponent(this.href.slice(1));
    } catch {
      return this.href.slice(1);
    }
  }

  _renderHeadings(items) {
    const selectedId = this._selectedHeadingId;
    return html`<ul>
      ${items.map((item) => html`
        <li>
          <button type="button" class="heading${item.id === selectedId ? ' selected' : ''}"
            aria-current=${item.id === selectedId ? 'true' : nothing}
            @click=${() => this.onPick?.(`#${item.id}`)}>
            <span class="level">H${item.level}</span>
            <span class="text">${item.text}</span>
          </button>
          ${item.children.length ? this._renderHeadings(item.children) : nothing}
        </li>`)}
    </ul>`;
  }

  _renderHeadingTree() {
    const tree = getHeadingTree(this.doc);
    if (!tree.length) return html`<p class="notice">This page has no headings.</p>`;
    return html`
      <p class="label" id="headings-label">Pick a heading from the current page:</p>
      <nav class="headings" aria-labelledby="headings-label">
        ${this._renderHeadings(tree)}
      </nav>`;
  }

  render() {
    return html`
      <nx-segmented-btn label="Link to" .items=${MODES} .value=${this._mode}
        @change=${(e) => { this._mode = e.detail.value; }}></nx-segmented-btn>
      <div class="body">
        ${this._mode === 'headings'
          ? this._renderHeadingTree()
          : html`<ew-file-explorer .onPick=${this.onPick} .pickTarget=${this.href}></ew-file-explorer>`}
      </div>
    `;
  }
}

customElements.define('ew-link-picker', EwLinkPicker);
