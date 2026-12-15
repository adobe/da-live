import { LitElement, html, nothing } from 'da-lit';
import { getNx, getNx2 } from '../../../scripts/utils.js';
import { getRenderableSrc } from '../ew-editor-doc/prose-plugins/mediaBusImage.js';
import getSheet from '../../shared/sheet.js';

const ICON_CLOSE = '/img/icons/s2-icon-close-20-n.svg';

const { loadStyle } = await import(`${getNx()}/utils/utils.js`);
await import(`${getNx()}/blocks/shared/popover/popover.js`);
Promise.all([
  import(`${getNx2()}/blocks/shared/segmented-btn/segmented.js`),
  import(`${getNx2()}/blocks/shared/switch/switch.js`),
]).catch(() => {});
const style = await loadStyle(import.meta.url);
const buttons = await loadStyle(`${getNx2()}/styles/buttons.css`);
const diffMarks = await getSheet('/blocks/shared/version/diff-marks.css');

export const SHOW = Object.freeze({ baseline: 'baseline', candidate: 'candidate', both: 'both', combined: 'combined' });

export const needsDiff = ({ show, diff }, previewSide = SHOW.candidate) => (
  !(show === previewSide && !diff)
);

const DEFAULT_SIDES = {
  baseline: { label: 'Version', icon: 'history' },
  candidate: { label: 'Current document', icon: 'fileuser' },
};

function getCanvasSection() {
  return document.querySelector('ew-canvas-header')?.parentElement
    ?? document.querySelector('.nx-canvas-editor-mount');
}

function getChatPanel() {
  return document.querySelector('aside.panel[data-position="before"]:not([hidden])');
}

function icon(name) {
  return html`<svg class="icon" viewBox="0 0 20 20" aria-hidden="true">
    <use href="/img/icons/s2-icon-${name}-20-n.svg#icon"></use></svg>`;
}

function compactLabel(label = '') {
  return label.length > 24 ? `…${label.slice(-23)}` : label;
}

function unmark(root) {
  root.querySelectorAll('ins, del').forEach((el) => el.replaceWith(...el.childNodes));
  root.querySelectorAll('[data-diffmod]').forEach((el) => {
    el.removeAttribute('data-diffmod');
    el.removeAttribute('title');
  });
}

function sideNodes(node, side, marks) {
  const drop = side === SHOW.baseline ? 'ins:not(.diffmod)' : 'del:not(.diffmod)';
  if (node.nodeType === Node.ELEMENT_NODE && node.matches(drop)) return [];
  const holder = document.createElement('div');
  holder.append(node.cloneNode(true));
  holder.querySelectorAll(drop).forEach((el) => el.remove());
  if (!marks) unmark(holder);
  return [...holder.childNodes];
}

