import { LitElement, html, nothing } from 'da-lit';

import { createEngine } from '../../deps/da-sc-sdk/dist/index.js';
import { getNx2 } from '../../scripts/utils.js';
import { loadAssetSetup } from './assets/setup.js';
import { loadFormContext } from './utils/context.js';
import { checkHelix6 } from './utils/da-api.js';
import { syncDeliveryUrlMetas } from './utils/delivery-metas.js';
import { attachPersistence, htmlSerializer, serializeJson } from './utils/persistence.js';
import { loadPreviewOrigin } from './utils/preview.js';
import { LAYOUT, fetchFormExtensions, isView } from './utils/extensions-config.js';
import {
  MODE, documentViews, emptyPrefs, loadViewPrefs, pickView, pinTab, saveViewPrefs, splitView,
  tabKey, viewMode, viewTabs,
} from './utils/views.js';
import { SPLIT, loadSplit, saveSplit, splitAfterKey, splitAtPointer } from './utils/split.js';
import { detailsFromContext } from './utils/source.js';
import { addRecentFile } from '../shared/recent-files.js';
import { NAV_ORIGIN, VIEW, formEvents } from './events.js';
import { fieldValue, isLeafField, sameValue } from './utils/field-value.js';

import './views/editor.js';
import './views/preview.js';
// Fields the shell renders directly (schema selector + messages); the editor
// imports the rest.
import './fields/button.js';
import './fields/picker.js';

const { hashChange, loadStyle } = await import(`${getNx2()}/utils/utils.js`);

/** The stylesheet of the form, adopted by its shadow root. */
const style = await loadStyle(import.meta.url);

/** The tag name the form is registered as. */
const ELEMENT_NAME = 'ew-form-editor';

/** The pointer of the document's data, which is selected when a form starts. */
const DATA_POINTER = '/data';

/** The form statuses that edit or pick a schema, so asset fields can appear. */
const ASSET_CONTEXT_STATUSES = new Set(['ready', 'select-schema']);

/** Tells screen reader users that a link opens in a new tab. */
const NEW_TAB_HINT = html`<span class="ew-form-visually-hidden"> (opens in a new tab)</span>`;

/** The empty state when the site has no schemas. */
const NO_SCHEMAS = {
  title: 'No schemas available',
  reason: 'Structured content documents are based on a schema, and this site does not have one yet.',
};

/** The empty state when all schemas of the site are in an older format. */
const OUTDATED_SCHEMAS = {
  title: 'No supported schemas available',
  reason: 'The schemas on this site use an older format that is no longer supported.',
};

/** The da.live origin the form links back to. */
const DA_ORIGIN = 'https://da.live';

/** The schema editor app, which authors open to create or fix schemas on any site. */
const SCHEMA_EDITOR_URL = `${DA_ORIGIN}/app/adobe-rnd/aem-apps/tools/apps/schema-editor/schema-editor`;

/**
 * Converts the state `hashChange` emits, `{ org, site, path, fullpath }`, into the
 * element's `ctx`, `{ org, repo, path }` with `path` as the full `org/site/path` locator.
 * @param {{ org?: string, site?: string, path?: string, fullpath?: string }} [state] The
 *   hash state.
 * @returns {{ org: string, repo: string, path: string }|null} The editor context, or null
 *   when the hash names no document.
 */
function contextFromHashState(state) {
  if (!state?.org || !state?.site || !state?.path) {
    return null;
  }
  return { org: state.org, repo: state.site, path: state.fullpath.slice(1) };
}

/**
 * The structured content form of a DA document. It loads the document's schema and
 * content, renders the editor and preview, and saves every change.
 * @property {{ org: string, repo: string, path: string }} [ctx] The editor context, where
 *   `path` is the full `org/site/path` locator. The Experience Workspace host sets it, and
 *   `startRouting` derives it from the hash when the form runs standalone.
 */
