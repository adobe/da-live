import { LitElement, html, nothing } from 'da-lit';
import { getNx2 } from '../../../../scripts/utils.js';
import { NAV_ORIGIN, formEvents } from '../../events.js';
import { isStructured } from '../../utils/model.js';

const { loadStyle } = await import(`${getNx2()}/utils/utils.js`);

const style = await loadStyle(import.meta.url);

const EL_NAME = 'ew-form-outline';

// Array items carry their 1-based position, which the outline shows as "#n".
function childGroups(node) {
  const children = node.kind === 'array'
    ? (node.items ?? []).map((child, position) => ({ child, index: position + 1 }))
    : (node.children ?? []).map((child) => ({ child, index: null }));
  return children.filter(({ child }) => isStructured(child));
}

/**
 * Finds the group whose row marks a selection: the selected group, or the innermost group
 * around a selected field.
 * @param {object} root The root node of the model.
 * @param {string} [pointer] The JSON pointer of the selection.
 * @returns {string|null} The JSON pointer of the group, or null without a selection.
 */
function currentGroup(root, pointer) {
  if (!pointer) return null;
  let group = null;
  let node = root;
  while (node) {
    if (pointer !== node.pointer && !pointer.startsWith(`${node.pointer}/`)) break;
    group = node.pointer;
    node = childGroups(node).find(({ child }) => pointer === child.pointer
      || pointer.startsWith(`${child.pointer}/`))?.child;
  }
  return group;
}

/**
 * Lists the groups of the structured content document in the tool panel,
 * marks the current selection and asks the editor to reveal a group on click.
 */
class FormOutline extends LitElement {
  static properties = {
    _root: { state: true },
    _nav: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
    this._unsubscribers = [
      formEvents.formState.subscribe((state) => { this._root = state?.model?.root ?? null; }),
      formEvents.selectionState.subscribe((nav) => { this._nav = nav; }),
    ];
  }

  disconnectedCallback() {
    this._unsubscribers.forEach((unsubscribe) => unsubscribe());
    super.disconnectedCallback();
  }

  updated(changed) {
    // A selection made in the editor brings its row into view.
    if (changed.has('_nav') && this._nav?.origin === NAV_ORIGIN.EDITOR) {
      this.shadowRoot.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
    }
  }

  _jump(pointer) {
    formEvents.jumpRequest.emit({ pointer });
  }

  _renderGroup(node, index, current) {
    const groups = childGroups(node);
    const isCurrent = current === node.pointer;
    const label = index ? `#${index} ${node.label}` : node.label;

    return html`
      <li>
        <button
          type="button"
          class="item"
          aria-current=${isCurrent ? 'location' : nothing}
          data-pointer=${node.pointer}
          title=${label}
          @click=${() => this._jump(node.pointer)}
        >${label}</button>
        ${groups.length ? html`
          <ul>${groups.map(({ child, index: position }) => this._renderGroup(child, position, current))}</ul>
        ` : nothing}
      </li>
    `;
  }

  render() {
    if (!isStructured(this._root)) {
      return html`<p class="placeholder">The outline appears once a document is open.</p>`;
    }

    const current = currentGroup(this._root, this._nav?.pointer);
    return html`<nav aria-label="Outline"><ul>${this._renderGroup(this._root, null, current)}</ul></nav>`;
  }
}

if (!customElements.get(EL_NAME)) {
  customElements.define(EL_NAME, FormOutline);
}
