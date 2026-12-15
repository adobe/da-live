import { LitElement, html, nothing } from 'da-lit';
import { getNx, getNx2 } from '../../../scripts/utils.js';
import { SHOW } from './ew-canvas-compare.js';

const { loadStyle } = await import(`${getNx()}/utils/utils.js`);
const style = await loadStyle(import.meta.url);
const buttons = await loadStyle(`${getNx2()}/styles/buttons.css`);

const NAMED_OPERANDS = {
  live: { label: 'Live', icon: 'publish' },
  document: { label: 'Current document', icon: 'fileuser' },
  preview: { label: 'Preview', icon: 'preview' },
};

function operandSide(operand = 'live') {
  if (NAMED_OPERANDS[operand]) return NAMED_OPERANDS[operand];
  const parts = operand.replace(/\.html$/, '').split('/').filter(Boolean);
  const snapshot = parts.indexOf('.snapshots');
  const label = snapshot >= 0 && parts[snapshot + 1]
    ? `Snapshot: ${parts[snapshot + 1]}` : parts.at(-1);
  return { label, detail: operand, icon: 'filetext' };
}

export function comparisonSides(baseline, candidate) {
  const sides = { baseline: operandSide(baseline), candidate: operandSide(candidate) };
  if (sides.baseline.label === sides.candidate.label && sides.baseline.detail) {
    const { baseline: base, candidate: next } = sides;
    sides.baseline = { ...base, label: base.detail };
    sides.candidate = { ...next, label: next.detail ?? next.label };
  }
  return sides;
}

class EwComparison extends LitElement {
  static properties = {
    candidate: { type: String },
    baseline: { type: String },
    path: { type: String },
    diffDom: { attribute: false },
    loading: { state: true },
    error: { state: true },
    stale: { state: true },
    identical: { state: true },
    missingLive: { state: true },
    loadedAt: { state: true },
    view: { state: true },
  };

  constructor() {
    super();
    this.loading = true;
    this.view = { show: SHOW.both, diff: true };
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [buttons, style];
  }

  focusHeading() {
    this.shadowRoot.querySelector('h2')?.focus();
  }

  render() {
    return html`
      <section class="comparison" aria-label="Page comparison" @keydown=${(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          this.onClose();
        }
      }}>
        <header>
          <div><h2 tabindex="-1">Review changes</h2><p class="path">${this.path}</p></div>
          <button class="nx-action-btn nx-btn-sm" ?disabled=${this.loading} @click=${() => this.onRefresh()}>Refresh comparison</button>
          ${!this.diffDom ? html`<button class="nx-action-btn nx-btn-sm" @click=${() => this.onClose()}>Close</button>` : nothing}
        </header>
        <div class="status" role="status" aria-live="polite">
          ${this.loading ? 'Loading comparison…' : nothing}
          ${this.error ? html`<p class="error">${this.error}</p>` : nothing}
          ${this.stale ? html`<p class="stale">The document changed. Refresh to review the latest edits.</p>` : nothing}
          ${this.missingLive ? html`<p>This page is not published yet. All content is new.</p>` : nothing}
          ${this.identical ? html`<p>No content differences.</p>` : nothing}
          ${this.loadedAt ? html`<p>Compared at ${this.loadedAt}.</p>` : nothing}
        </div>
        ${this.diffDom ? html`
          <ew-canvas-compare .embedded=${true} .show=${this.view.show} .diff=${this.view.diff}
            .sides=${comparisonSides(this.baseline, this.candidate)}
            .diffDom=${this.diffDom} .canWrite=${false}
            @close=${() => this.onClose()}
            @view-change=${(e) => { this.view = e.detail; }}></ew-canvas-compare>
        ` : nothing}
      </section>`;
  }
}

customElements.define('ew-comparison', EwComparison);
