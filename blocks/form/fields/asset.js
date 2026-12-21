import { LitElement, html, nothing } from 'da-lit';
import { getNx2 } from '../../../scripts/utils.js';
import { icon } from '../icons.js';
import './button.js';
import { findAssetType } from '../assets/asset-types.js';
import { CANCELLED } from '../assets/constants.js';
import {
  decodeHrefForDisplay,
  describeAsset,
  extensionOf,
  resolveUsableHref,
  splitHrefForDisplay,
} from '../assets/media.js';
import defaults from './defaults.js';

/** The base URL nx2 modules are loaded from. */
const nx2 = getNx2();
const [{ loadStyle }] = await Promise.all([
  import(`${nx2}/utils/utils.js`),
  // Define `nx-dialog` and `nx-menu`.
  import(`${nx2}/blocks/shared/dialog/dialog.js`),
  import(`${nx2}/blocks/shared/menu/menu.js`),
]);

/** The stylesheets of the field and of nx2 forms, adopted by its shadow root. */
const [style, formStyle, spinnerStyle] = await Promise.all([
  loadStyle(import.meta.url),
  loadStyle(`${nx2}/styles/form.css`),
  loadStyle(`${nx2}/styles/spinner.css`),
]);

/** The tag name the field is registered as. */
const ELEMENT_NAME = 'ew-form-asset';

/** The visible and accessible texts of the field. */
const LABELS = {
  replace: 'Replace',
  remove: 'Remove',
  cancel: 'Cancel',
  copy: 'Copy URL',
  copied: 'URL copied',
  adding: 'Adding asset',
  dropLabel: 'Upload',
  dropHint: 'Drag and drop here',
  or: 'or',
  select: 'Select',
  pickFrom: 'Browse',
  fileBadge: 'file',
  removeTitle: 'Remove asset?',
  removeBody: 'The asset will be removed from this field.',
  altText: 'Alt text',
  editAltText: 'Edit alt text',
  altTextPlaceholder: 'Describe the image',
  save: 'Save',
};

/** The error and hint messages of the field. */
const MESSAGES = {
  failed: 'The file could not be added.',
  noSource: 'No source is available for this field.',
  unusableResult: 'The selected file did not return a usable URL.',
  altTextRequired: 'Alt text is required.',
};

/** Where the source menu opens relative to its trigger. */
const MENU_PLACEMENT = 'below-end';

/** The elements of the shadow root the field queries or focuses. */
const SELECTORS = {
  fileInput: '.file-input',
  removeButton: '.asset-remove',
  removeDialog: '.asset-remove-dialog',
  altTextButton: '.asset-alt-edit',
  altTextDialog: '.asset-alt-dialog',
  sourceTrigger: '.asset-source-trigger',
};

/** The icons of the sources, by source id. Other sources show the replace icon. */
const SOURCE_ICONS = {
  upload: 'upload',
  'aem-assets': 'cloud',
};

/**
 * Renders the mark that flags a required value.
 * @param {boolean} required Whether the value is required.
 * @returns {import('da-lit').TemplateResult|typeof nothing} The mark, or nothing.
 */
function renderRequiredMark(required) {
  if (!required) {
    return nothing;
  }
  return html`<span class="form-required">*</span>`;
}

/**
 * A form field that holds the URL of an image or file. Authors select the asset from one
 * of the field's sources, and image fields can also hold its alt text.
 * @property {string} [value] The stored asset URL.
 * @property {string} [altText] The alt text of the asset.
 * @property {string} [assetType] The name of the accepted asset type, see `ASSET_TYPES`.
 * @property {boolean} acceptsAltText Whether the field holds alt text.
 * @property {boolean} altRequired Whether the alt text is required.
 * @property {string} [altError] The validation error of the alt text.
 * @property {string} [label] The field label.
 * @property {string} [description] The help text below the field.
 * @property {string} [error] The validation error of the value.
 * @property {boolean} required Whether the value is required.
 * @property {boolean} disabled Whether the field is read-only.
 * @property {object[]} [sources] The sources to select assets from, see
 *   `createAssetSources`.
 * @property {string} [previewOrigin] The origin that serves previews of site media.
 * @property {boolean} compact Whether the field is the short card, which is every field
 *   without the image preview panel. Derived from the value and the asset type, and
 *   reflected so the editor can align what sits beside the card.
 * @fires change When the value or the alt text changes.
 */