function deepActive(root) {
  let active = root.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

class EwCanvasCompare extends LitElement {
  static properties = {
    dom: { attribute: false },
    diffDom: { attribute: false },
    path: { type: String },
    sides: { attribute: false },
    canWrite: { type: Boolean },
    show: { type: String },
    previewSide: { type: String },
    diff: { type: Boolean },
    embedded: { type: Boolean, reflect: true },
  };

  constructor() {
    super();
    this.show = SHOW.candidate;
    this.previewSide = SHOW.candidate;
    this.diff = false;
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [buttons, diffMarks, style];
    this._onKeydown = (e) => {
      if (this.embedded) return;
      if (e.key === 'Escape') {
        this._close();
        return;
      }
      if (e.key === 'Tab') this._trapFocus(e);
    };
    document.addEventListener('keydown', this._onKeydown);
  }

  get _popover() { return this.shadowRoot.querySelector('nx-popover'); }

  get _sides() {
    return {
      baseline: { ...DEFAULT_SIDES.baseline, ...this.sides?.baseline },
      candidate: { ...DEFAULT_SIDES.candidate, ...this.sides?.candidate },
    };
  }

  async firstUpdated() {
    if (this.embedded) return;
    const popover = this._popover;
    popover.persistent = true;
    popover.show();
    this._reposition();

    const section = getCanvasSection();
    if (section) {
      this._resizeObserver = new ResizeObserver(() => this._reposition());
      this._resizeObserver.observe(section);
    }

    await popover.updateComplete;
    this.shadowRoot.querySelector('.ew-cc-close-btn')?.focus();
  }

  _trapFocus(e) {
    const focusable = [...this.shadowRoot.querySelectorAll('nx-segmented-btn, nx-switch, button:not([disabled])')]
      .flatMap((el) => (el.shadowRoot
        ? [...el.shadowRoot.querySelectorAll('button:not([disabled])')] : [el]));
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = deepActive(this.shadowRoot);
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    document.removeEventListener('keydown', this._onKeydown);
    this._resizeObserver?.disconnect();
  }

  _reposition() {
    const section = getCanvasSection();
    const popover = this._popover;
    if (!section || !popover) return;
    const sectionRect = section.getBoundingClientRect();
    const chatRect = getChatPanel()?.getBoundingClientRect();
    const left = Math.min(sectionRect.left, chatRect?.left ?? Infinity);
    const top = Math.min(sectionRect.top, chatRect?.top ?? Infinity);
    const right = Math.max(sectionRect.right, chatRect?.right ?? -Infinity);
    const bottom = Math.max(sectionRect.bottom, chatRect?.bottom ?? -Infinity);
    Object.assign(popover.style, {
      top: `${top}px`,
      left: `${left}px`,
      width: `${right - left}px`,
      height: `${bottom - top}px`,
    });
  }

  _close() {
    this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }));
  }

  _restore() {
    this.dispatchEvent(new CustomEvent('restore', { bubbles: true, composed: true }));
  }

  _changeView(next) {
    const detail = { show: this.show, diff: this.diff, ...next };
    this.dispatchEvent(new CustomEvent('view-change', { detail, bubbles: true, composed: true }));
  }

  _displayDom(source) {
    const dom = source.cloneNode(true);
    const [, org, repo] = (this.path ?? '').split('/');
    dom.querySelectorAll('img').forEach((img) => {
      const src = getRenderableSrc(img.getAttribute('src'), { org, repo });
      if (src) img.setAttribute('src', src);
    });
    return dom;
  }

  _cached(key, source, build) {
    this._cache ??= new Map();
    const hit = this._cache.get(key);
    if (hit?.source === source && hit.path === this.path) return hit.value;
    const value = build();
    this._cache.set(key, { source, path: this.path, value });
    return value;
  }

  get _preview() {
    if (!this.dom) return null;
    return this._cached('preview', this.dom, () => this._displayDom(this.dom));
  }

  get _diffPreview() {
    if (!this.diffDom) return null;
    return this._cached('combined', this.diffDom, () => this._displayDom(this.diffDom));
  }

  _rows(marks) {
    return this._cached(`rows-${marks}`, this.diffDom, () => [...this._displayDom(this.diffDom).childNodes]
      .filter((node) => node.nodeType !== Node.TEXT_NODE || node.textContent.trim())
      .map((node) => ({
        baseline: sideNodes(node, SHOW.baseline, marks),
        candidate: sideNodes(node, SHOW.candidate, marks),
      })));
  }

  _sideContent(side) {
    if (side === this.previewSide && !this.diff && this.dom) return this._preview;
    if (!this.diffDom) return null;
    return this._rows(this.diff).flatMap((row) => row[side]);
  }

  renderSideHeader(side) {
    const { label, detail, icon: name } = this._sides[side];
    return html`
      <p class="ew-cc-side-label" title=${detail || nothing}>
        ${icon(name)}<span>${label}</span>
        ${detail ? html`<small>${detail}</small>` : nothing}
      </p>`;
  }

  renderControls() {
    const { baseline, candidate } = this._sides;
    const items = [
      { value: SHOW.baseline, label: compactLabel(baseline.label) },
      { value: SHOW.candidate, label: compactLabel(candidate.label) },
      { value: SHOW.both, label: 'Both' },
      { value: SHOW.combined, label: 'Combined' },
    ];
    return html`
      <div class="ew-cc-view">
        <span class="ew-cc-view-label" aria-hidden="true">Show</span>
        <nx-segmented-btn class="ew-cc-show" label="Show" .items=${items} .value=${this.show}
          @change=${(e) => this._changeView({ show: e.detail.value })}></nx-segmented-btn>
        ${this.show === SHOW.combined ? nothing : html`
          <nx-switch class="ew-cc-diff" size="sm" label="Show diff" .checked=${this.diff}
            @change=${(e) => this._changeView({ diff: !!e.detail.checked })}></nx-switch>`}
      </div>`;
  }

  renderBody() {
    const loading = html`<p class="ew-cc-loading">Loading comparison…</p>`;
    if (this.show === SHOW.both) {
      const rows = this.diffDom ? this._rows(this.diff) : null;
      return html`
        <div class="ew-cc-split">
          <div class="ew-cc-col-head">${this.renderSideHeader(SHOW.baseline)}</div>
          <div class="ew-cc-col-head">${this.renderSideHeader(SHOW.candidate)}</div>
          ${rows ? rows.map((row) => html`
            <div class="ew-cc-pane diff-marks ProseMirror">${row.baseline}</div>
            <div class="ew-cc-pane diff-marks ProseMirror">${row.candidate}</div>
          `) : loading}
        </div>`;
    }
    if (this.show === SHOW.combined) {
      return html`
        <div class="ew-cc-single">
          <div class="ew-cc-col-head ew-cc-combined-head">
            ${this.renderSideHeader(SHOW.baseline)}
            <span class="ew-cc-arrow" aria-label="to">→</span>
            ${this.renderSideHeader(SHOW.candidate)}
          </div>
          <div class="ew-cc-body diff-marks ProseMirror">${this._diffPreview ?? loading}</div>
        </div>`;
    }
    const side = this.show === SHOW.baseline ? SHOW.baseline : SHOW.candidate;
    return html`
      <div class="ew-cc-single">
        <div class="ew-cc-col-head">${this.renderSideHeader(side)}</div>
        <div class="ew-cc-body diff-marks ProseMirror">${this._sideContent(side) ?? loading}</div>
      </div>`;
  }

  renderContent() {
    return html`
        <div class="ew-cc-header">
          ${this.renderControls()}
          <div class="ew-cc-actions">
            ${this.canWrite ? html`
              <button type="button" class="nx-action-btn nx-btn-sm" @click=${this._restore}>Restore</button>
            ` : nothing}
            <button type="button" class="nx-action-btn-icon nx-btn-sm ew-cc-close-btn" aria-label="Close" @click=${this._close}>
              <svg class="icon" viewBox="0 0 20 20" aria-hidden="true">
                <use href="${ICON_CLOSE}#icon"></use>
              </svg>
            </button>
          </div>
        </div>
        ${this.renderBody()}
    `;
  }

  render() {
    const { label, detail } = this._sides[this.previewSide];
    const name = detail ? `${label} (${detail})` : label;
    return this.embedded
      ? html`<section class="ew-cc-embedded" role="region" aria-label="Content comparison">${this.renderContent()}</section>`
      : html`<nx-popover role="dialog" aria-modal="true" aria-label="Compare with ${name}">${this.renderContent()}</nx-popover>`;
  }
}

customElements.define('ew-canvas-compare', EwCanvasCompare);