class Form extends LitElement {
  static properties = {
    ctx: { attribute: false },

    _context: { state: true },
    _state: { state: true },
    _navigation: { state: true },
    _pendingSchemaId: { state: true },

    _assetSources: { state: true },
    _previewOrigin: { state: true },
    _view: { state: true },
    _extensions: { state: true },
    _prefs: { state: true },
    _split: { state: true },
  };

  constructor() {
    super();
    this._view = VIEW.CONTENT;
    this._extensions = [];
    this._prefs = emptyPrefs();
    this._split = loadSplit();
  }

  /** The views of the document, see `documentViews`; none until a document is ready. */
  _views() {
    if (this._context?.status !== 'ready') return [];
    return documentViews(this._extensions, this._context.schemaName);
  }

  /** The view on screen besides Content, if any. */
  _currentView() {
    return this._views().find((view) => view.id === this._view);
  }

  /**
   * Handles a request of the header: a view id to show, `{ pin, pinned }` to pin or unpin a
   * tab, or `{ split }` to show a `both` view next to the fields or alone. Ignored until a
   * document is ready.
   * @param {string|{ pin?: string, pinned?: boolean, split?: boolean }} request The request.
   */
  _onViewRequest = (request) => {
    if (this._context?.status !== 'ready') return;
    if (typeof request === 'string') this._setView(request);
    else if (request?.pin) this._pin(request.pin, request.pinned !== false);
    else if (typeof request?.split === 'boolean') this._setSplitView(request.split);
  };

  /**
   * Shows the fields alone or a view. The fields stay mounted, so switching keeps the engine,
   * the unsaved state and the scroll. A view of a group becomes the group's active member.
   * @param {string} id `VIEW.CONTENT` or the id of one of the document's views.
   */
  _setView(id) {
    if (id === VIEW.CONTENT) {
      this._view = id;
      return;
    }
    const view = this._views().find((v) => v.id === id);
    if (!view) return;
    this._savePrefs(pickView(this._prefs, view));
    this._view = id;
  }

  /** Pins or unpins a tab; unpinning the tab on screen goes back to Content. */
  _pin(key, pinned) {
    const views = this._views();
    if (!views.some((view) => tabKey(view) === key)) return;
    this._savePrefs(pinTab(this._prefs, key, pinned));
    const current = views.find((view) => view.id === this._view);
    if (!pinned && current && tabKey(current) === key) this._view = VIEW.CONTENT;
  }

  /** Shows the view on screen next to the fields, or alone; only for `both` views. */
  _setSplitView(split) {
    const view = this._currentView();
    if (view?.layout !== LAYOUT.BOTH) return;
    this._savePrefs(splitView(this._prefs, view, split));
  }

  _savePrefs(prefs) {
    if (prefs === this._prefs) return;
    this._prefs = prefs;
    saveViewPrefs({ org: this.ctx?.org, site: this.ctx?.repo }, prefs);
  }

