import { LitElement, html, nothing } from 'da-lit';
import { getNx } from '../../../scripts/utils.js';
import { formEvents } from '../events.js';
import { viewPickerItems } from '../utils/views.js';

await import(`${getNx()}/blocks/shared/picker/picker.js`);

/**
 * The Views picker at the end of the header, like the Panels picker of the tools panel: a check
 * after each view pinned as a header tab. Pinning a view also opens it.
 */
class ViewPicker extends LitElement {
  static properties = { _state: { state: true } };

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    this._unsubscribe = formEvents.viewState.subscribe((state) => { this._state = state; });
  }

  disconnectedCallback() {
    this._unsubscribe?.();
    this._unsubscribe = null;
    super.disconnectedCallback();
  }

  _onChange = (event) => {
    const { value, selected } = event.detail;
    const tab = this._state?.tabs?.find((t) => t.key === value);
    if (!tab) return;
    formEvents.viewRequest.emit({ pin: tab.key, pinned: selected });
    if (selected) formEvents.viewRequest.emit(tab.view);
  };

  render() {
    const tabs = this._state?.tabs ?? [];
    if (!this._state?.ready || !tabs.length) return nothing;
    return html`<nx-picker class="form-view-picker"
      multiple
      .items=${viewPickerItems(tabs)}
      .values=${tabs.filter((tab) => tab.pinned).map((tab) => tab.key)}
      .labelOverride=${'Views'}
      placeholder="Views"
      placement="below-end"
      @change=${this._onChange}
    ></nx-picker>`;
  }
}

customElements.define('ew-form-view-picker', ViewPicker);