class FormAsset extends LitElement {
  static properties = {
    value: { type: String },
    altText: { type: String },
    assetType: { type: String },
    acceptsAltText: { type: Boolean },
    altRequired: { type: Boolean },
    altError: { type: String },
    label: { type: String },
    description: { type: String },
    error: { type: String },
    required: { type: Boolean },
    disabled: { type: Boolean, reflect: true },
    active: { type: Boolean, reflect: true },

    sources: { attribute: false },
    previewOrigin: { type: String },
    compact: { type: Boolean, reflect: true },

    _pending: { state: true },
    _selectionError: { state: true },
    _loadedPreviewSrc: { state: true },
    _failedPreviewSrc: { state: true },
    _confirmingRemove: { state: true },
    _editingAltText: { state: true },
    _copied: { state: true },
    _dragging: { state: true },
  };

  /** Results of an older request are ignored once a newer one starts or the value changes. */
  _activeRequestId = 0;

  /** The asset the author selected last, which keeps its name while it is the value. */
  _selection;

  /** The display details of the current value, see `describeAsset`. */
  _asset;

  /** Adopts the field stylesheets once the shadow root exists. */
  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [defaults, formStyle, spinnerStyle, style];
  }

  /** Drops a running selection and the open dialogs when the field leaves the page. */
  disconnectedCallback() {
    this._forgetSelection();
    this._confirmingRemove = false;
    this._editingAltText = false;
    super.disconnectedCallback();
  }

  /**
   * Describes the value before each render. A changed value resets the copy confirmation
   * and forgets a selection it no longer matches.
   * @param {Map<string, unknown>} changedProperties The properties that changed, with their
   *   previous values.
   */
  willUpdate(changedProperties) {
    if (changedProperties.has('value')) {
      this._resetCopied();
      if (this.value !== this._selection?.href) {
        this._forgetSelection();
      }
    }
    this._asset = describeAsset({
      href: this.value,
      name: this._selection?.name,
      previewOrigin: this.previewOrigin,
    });
    this.compact = !this._hasPreviewPanel;
  }

  /**
   * Lists the sources the field offers. A source limited to some asset types is hidden on
   * fields of other types.
   * @returns {object[]} The available sources, see `createAssetSources`.
   */
  get _availableSources() {
    return (this.sources ?? []).filter(({ assetTypes }) => !assetTypes
      || !this.assetType || assetTypes.includes(this.assetType));
  }

  /**
   * Answers whether the preview of the current value failed to load.
   * @returns {boolean} Whether the preview URL is the one that failed.
   */
  get _previewFailed() {
    const { previewHref } = this._asset;
    return !!previewHref && previewHref === this._failedPreviewSrc;
  }

  /**
   * Gives the preview URL of the current value, unless it failed to load.
   * @returns {string|undefined} The preview URL, or undefined.
   */
  get _previewSrc() {
    if (this._previewFailed) {
      return undefined;
    }
    return this._asset.previewHref;
  }

  /**
   * Answers whether the field expands to the preview panel. Fields of an asset type with
   * previews expand for a valid value until its preview fails to load. Everything else is
   * the short card.
   * @returns {boolean} Whether the preview panel shows.
   */
  get _hasPreviewPanel() {
    if (!findAssetType(this.assetType)?.showsPreview || !this.value || this.error) {
      return false;
    }
    return !this._previewFailed;
  }

  /**
   * Answers whether the author can select a new asset or edit the alt text now.
   * @returns {boolean} Whether the field is editable and no selection is running.
   */
  get _canChange() {
    return !this.disabled && !this._pending;
  }

  /**
   * Answers whether the author can clear the field now.
   * @returns {boolean} Whether the field can change and holds a value.
   */
  get _canRemove() {
    return this._canChange && !!this.value;
  }

  /**
   * Answers whether the field offers to edit alt text.
   * @returns {boolean} Whether the field holds alt text and has a value to describe.
   */
  get _offersAltText() {
    return !!this.acceptsAltText && !!this.value;
  }

  /**
   * Gives the alt text error to show. The engine's required message names no field, so a
   * missing alt text says what is missing.
   * @returns {string|undefined} The error, or undefined when the alt text is valid.
   */
  get _altTextError() {
    if (!this._offersAltText || !this.altError) {
      return undefined;
    }
    if (this.altRequired && !this.altText) {
      return MESSAGES.altTextRequired;
    }
    return this.altError;
  }

  /**
   * Explains why the field offers no source. An asset type can explain it better than the
   * generic hint.
   * @returns {string} The hint.
   */
  get _noSourceMessage() {
    return findAssetType(this.assetType)?.noSourceMessage ?? MESSAGES.noSource;
  }

  /**
   * Gives the text of the status that screen readers announce.
   * @returns {string} The progress or copy confirmation, or an empty string.
   */
  get _statusText() {
    if (this._pending) {
      return LABELS.adding;
    }
    if (this._copied) {
      return LABELS.copied;
    }
    return '';
  }

  /** Forgets the last selection and supersedes a running one, so its result is ignored. */
  _forgetSelection() {
    this._activeRequestId += 1;
    this._selection = undefined;
    this._selectionError = undefined;
    this._pending = false;
  }

  /**
   * Announces a new value or alt text. Native `change` events are not composed, so the host
   * emits its own.
   */
  _emitChange() {
    this.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  }

  /**
   * Moves the focus to an element of the field once it has rendered.
   * @param {string} selector The element to focus, see `SELECTORS`.
   * @returns {Promise<void>} Settles once the element is focused, or the field left the
   *   page.
   */
  async _focus(selector) {
    await this.updateComplete;
    if (this.isConnected) {
      const target = this.shadowRoot.querySelector(selector);
      // An `ew-form-button` keeps its button in its own shadow root.
      (target?.shadowRoot?.querySelector('button') ?? target)?.focus();
    }
  }

  /**
   * Lets the author pick a local file.
   * @param {string[]} types The accepted MIME types.
   * @returns {Promise<File|undefined>} The picked file, or undefined when the author
   *   cancelled.
   */
  _pickFile(types) {
    const input = this.shadowRoot.querySelector(SELECTORS.fileInput);
    input.accept = types.join(',');
    input.value = '';
    return new Promise((resolve) => {
      const listening = new AbortController();
      /** Stops listening and resolves with the picked file, if any. */
      const finish = () => {
        listening.abort();
        resolve(input.files?.[0]);
      };
      input.addEventListener('change', finish, { signal: listening.signal });
      input.addEventListener('cancel', finish, { signal: listening.signal });
      input.click();
    });
  }

  /**
   * Selects an asset from a source. Sources with file types first let the author pick a
   * local file.
   * @param {object} source The source, see `createAssetSources`.
   * @param {File} [dropped] A file the author dropped, which skips the file picker.
   * @returns {Promise<object>} The source result, an `error`, or `CANCELLED`.
   */
  async _runSource(source, dropped) {
    const request = { assetType: this.assetType };
    try {
      if (!source.fileTypes) {
        return await source.select(request);
      }

      const file = dropped ?? await this._pickFile(source.fileTypes);
      if (!file) {
        return CANCELLED;
      }

      return await source.select({ ...request, file });
    } catch (error) {
      return { error: error?.message || MESSAGES.failed };
    }
  }

  /**
   * Stores the selected asset, or shows why the selection failed.
   * @param {object} result The source result, see `_runSource`.
   */
  _applyResult(result) {
    if (result.cancelled) {
      return;
    }
    if (result.error || !result.href) {
      this._selectionError = result.error || MESSAGES.unusableResult;
      return;
    }

    this._selection = { href: result.href, name: result.name };
    this.value = result.href;
    // A new asset needs its own description, so the alt text comes from the source or
    // starts empty.
    this.altText = this.acceptsAltText ? result.alt : undefined;
    this._emitChange();
  }

  /**
   * Selects an asset from a source and stores it, unless a newer request superseded it.
   * @param {object} [source] The source, see `createAssetSources`.
   * @param {File} [dropped] A file the author dropped on the field.
   * @returns {Promise<void>} Settles once the result is applied or superseded.
   */
  async _selectFrom(source, dropped) {
    if (!this._canChange || !source) {
      return;
    }

    this._activeRequestId += 1;
    const requestId = this._activeRequestId;
    this._pending = true;
    this._selectionError = undefined;

    const result = await this._runSource(source, dropped);

    // A newer selection or a cleared field superseded this request.
    if (requestId !== this._activeRequestId) {
      return;
    }

    this._pending = false;
    this._applyResult(result);
    this._focus(SELECTORS.sourceTrigger);
  }

  /**
   * Finds the source that takes a local file, which is where dropped files go.
   * @returns {object|undefined} The source, if the field offers one.
   */
  get _dropSource() {
    return this._availableSources.find(({ fileTypes }) => fileTypes);
  }

  /**
   * Answers whether the field takes dropped files, which its empty state signals.
   * @returns {boolean} Whether the field offers an upload and is editable.
   */
  get _acceptsDrops() {
    return !this.disabled && !!this._dropSource;
  }

  /**
   * Lists the classes of the card.
   * @returns {string} The classes, which tell its layout and state.
   */
  get _cardClass() {
    return [
      'asset',
      this.compact ? '' : 'has-preview',
      this._dragging ? 'is-dragging' : '',
      this._acceptsDrops ? 'accepts-drop' : '',
    ].filter(Boolean).join(' ');
  }

  /**
   * Answers whether a drag carries files the field can take now.
   * @param {DragEvent} event The drag event.
   * @returns {boolean} Whether the field accepts the drop.
   */
  _acceptsDrag(event) {
    return this._canChange && !!this._dropSource
      && [...(event.dataTransfer?.types ?? [])].includes('Files');
  }

  /** Marks the field as a drop target while a file is dragged over it. @param {DragEvent} event */
  _onDragOver(event) {
    if (!this._acceptsDrag(event)) {
      return;
    }
    event.preventDefault();
    this._dragging = true;
  }

  /** Clears the drop target mark once the drag leaves the field. @param {DragEvent} event */
  _onDragLeave(event) {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      this._dragging = false;
    }
  }

  /** Selects the first dropped file through the upload source. @param {DragEvent} event */
  _onDrop(event) {
    this._dragging = false;
    if (!this._acceptsDrag(event)) {
      return;
    }
    event.preventDefault();
    const [file] = event.dataTransfer.files;
    if (file) {
      this._selectFrom(this._dropSource, file);
    }
  }

  /**
   * Selects from the source the author chose in a source menu.
   * @param {CustomEvent<{ id: string }>} event The menu's `select` event, which carries the
   *   id of the source.
   */
  _onSourceSelect({ detail: { id } }) {
    this._selectFrom(this._availableSources.find((source) => source.id === id));
  }

  /** Asks the author to confirm clearing the field. */
  _openRemoveDialog() {
    if (this._canRemove) {
      this._confirmingRemove = true;
    }
  }

  /** Closes the remove dialog. */
  _closeRemoveDialog() {
    this.shadowRoot.querySelector(SELECTORS.removeDialog)?.close();
  }

  /** Returns the focus once the remove dialog closes, to the select button when cleared. */
  _onRemoveDialogClose() {
    this._confirmingRemove = false;
    this._focus(this.value ? SELECTORS.removeButton : SELECTORS.sourceTrigger);
  }

  /** Clears the field and its alt text. Clearing never deletes the file at its source. */
  _confirmRemove() {
    if (this._canRemove) {
      this._forgetSelection();
      this.value = undefined;
      this.altText = undefined;
      this._emitChange();
    }
    this._closeRemoveDialog();
  }

  /** Opens the dialog that edits the alt text. */
  _openAltTextDialog() {
    if (this._canChange) {
      this._editingAltText = true;
    }
  }

  /** Closes the alt text dialog. */
  _closeAltTextDialog() {
    this.shadowRoot.querySelector(SELECTORS.altTextDialog)?.close();
  }

  /** Returns the focus to the alt text button once the dialog closes. */
  _onAltTextDialogClose() {
    this._editingAltText = false;
    this._focus(SELECTORS.altTextButton);
  }

  /**
   * Stores the alt text from the dialog form. Blank alt text is stored as no alt text.
   * @param {SubmitEvent} event The form's `submit` event.
   */
  _saveAltText(event) {
    event.preventDefault();
    this.altText = event.target.elements.altText.value.trim() || undefined;
    this._emitChange();
    this._closeAltTextDialog();
  }

  /**
   * Gives the usable URL of the asset. Relative Media Bus paths resolve against the preview
   * origin once it is known.
   * @returns {string} The usable URL, or the stored value as a fallback.
   */
  get _usableHref() {
    return resolveUsableHref({ href: this.value, previewOrigin: this.previewOrigin });
  }

  /**
   * Copies the usable asset URL. Relative Media Bus paths copy as resolved preview URLs,
   * while external URLs copy as stored.
   * @returns {Promise<void>} Settles once copied, or when the clipboard refused.
   */
  async _copyValue() {
    try {
      await navigator.clipboard.writeText(this._usableHref);
    } catch {
      return;
    }
    this._copied = true;
  }

  /** Hides the copy confirmation, which stays until the pointer or focus leaves the button. */
  _resetCopied() {
    this._copied = false;
  }

  /**
   * Remembers the loaded preview, so it fades in.
   * @param {Event} event The preview image's `load` event.
   */
  _onPreviewLoad(event) {
    this._loadedPreviewSrc = event.currentTarget.getAttribute('src');
  }

  /**
   * Remembers the failed preview, so the field falls back to a single row.
   * @param {Event} event The preview image's `error` event.
   */
  _onPreviewError(event) {
    this._failedPreviewSrc = event.currentTarget.getAttribute('src');
  }

  /**
   * Renders the field label with its required mark.
   * @returns {import('da-lit').TemplateResult|typeof nothing} The label, or nothing without
   *   one.
   */
  _renderLabel() {
    if (!this.label) {
      return nothing;
    }
    return html`<label id="asset-label">${this.label}${renderRequiredMark(this.required)}</label>`;
  }

  /**
   * Adds the spinner to a busy trigger. The spinner is only visual, the status outside
   * the buttons announces progress.
   * @param {import('da-lit').TemplateResult} content The trigger content.
   * @returns {import('da-lit').TemplateResult} The content, with the spinner while busy.
   */
  _renderTriggerContent(content) {
    if (!this._pending) {
      return content;
    }
    return html`${content}<span class="nx-loading-spinner" aria-hidden="true"></span>`;
  }

  /**
   * Names an option: the one that takes local files uploads, the others browse their source.
   * @param {object} source The source, see `createAssetSources`.
   * @returns {string} The label.
   */
  _optionLabel(source) {
    return source === this._dropSource ? LABELS.dropLabel : `${LABELS.pickFrom} ${source.label}`;
  }

  /**
   * Renders one button that selects from a source, with the icon of the source.
   * @param {object} source The source, see `createAssetSources`.
   * @returns {import('da-lit').TemplateResult} The button.
   */
  _renderSourceButton(source) {
    return html`
      <ew-form-button variant="secondary" data-source=${source.id}
        class="asset-option asset-source-trigger${this._pending ? ' is-pending' : ''}"
        ?disabled=${!this._canChange} @click=${() => this._selectFrom(source)}>
        ${this._renderTriggerContent(html`
          ${icon(SOURCE_ICONS[source.id] ?? 'replace', 'asset-option-icon')}
          <span class="asset-option-label">${this._optionLabel(source)}</span>`)}
      </ew-form-button>
    `;
  }

  /**
   * Lists the sources as items of a menu, see `nx-menu`.
   * @returns {object[]} The menu items, which carry the id of their source.
   */
  get _sourceItems() {
    return this._availableSources.map((source) => ({
      id: source.id,
      label: this._optionLabel(source),
      icon: SOURCE_ICONS[source.id] ?? 'replace',
    }));
  }

  /**
   * Renders the menu button that offers every source of an empty field.
   * @returns {import('da-lit').TemplateResult} The button, wrapped in its menu.
   */
  _renderSelect() {
    return html`
      <nx-menu placement=${MENU_PLACEMENT} .items=${this._sourceItems}
        @select=${this._onSourceSelect}>
        <ew-form-button slot="trigger" variant="secondary"
          class="asset-option asset-source-trigger${this._pending ? ' is-pending' : ''}"
          ?disabled=${!this._canChange}>
          ${this._renderTriggerContent(html`
            <span class="asset-option-label">${LABELS.select}</span>
            ${icon('chevronDown', 'asset-option-icon')}`)}
        </ew-form-button>
      </nx-menu>
    `;
  }

  /**
   * Renders the hint that files can be dropped, with the icon of the asset type.
   * @returns {import('da-lit').TemplateResult} The hint.
   */
  _renderDropHint() {
    const iconName = this.assetType === 'image' ? 'image' : 'file';
    return html`
      <span class="asset-hint">
        ${icon(iconName, 'asset-hint-icon')}
        <span class="asset-hint-text">${LABELS.dropHint} ${LABELS.or}</span>
      </span>
    `;
  }

  /**
   * Renders an empty field as one sentence. A field that takes dropped files reads
   * "Drag and drop here or", followed by the select menu, or by the button of its source
   * when it has only one. Without a source to select from, or when read-only, the card
   * stays blank.
   * @returns {import('da-lit').TemplateResult} The empty state.
   */
  _renderEmpty() {
    const sources = this._availableSources;
    if (!sources.length || this.disabled) {
      return html`<div class="asset-empty-row"></div>`;
    }
    const action = sources.length > 1 ? this._renderSelect()
      : this._renderSourceButton(sources[0]);
    return html`
      <div class="asset-empty-row">
        ${this._dropSource ? this._renderDropHint() : nothing}
        ${action}
      </div>`;
  }

  /**
   * Renders the button that copies the URL. Copying only reads the value, so it stays
   * available in read-only fields.
   * @returns {import('da-lit').TemplateResult} The copy button.
   */
  _renderCopyButton() {
    const label = this._copied ? LABELS.copied : LABELS.copy;
    return html`
      <button type="button" class="asset-copy asset-icon-button" title=${label} aria-label=${label}
        @click=${this._copyValue} @pointerleave=${this._resetCopied} @blur=${this._resetCopied}
        >${icon(this._copied ? 'copied' : 'copy')}</button>
    `;
  }

  /**
   * Renders the button that opens the alt text dialog.
   * @returns {import('da-lit').TemplateResult|typeof nothing} The button, or nothing when
   *   the field offers no alt text.
   */
  _renderAltTextButton() {
    if (!this._offersAltText) {
      return nothing;
    }
    return html`
      <button type="button" class="asset-alt-edit asset-icon-button" title=${LABELS.editAltText}
        aria-label=${LABELS.editAltText} ?disabled=${!this._canChange}
        @click=${this._openAltTextDialog}>${icon('altText')}</button>
    `;
  }

  /**
   * Renders the button that replaces the asset, as the trigger of the source menu when
   * there are several sources.
   * @returns {import('da-lit').TemplateResult} The replace button, wrapped in the menu when
   *   there are several sources.
   */
  _renderReplaceButton() {
    const [source] = this._availableSources;
    const hasMenu = this._availableSources.length > 1;
    const button = html`
      <button type="button" slot=${hasMenu ? 'trigger' : nothing}
        class="asset-source-trigger asset-icon-button${this._pending ? ' is-pending' : ''}"
        title=${LABELS.replace} aria-label=${LABELS.replace}
        ?disabled=${!this._canChange || !source}
        @click=${hasMenu ? undefined : () => this._selectFrom(source)}
        >${this._renderTriggerContent(icon('replace'))}</button>
    `;
    if (!hasMenu) {
      return button;
    }
    return html`
      <nx-menu placement=${MENU_PLACEMENT} .items=${this._sourceItems}
        @select=${this._onSourceSelect}>${button}</nx-menu>
    `;
  }

  /**
   * Renders the button that asks to remove the asset.
   * @returns {import('da-lit').TemplateResult} The remove button.
   */
  _renderRemoveButton() {
    return html`
      <button type="button" class="asset-remove asset-icon-button" title=${LABELS.remove}
        aria-label=${LABELS.remove} ?disabled=${!this._canRemove}
        @click=${this._openRemoveDialog}>${icon('remove')}</button>
    `;
  }

  /**
   * Renders one status that is always present, so screen readers announce its changes. It
   * stays outside the buttons and the busy group, which can both hide announcements.
   * @returns {import('da-lit').TemplateResult} The status.
   */
  _renderStatus() {
    return html`<span class="asset-status" role="status">${this._statusText}</span>`;
  }

  /**
   * Renders the preview image, which fades in once loaded.
   * @param {string} previewSrc The preview URL.
   * @returns {import('da-lit').TemplateResult} The image.
   */
  _renderPreviewImage(previewSrc) {
    return html`<img class=${previewSrc === this._loadedPreviewSrc ? 'is-loaded' : ''}
      src=${previewSrc} alt="" @load=${this._onPreviewLoad} @error=${this._onPreviewError}>`;
  }

  /**
   * Renders what stands for the asset: the preview panel with the file type badge, or the
   * short card's tile with the file icon. The image covers either once loaded.
   * @returns {import('da-lit').TemplateResult} The preview.
   */
  _renderPreview() {
    const previewSrc = this._hasPreviewPanel ? this._previewSrc : undefined;
    const extension = extensionOf(this._asset.name) || LABELS.fileBadge;
    return html`
      <div class="asset-preview">
        ${this._hasPreviewPanel
    ? html`<span class="asset-file-type">${extension}</span>`
    : html`<span class="asset-preview-icon">${icon('file')}</span>`}
        ${previewSrc ? this._renderPreviewImage(previewSrc) : nothing}
      </div>
    `;
  }

  /**
   * Renders the stored URL, split so its file name stays visible when cut. Omits `#`
   * fragments from the row and puts the usable URL in `title`.
   * @returns {import('da-lit').TemplateResult} The URL label.
   */
  _renderUrl() {
    const title = decodeHrefForDisplay(this._usableHref);
    const { base, stem, tail } = splitHrefForDisplay(this.value);
    const fragmentStart = tail.indexOf('#');
    const withoutFragment = fragmentStart === -1 ? tail : tail.slice(0, fragmentStart);
    // The query can be long, as with delivery parameters. It gives way first, so the
    // file name stays readable.
    const queryStart = withoutFragment.indexOf('?');
    const extension = queryStart === -1 ? withoutFragment : withoutFragment.slice(0, queryStart);
    const query = queryStart === -1 ? '' : withoutFragment.slice(queryStart);
    const stemSpan = html`<span class="asset-url-stem">${stem}</span>`;
    const tailSpan = html`<span class="asset-url-tail">${extension}</span>`;
    const fileSpan = html`<span class="asset-url-file">${stemSpan}${tailSpan}</span>`;
    const querySpan = query ? html`<span class="asset-url-query">${query}</span>` : nothing;
    // Only a file name with an extension stands alone. Other last segments, such as a
    // video's `play` or a query, need the URL before them to mean anything.
    const nameOnly = extension.startsWith('.');
    const baseSpan = nameOnly ? nothing : html`<span class="asset-url-base">${base}</span>`;
    return html`<span class="asset-url" title=${title}
      >${baseSpan}${fileSpan}${querySpan}</span>`;
  }

  /**
   * Renders the row with the URL and its actions.
   * @returns {import('da-lit').TemplateResult} The row.
   */
  _renderRow() {
    return html`
      <div class="asset-row">
        ${this._renderUrl()}
        <div class="asset-actions">
          ${this._renderCopyButton()}
          ${this._renderAltTextButton()}
          ${this._renderReplaceButton()}
          ${this._renderRemoveButton()}
        </div>
      </div>
    `;
  }

  /**
   * Renders the dialog that edits the alt text.
   * @returns {import('da-lit').TemplateResult|typeof nothing} The dialog, or nothing while
   *   closed.
   */
  _renderAltTextDialog() {
    if (!this._editingAltText) {
      return nothing;
    }
    return html`
      <nx-dialog class="asset-alt-dialog" title=${LABELS.editAltText}
        @close=${this._onAltTextDialogClose}>
        <form id="asset-alt-form" class="asset-alt-form" @submit=${this._saveAltText}>
          <label for="asset-alt-input">${LABELS.altText}${renderRequiredMark(this.altRequired)}</label>
          <input id="asset-alt-input" name="altText" class="nx-input" type="text" autocomplete="off"
            autofocus placeholder=${LABELS.altTextPlaceholder} .value=${this.altText ?? ''}>
        </form>
        <button slot="actions" type="button" class="nx-form-btn-secondary"
          @click=${this._closeAltTextDialog}>${LABELS.cancel}</button>
        <button slot="actions" type="submit" form="asset-alt-form"
          class="asset-alt-save nx-form-btn-primary">${LABELS.save}</button>
      </nx-dialog>
    `;
  }

  /**
   * Renders the dialog that confirms clearing the field.
   * @returns {import('da-lit').TemplateResult|typeof nothing} The dialog, or nothing while
   *   closed.
   */
  _renderRemoveDialog() {
    if (!this._confirmingRemove) {
      return nothing;
    }
    return html`
      <nx-dialog class="asset-remove-dialog" title=${LABELS.removeTitle}
        @close=${this._onRemoveDialogClose}>
        <p>${LABELS.removeBody}</p>
        <button slot="actions" type="button" class="nx-form-btn-secondary" autofocus
          @click=${this._closeRemoveDialog}>${LABELS.cancel}</button>
        <button slot="actions" type="button" class="asset-remove-confirm nx-form-btn-primary"
          @click=${this._confirmRemove}>${LABELS.remove}</button>
      </nx-dialog>
    `;
  }

  /**
   * Renders the most pressing message, errors before hints.
   * @returns {import('da-lit').TemplateResult|typeof nothing} The message, or nothing.
   */
  _renderMessage() {
    if (this._selectionError) {
      return html`<p role="alert" class="form-field-error">${this._selectionError}</p>`;
    }
    if (this.error) {
      return html`<p class="form-field-error">${this.error}</p>`;
    }
    if (this._altTextError) {
      return html`<p class="form-field-error">${this._altTextError}</p>`;
    }
    if (this.sources && !this._availableSources.length && !this.disabled) {
      return html`<p class="form-field-description">${this._noSourceMessage}</p>`;
    }
    if (this.description) {
      return html`<p class="form-field-description">${this.description}</p>`;
    }
    return nothing;
  }

  /**
   * Renders the field, its status and message, the hidden file input and open dialogs.
   * @returns {import('da-lit').TemplateResult} The field.
   */
  render() {
    const invalid = this.error || this._selectionError || this._altTextError;
    return html`
      <div class="form-field${invalid ? ' has-error' : ''}">
        ${this._renderLabel()}
        <div class=${this._cardClass}
          role="group" aria-labelledby=${this.label ? 'asset-label' : nothing}
          aria-busy=${this._pending ? 'true' : 'false'}
          @dragenter=${this._onDragOver} @dragover=${this._onDragOver}
          @dragleave=${this._onDragLeave} @drop=${this._onDrop}>
          ${this.value ? html`${this._renderPreview()}${this._renderRow()}` : this._renderEmpty()}
        </div>
        ${this._renderStatus()}
        ${this._renderMessage()}
      </div>
      <input class="file-input" type="file" hidden>
      ${this._renderRemoveDialog()}
      ${this._renderAltTextDialog()}
    `;
  }
}

if (!customElements.get(ELEMENT_NAME)) {
  customElements.define(ELEMENT_NAME, FormAsset);
}

export default FormAsset;