  /**
   * Resizes the split view while the author drags the separator. Pointer capture keeps the
   * drag on the separator even over the preview frame, which would otherwise take the events.
   * @param {PointerEvent} event The press on the separator.
   */
  _onSplitPointerDown = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const workspace = handle.parentElement;
    const rect = workspace.getBoundingClientRect();
    handle.setPointerCapture(event.pointerId);
    workspace.toggleAttribute('data-resizing', true);
    const move = (e) => { this._split = splitAtPointer(e.clientX, rect); };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', () => {
      handle.removeEventListener('pointermove', move);
      workspace.removeAttribute('data-resizing');
      saveSplit(this._split);
    }, { once: true });
  };

  /** Resizes the split view with the arrow keys, Home and End; Enter restores half and half. */
  _onSplitKeyDown = (event) => {
    const split = splitAfterKey(event.key, this._split);
    if (split === null) return;
    event.preventDefault();
    this._split = split;
    saveSplit(split);
  };

  _onSplitReset = () => {
    this._split = SPLIT.initial;
    saveSplit(SPLIT.initial);
  };

  /** The site whose extensions are loaded, so the result of an older site is ignored. */
  _extensionsKey = null;

  /** Connects a view extension, see `connectFormExtension`; loaded with the first view. */
  _connect = null;

  /**
   * Loads the site's extensions and the author's view preferences for the site. The header
   * offers the extensions with the `view` experience as views.
   * @param {{ org: string, repo: string }} ctx The editor context.
   */
  async _loadExtensions({ org, repo } = {}) {
    const key = `${org}/${repo}`;
    if (key === this._extensionsKey) return;
    this._extensionsKey = key;
    this._prefs = loadViewPrefs({ org, site: repo });
    this._extensions = [];
    let extensions = [];
    try {
      extensions = (await fetchFormExtensions({ org, site: repo })).filter(isView);
      if (extensions.length) {
        const [{ connectFormExtension }] = await Promise.all([
          import('./tool-panel/extensions.js'),
          import('../shared/extensions/ew-panel-extension.js'),
        ]);
        this._connect = connectFormExtension;
      }
    } catch {
      extensions = [];
    }
    if (key !== this._extensionsKey) return;
    this._extensions = extensions;
  }

  // Reactive properties (declared in static properties) must NOT have class-
  // field initializers — they would shadow Lit's reactive setter. See
  // https://lit.dev/docs/components/properties/#avoiding-issues-with-class-fields

  /** Counts context loads, so results of an older load are ignored. */
  _loadVersion = 0;

  /** The details of the loaded document, see `detailsFromContext`. */
  _details = null;

  /** The SDK writer config asset fields are saved with, see `loadAssetSetup`. */
  _writerConfig = undefined;

  /** The engine of the loaded document, see `createEngine`. */
  _editor = null;

  /** Saves the document on change, see `attachPersistence`. */
  _persistence = null;

  /** Stops the hash subscription of standalone routing. */
  _unsubscribe = null;

  /** Stops the subscription to jump requests of the outline. */
  _unsubscribeJump = null;

  /** Stops the subscription to the value writes of extensions. */
  _unsubscribeValue = null;

  /** Stops the subscription to the flush requests of extensions. */
  _unsubscribeFlush = null;

  /** Stops the subscription to view requests of the header. */
  _unsubscribeView = null;

  /**
   * Re-renders on every engine state change. The engine has a single onChange slot, used
   * here for Lit reactivity, so the notification is forwarded to the persistence, which
   * saves when the document has actually changed.
   */
  _onChange = () => {
    if (!this._editor) {
      return;
    }

    this._state = this._editor.getState();
    this._persistence?.notify();
  };

  /**
   * Selects a field. The counter changes on every selection, so selecting the same field
   * again still scrolls to it.
   * @param {string} pointer The JSON pointer of the field.
   * @param {string|null} [origin] The view that made the selection, `editor` or `outline`.
   */
  _onSelect = (pointer, origin = null) => {
    if (!pointer) {
      return;
    }

    this._navigation = {
      pointer,
      origin,
      seq: (this._navigation?.seq ?? 0) + 1,
    };
  };

  /**
   * Reveals a field the outline or an extension asked for. An extension's request is answered
   * through `reply`: the field must exist in the open document. A view that hides the fields
   * makes room for them: Split when the view allows it, Content otherwise.
   * @param {{ pointer: string, origin?: string, reply?: (result: object) => void }} request
   */
  _onJumpRequest = ({ pointer, origin = NAV_ORIGIN.OUTLINE, reply }) => {
    if (origin !== NAV_ORIGIN.EXTENSION) {
      this._onSelect(pointer, origin);
      return;
    }
    if (this._context?.status !== 'ready' || !this._state) {
      reply?.({ ok: false, error: 'not-open' });
      return;
    }
    if (!this._state.model?.byPointer?.[pointer]) {
      reply?.({ ok: false, error: 'not-found' });
      return;
    }
    const view = this._currentView();
    if (view && viewMode(view, this._prefs) === MODE.FULL) {
      if (view.layout === LAYOUT.BOTH) this._setSplitView(true);
      else this._view = VIEW.CONTENT;
    }
    this._onSelect(pointer, origin);
    reply?.({ ok: true });
  };

  /**
   * Writes an extension's value into one field, as the author's input would: unsaved, then
   * saved by the persistence. The author's pending typing in the field is applied first, so
   * `expected` is checked against what the author sees and never silently overwritten.
   * @param {{ pointer: string, value: unknown, expected?: unknown, reply: Function }} request
   */
  _onValueRequest = ({ pointer, value, reply, ...rest }) => {
    const answer = (result) => reply?.(result);
    if (this._context?.status !== 'ready' || !this._editor) {
      answer({ ok: false, error: 'not-open' });
      return;
    }
    this.shadowRoot?.querySelector('ew-form-fields')?.flushPendingInput?.(pointer);
    const node = this._editor.getState().model?.byPointer?.[pointer];
    if (!node) {
      answer({ ok: false, error: 'not-found' });
      return;
    }
    if (!isLeafField(node)) {
      answer({ ok: false, error: 'unsupported' });
      return;
    }
    if (node.readonly) {
      answer({ ok: false, error: 'readonly' });
      return;
    }
    const next = fieldValue(node, value);
    if (next.error) {
      answer({ ok: false, error: next.error });
      return;
    }
    if ('expected' in rest && !sameValue(rest.expected, node.value)) {
      answer({ ok: false, error: 'conflict', value: node.value ?? null });
      return;
    }
    if (!sameValue(next.value, node.value)) this._editor.setField(pointer, next.value);
    answer({ ok: true, document: this._editor.getState().document });
  };

  /**
   * Applies the author's pending typing to the document, so it is saved before the form loads
   * another document or the page leaves.
   */
  _flushInput = () => {
    this.shadowRoot?.querySelector('ew-form-fields')?.flushPendingInput?.();
  };

  /** Adopts the form stylesheet once the shadow root exists. */
  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
    this._unsubscribeJump = formEvents.jumpRequest.subscribe(this._onJumpRequest);
    this._unsubscribeValue = formEvents.valueRequest.subscribe(this._onValueRequest);
    this._unsubscribeFlush = formEvents.flushRequest.subscribe(this._flushInput);
    this._unsubscribeView = formEvents.viewRequest.subscribe(this._onViewRequest);
  }

  /** Stops routing and saving when the form leaves the page. */
  disconnectedCallback() {
    this._unsubscribe?.();
    this._unsubscribe = null;
    this._unsubscribeJump?.();
    this._unsubscribeJump = null;
    this._unsubscribeValue?.();
    this._unsubscribeValue = null;
    this._unsubscribeFlush?.();
    this._unsubscribeFlush = null;
    this._unsubscribeView?.();
    this._unsubscribeView = null;
    this._persistence?.detach();
    this._persistence = null;
    syncDeliveryUrlMetas(false);
    formEvents.formState.emit(null);
    formEvents.viewState.emit({ view: VIEW.CONTENT, ready: false });
    super.disconnectedCallback();
  }

  /**
   * Subscribes the element's own `ctx` to the hash for standalone, nx2 served routing. The
   * Experience Workspace host pushes `ctx` directly instead and never calls this.
   */
  startRouting() {
    this._unsubscribe?.();
    this._unsubscribe = hashChange.subscribe((state) => {
      const context = contextFromHashState(state);
      if (context) {
        this.ctx = context;
      }
    });
  }

  /**
   * Leaves a view the document does not have, for example after navigating to a document of
   * another schema or to another site.
   * @param {Map<string, unknown>} changedProperties The properties that changed.
   */
  willUpdate(changedProperties) {
    if (!['_context', '_extensions'].some((key) => changedProperties.has(key))) return;
    if (this._view === VIEW.CONTENT || this._context?.status !== 'ready') return;
    if (!this._currentView()) this._view = VIEW.CONTENT;
  }

  /**
   * Loads the document whenever the editor context changes and broadcasts the state and
   * selection to the outline.
   * @param {Map<string, unknown>} changedProperties The properties that changed, with their
   *   previous values.
   */
  updated(changedProperties) {
    if (changedProperties.has('ctx')) {
      this._loadContext();
      if (this.ctx) this._loadExtensions(this.ctx);
    }
    // The outline in the tools panel lives outside this element's tree.
    if (changedProperties.has('_state')) {
      formEvents.formState.emit(this._state);
    }
    if (changedProperties.has('_navigation')) {
      formEvents.selectionState.emit(this._navigation);
    }
    // An update still pending when the form leaves must not undo the reset of the header.
    const viewChanged = ['_view', '_context', '_extensions', '_prefs']
      .some((key) => changedProperties.has(key));
    if (viewChanged && this.isConnected) {
      const views = this._views();
      const current = views.find((view) => view.id === this._view);
      formEvents.viewState.emit({
        view: this._view,
        ready: this._context?.status === 'ready',
        tabs: viewTabs(views, this._prefs, this._view),
        mode: viewMode(current, this._prefs),
        layout: current?.layout ?? null,
      });
    }
  }

  /**
   * Starts editing a document with its schema. Persistence attaches after the load, so the
   * loaded document is its baseline: later mutations save, the load itself does not.
   * @param {object} options The document to edit.
   * @param {object} options.schema The JSON schema of the document.
   * @param {object} options.json The document content.
   */
  _start({ schema, json }) {
    this._editor = createEngine({ schema, document: json, onChange: this._onChange });
    // Seeded rows run before persistence attaches, so they are part of the baseline and
    // do not save. Empty rows do not count toward minItems and are pruned on save.
    this._seedRequiredArrays();
    this._state = this._editor.getState();
    // The writer config is read on every save, because it loads after the form starts.
    this._persistence = attachPersistence(this._editor, {
      path: this._details?.fullpath,
      serialize: this._details?.hlx6
        ? serializeJson
        : htmlSerializer(() => this._writerConfig),
    });
    this._navigation = { pointer: DATA_POINTER, origin: null, seq: 0 };
  }

  /**
   * Adds empty rows to required arrays as a UI convenience, so authors see a row to fill
   * in. The SDK never seeds. Object groups are searched recursively, array items are not,
   * because they are dynamic and start empty.
   */
  _seedRequiredArrays() {
    /**
     * Seeds the rows of a required array, or searches the fields of an object.
     * @param {object} [node] A node of the engine's model.
     */
    const seed = (node) => {
      if (!node) {
        return;
      }

      if (node.kind === 'array' && node.required) {
        const targetCount = Math.max(node.minItems ?? 0, 1);
        const existingCount = node.items?.length ?? 0;
        for (let count = existingCount; count < targetCount; count += 1) {
          this._editor.addItem(node.pointer);
        }
      } else if (node.kind === 'object' && Array.isArray(node.children)) {
        node.children.forEach(seed);
      }
    };
    seed(this._editor.getState().model.root);
  }

  /**
   * Resets the form and loads the document of the current context, its schemas and
   * whether the JSON preview is enabled. A newer load supersedes this one.
   * @returns {Promise<void>} Settles once the document and its asset sources are loaded.
   */
  async _loadContext() {
    // The fields still hold the previous document's engine, so its typing saves there.
    this._flushInput();
    this._loadVersion += 1;
    const version = this._loadVersion;
    this._pendingSchemaId = '';
    this._state = null;
    this._editor = null;
    this._persistence?.detach();
    this._persistence = null;

    this._assetSources = undefined;
    this._previewOrigin = undefined;
    this._writerConfig = undefined;

    this._details = null;
    if (!detailsFromContext(this.ctx)) {
      syncDeliveryUrlMetas(false);
      this._context = undefined;
      return;
    }

    this._context = { status: 'loading', schemas: {} };
    const site = await checkHelix6({ owner: this.ctx.org, repo: this.ctx.repo });
    if (version !== this._loadVersion) {
      return;
    }
    // Without the site type the source format is unknown, so the form does not guess it.
    if (site.error) {
      this._context = { status: 'blocked', blocker: { type: 'load-failed' }, schemas: {} };
      return;
    }
    this._details = detailsFromContext(this.ctx, { hlx6: site.hlx6 });
    syncDeliveryUrlMetas(this._details.hlx6);
    addRecentFile(this._details.fullpath);

    this._context = { status: 'loading', schemas: {} };

    const context = await loadFormContext({ details: this._details });
    if (version !== this._loadVersion) {
      return;
    }

    this._context = context;
    if (context.status === 'ready') {
      this._start({ schema: context.schema, json: context.json });
    }

    if (ASSET_CONTEXT_STATUSES.has(context.status)) {
      await this._loadAssetContext(version);
    }
  }

  /**
   * Loads the asset setup and the preview origin of the document. They load
   * independently, so a slow preview login never delays the sources.
   * @param {number} version The load version the context belongs to.
   * @returns {Promise<void>} Settles once the sources are loaded.
   */
  async _loadAssetContext(version) {
    const { owner, repo } = this._details;
    /** Answers whether the load is still the latest one. */
    const isCurrent = () => version === this._loadVersion;

    loadPreviewOrigin({ owner, repo }).then((previewOrigin) => {
      if (isCurrent()) {
        this._previewOrigin = previewOrigin;
      }
    });

    const { sources, writerConfig } = await loadAssetSetup({ details: this._details, isCurrent });
    if (isCurrent()) {
      this._assetSources = sources;
      this._writerConfig = writerConfig;
    }
  }

  /**
   * Remembers the schema the author picked, until they create the document with it.
   * @param {Event} event The schema picker's `change` event.
   */
  _onPendingSchemaChange(event) {
    this._pendingSchemaId = event.currentTarget?.value ?? '';
  }

  /**
   * Starts a new document with the picked schema, its title set to the document name.
   * @returns {Promise<void>} Settles once the document is started.
   */
  async _applySelectedSchema() {
    const schemaName = this._pendingSchemaId;
    const schema = this._context?.schemas?.[schemaName];
    if (!schema || !schemaName) {
      return;
    }

    const json = {
      metadata: {
        title: this._details?.name ?? '',
        schemaName,
      },
      data: {},
    };

    this._context = {
      ...this._context,
      status: 'ready',
      schemaName,
      schema,
      json,
    };

    this._start({ schema, json });
  }

  /**
   * Links to the schema editor of the site.
   * TODO(EW): cross-app nav to the da.live schema editor. Revisit if EW should own schema
   * authoring rather than linking out.
   * @returns {string} The schema editor URL, for the site when it is known.
   */
  _schemaEditorHref() {
    const { owner, repo } = this._details ?? {};
    if (!owner || !repo) {
      return SCHEMA_EDITOR_URL;
    }
    return `${SCHEMA_EDITOR_URL}#/${owner}/${repo}`;
  }

  /**
   * Renders the link that opens the schema editor of the site in a new tab.
   * @param {{ label?: string, className?: string }} [options] The link text and the CSS class.
   * @returns {import('da-lit').TemplateResult} The link.
   */
  _renderSchemaEditorLink({
    label = 'Open Schema Editor',
    className = 'ew-form-schema-text-link',
  } = {}) {
    return html`<a
      class=${className}
      href=${this._schemaEditorHref()}
      target="_blank"
      rel="noopener noreferrer"
    >${label}${NEW_TAB_HINT}</a>`;
  }

  /**
   * Navigates to the da.live home of the site, keeping the current query.
   * TODO(EW): cross-app nav back to the da.live home. Revisit if EW should provide its own
   * "home" target.
   */
  _goHome() {
    const { owner, repo } = this._details ?? {};
    if (!owner || !repo) {
      return;
    }

    const query = window.location.search ?? '';
    window.location.href = `${DA_ORIGIN}${query}#/${owner}/${repo}`;
  }

  /**
   * Centers content in the form area.
   * @param {import('da-lit').TemplateResult} content The content to center.
   * @returns {import('da-lit').TemplateResult} The centered content.
   */
  _renderCentered(content) {
    return html`
      <div class="ew-form-wrapper ew-form-wrapper-centered">
        ${content}
      </div>
    `;
  }

  /**
   * Renders a centered message, such as why the document cannot be opened.
   * @param {string} [title] The message heading.
   * @param {string|import('da-lit').TemplateResult} body The message text.
   * @param {object} [options] The message settings.
   * @param {boolean} [options.showHomeAction] Whether a button leads back to the da.live
   *   home.
   * @param {string} [options.role] The ARIA role of the message.
   * @returns {import('da-lit').TemplateResult} The message.
   */
  _renderMessage(title, body, { showHomeAction = false, role = 'alert' } = {}) {
    return this._renderCentered(html`
      <div class="ew-form-schema-shell">
        <section class="ew-form-message" role=${role}>
          ${title ? html`<h2>${title}</h2>` : nothing}
          <p>${body}</p>
          ${showHomeAction ? html`
            <div class="ew-form-actions">
              <ew-form-button
                variant="secondary"
                @click=${() => this._goHome()}
              >Return to Home</ew-form-button>
            </div>
          ` : nothing}
        </section>
      </div>
    `);
  }

  /**
   * Explains why the document cannot be opened, by the blocker the context reports.
   * @returns {import('da-lit').TemplateResult} The message.
   */
  _renderBlocked() {
    const { blocker = {}, displayPath } = this._context ?? {};

    let title = 'Unable to open';
    let body = html`This resource could not be opened.`;

    if (blocker.type === 'missing-schema') {
      const schemaName = blocker.schemaName || '(empty)';
      title = 'Schema not found';
      body = html`
        No schema named <strong>${schemaName}</strong>.
        ${this._renderSchemaEditorLink()}
      `;
    } else if (blocker.type === 'outdated-schema') {
      title = 'Schema not supported';
      body = html`
        This page uses the schema <strong>${blocker.schemaName}</strong>, which is in an older
        format. On this site, the form opens a schema only when it has the shared Metadata and a
        Data group. To open this page, replace the schema with a schema in this format, then
        return here.
        ${this._renderSchemaEditorLink()}
      `;
    } else if (blocker.type === 'not-document' || blocker.type === 'not-form-content') {
      title = 'Unsupported resource';
      body = html`
        This resource${displayPath ? html` at <strong>${displayPath}</strong>` : nothing}
        is not Structured Content.
      `;
    } else if (blocker.type === 'no-access') {
      title = 'Access denied';
      body = html`
        You do not have access to this resource${displayPath ? html` at <strong>${displayPath}</strong>` : nothing}.
      `;
    } else if (blocker.type === 'load-failed') {
      title = 'Unable to load';
      body = html`This resource could not be loaded. Try again later.`;
    }

    return this._renderMessage(title, body);
  }

  /**
   * Renders the picker that starts a new document with one of the site's schemas.
   * @returns {import('da-lit').TemplateResult} The schema picker.
   */
  _renderSchemaSelector() {
    const schemas = this._context?.schemas ?? {};

    return html`
      <div class="ew-form-schema-shell">
        <h2 class="ew-form-schema-heading">Choose a schema</h2>
        <div class="ew-form-schema-form">
          <div class="ew-form-schema-select-group">
            <ew-form-picker
              hoist
              class="ew-form-schema-select"
              label="Schema"
              placeholder="Select a schema"
              .value=${this._pendingSchemaId ?? ''}
              @change=${this._onPendingSchemaChange}
            >
              <option value="">Select a schema</option>
              ${Object.entries(schemas).map(([id, schema]) => html`
                <option value="${id}">${schema?.title ?? id}</option>
              `)}
            </ew-form-picker>
            <p class="ew-form-schema-hint">
              To create a new schema, open
              ${this._renderSchemaEditorLink({ label: 'Schema Editor' })}.
            </p>
          </div>
          <ew-form-button
            variant="accent"
            class="ew-form-schema-start"
            ?disabled=${!this._pendingSchemaId}
            @click=${this._applySelectedSchema}
          >Create</ew-form-button>
        </div>
      </div>
    `;
  }

  /**
   * Asks the author to create a schema first, because the site has no schemas that the form
   * can open.
   * @param {{ title: string, reason: string }} message Tells the author why the form cannot
   *   start a document.
   * @returns {import('da-lit').TemplateResult} The message.
   */
  _renderNoSchemas({ title, reason }) {
    return this._renderMessage(
      title,
      html`${reason} Create a schema in the
        ${this._renderSchemaEditorLink({ label: 'Schema Editor' })}, then reopen this document.`,
      { role: 'status' },
    );
  }

  /**
   * Renders the editor of a started document, with the view on screen next to it or alone.
   * @returns {import('da-lit').TemplateResult|typeof nothing} The form, a message when the
   *   document has no structured content, or nothing before the engine starts.
   */
  _renderReady() {
    if (!this._state) {
      return nothing;
    }

    const root = this._state?.model?.root;
    if (!root) {
      return this._renderMessage(
        'Unavailable',
        'Structured content is unavailable for this document.',
        { showHomeAction: true },
      );
    }

    const view = this._currentView();
    const mode = viewMode(view, this._prefs);
    let side = nothing;
    if (view?.id === VIEW.JSON) {
      side = html`<section class="ew-form-side-pane ew-form-json-pane" aria-label=${view.label}>
        <ew-form-preview .state=${this._state}></ew-form-preview>
      </section>`;
    } else if (view) {
      side = html`<section class="ew-form-side-pane ew-form-extension-pane"
        aria-label=${view.label}>
        <ew-panel-extension .extension=${view.ext} .connect=${this._connect}>
        </ew-panel-extension>
      </section>`;
    }

    // The view keeps its place in the template between full and split, so its frame never
    // reloads when the author toggles Split.
    return html`
      <div class="ew-form-workspace" data-mode=${mode}
        style=${mode === MODE.SPLIT ? `--ew-form-split: ${this._split}%` : ''}>
        ${side}
        ${mode === MODE.SPLIT ? html`<div class="ew-form-split-handle" role="separator"
          tabindex="0" aria-orientation="vertical" aria-label=${`Resize ${view.label}`}
          aria-valuemin=${SPLIT.min} aria-valuemax=${SPLIT.max} aria-valuenow=${this._split}
          aria-valuetext=${`${view.label} ${this._split}% wide`}
          title="Drag to resize, double-click to reset"
          @pointerdown=${this._onSplitPointerDown} @keydown=${this._onSplitKeyDown}
          @dblclick=${this._onSplitReset}></div>` : nothing}
        <div class="ew-form-content" ?hidden=${mode === MODE.FULL}>
          <div class="ew-form-wrapper">
            <div class="ew-form-pane">
              <ew-form-fields
                .editor=${this._editor}
                .state=${this._state}
                .nav=${this._navigation}
                .onSelect=${this._onSelect}
                .assetSources=${this._assetSources}
                .previewOrigin=${this._previewOrigin}
              ></ew-form-fields>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  /**
   * Renders the view of the current load status.
   * @returns {import('da-lit').TemplateResult|typeof nothing} The view, or nothing without
   *   a context or while loading.
   */
  render() {
    if (!this.ctx) {
      return nothing;
    }

    const { status } = this._context ?? {};
    if (!status || status === 'loading') {
      return nothing;
    }
    if (status === 'blocked') {
      return this._renderBlocked();
    }
    if (status === 'select-schema') {
      return this._renderCentered(this._renderSchemaSelector());
    }
    if (status === 'no-schemas') {
      return this._renderNoSchemas(NO_SCHEMAS);
    }
    if (status === 'outdated-schemas') {
      return this._renderNoSchemas(OUTDATED_SCHEMAS);
    }
    if (status === 'ready') {
      return this._renderReady();
    }

    return nothing;
  }
}

if (!customElements.get(ELEMENT_NAME)) {
  customElements.define(ELEMENT_NAME, Form);
}

/**
 * Mounts the ctx-driven `ew-form-editor` element and feeds it the hash. The wrapper,
 * form.js, calls this after setting up the surrounding workspace.
 * @param {HTMLElement} block The form block.
 */
export default function decorate(block) {
  const formEditor = document.createElement(ELEMENT_NAME);
  block.append(formEditor);
  formEditor.startRouting();
}
