import { LitElement, html, nothing } from 'da-lit';

import { createEngine } from '../../deps/da-sc-sdk/dist/index.js';
import { getNx2 } from '../../scripts/utils.js';
import { loadAssetSetup } from './assets/setup.js';
import { loadFormContext } from './utils/context.js';
import { checkHelix6 } from './utils/da-api.js';
import { attachPersistence } from './utils/persistence.js';
import { loadPreviewOrigin } from './utils/preview.js';
import { addRecentFile } from '../shared/recent-files.js';
import { isJsonPreviewEnabled } from './utils/config.js';
import { NAV_ORIGIN, formEvents } from './events.js';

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

/** Matches the slashes a locator path starts with. */
const LEADING_SLASHES = /^\/+/;

/** The extension of the DA source document behind a form. */
const HTML_EXTENSION = '.html';

/** The extension of the DA source document behind a form on a Helix 6 site. */
const JSON_EXTENSION = '.json';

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

/** The da.live schema editor, which authors open to create or fix schemas. */
const SCHEMA_EDITOR_URL = `${DA_ORIGIN}/apps/schema`;

/**
 * Returns the source extension a path names.
 * @param {string} path The document path.
 * @returns {string|undefined} `.html` or `.json`, or undefined when the path names neither.
 */
function getSourceExtension(path) {
  const lowerPath = path.toLowerCase();
  return [HTML_EXTENSION, JSON_EXTENSION].find((extension) => lowerPath.endsWith(extension));
}

/**
 * Answers whether the source of the context depends on the Helix version of its site,
 * because its path names no extension.
 * @param {{ org?: string, repo?: string, path?: string }} [context] The editor context.
 * @returns {boolean} Whether the site must be checked for Helix 6.
 */
function needsHelixCheck(context) {
  return Boolean(context?.org && context?.repo && context?.path)
    && !getSourceExtension(String(context.path));
}

/**
 * Answers whether a source path is a `.json` document, saved as JSON rather than HTML.
 * @param {string} [path] The source path.
 * @returns {boolean} Whether the source is JSON.
 */
function isJsonSource(path) {
  return getSourceExtension(path ?? '') === JSON_EXTENSION;
}

/**
 * Derives the legacy `details` shape the form utils expect from the EW supplied `ctx`. The
 * DA source is the `.html` document at `ctx.path`, or the `.json` document on a Helix 6
 * site. A path that names its `.html` or `.json` extension keeps it. `parent` and `name`
 * match the upload context Canvas uses.
 * @param {{ org?: string, repo?: string, path?: string }} [context] The editor context,
 *   where `path` is the full `org/site/path` locator.
 * @param {{ hlx6?: boolean }} [options] Whether the site is a Helix 6 site.
 * @returns {object|null} The document details, or null when the context is incomplete.
 */
function detailsFromContext(context, { hlx6 = false } = {}) {
  if (!context?.org || !context?.repo || !context?.path) {
    return null;
  }

  const absolutePath = `/${String(context.path).replace(LEADING_SLASHES, '')}`;
  const extension = getSourceExtension(absolutePath)
    ?? (hlx6 ? JSON_EXTENSION : HTML_EXTENSION);
  const fullpath = absolutePath.toLowerCase().endsWith(extension)
    ? absolutePath
    : `${absolutePath}${extension}`;
  const separatorIndex = fullpath.lastIndexOf('/');
  return {
    owner: context.org,
    repo: context.repo,
    parent: fullpath.slice(0, separatorIndex),
    name: fullpath.slice(separatorIndex + 1, -extension.length),
    fullpath,
    sourceUrl: fullpath,
  };
}

/**
 * The meta tags of the /form page that point the workspace preview and live links at the
 * da-sc worker, which converts an `.html` document to JSON. A `.json` document is
 * delivered as is, so its links are the plain `.aem.page` and `.aem.live` ones.
 */
const DA_SC_URL_METAS = ['preview-url', 'live-url'];

/** The meta tags removed while a `.json` document is open, kept to restore them. */
const removedUrlMetas = new Map();

/**
 * Removes the da-sc preview and live meta tags while a `.json` document is open, and
 * restores them for an `.html` one.
 * @param {boolean} json Whether the open document is a `.json` document.
 */
function syncDeliveryUrlMetas(json) {
  DA_SC_URL_METAS.forEach((name) => {
    const meta = document.head.querySelector(`meta[name="${name}"]`);
    if (json && meta) {
      removedUrlMetas.set(name, meta);
      meta.remove();
    } else if (!json && !meta && removedUrlMetas.has(name)) {
      document.head.append(removedUrlMetas.get(name));
      removedUrlMetas.delete(name);
    }
  });
}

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
    _previewEnabled: { state: true },

    _assetSources: { state: true },
    _previewOrigin: { state: true },
  };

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

  /** Adopts the form stylesheet once the shadow root exists. */
  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
    this._unsubscribeJump = formEvents.jumpRequest.subscribe(({ pointer }) => {
      this._onSelect(pointer, NAV_ORIGIN.OUTLINE);
    });
  }

  /** Stops routing and saving when the form leaves the page. */
  disconnectedCallback() {
    this._unsubscribe?.();
    this._unsubscribe = null;
    this._unsubscribeJump?.();
    this._unsubscribeJump = null;
    this._persistence?.detach();
    this._persistence = null;
    formEvents.formState.emit(null);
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
   * Loads the document whenever the editor context changes and broadcasts the state and
   * selection to the outline.
   * @param {Map<string, unknown>} changedProperties The properties that changed, with their
   *   previous values.
   */
  updated(changedProperties) {
    if (changedProperties.has('ctx')) {
      this._loadContext();
    }
    // The outline in the tools panel lives outside this element's tree.
    if (changedProperties.has('_state')) {
      formEvents.formState.emit(this._state);
    }
    if (changedProperties.has('_navigation')) {
      formEvents.selectionState.emit(this._navigation);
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
      json: isJsonSource(this._details?.fullpath),
      getConfig: () => this._writerConfig,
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

    let hlx6 = false;
    if (needsHelixCheck(this.ctx)) {
      this._details = null;
      this._context = { status: 'loading', schemas: {} };
      ({ hlx6 = false } = await checkHelix6({ owner: this.ctx.org, repo: this.ctx.repo }));
      if (version !== this._loadVersion) {
        return;
      }
    }
    this._details = detailsFromContext(this.ctx, { hlx6 });
    syncDeliveryUrlMetas(isJsonSource(this._details?.fullpath));

    if (!this._details) {
      this._context = undefined;
      return;
    }
    addRecentFile(this._details.fullpath);

    this._context = { status: 'loading', schemas: {} };

    const [context, previewEnabled] = await Promise.all([
      loadFormContext({ details: this._details }),
      isJsonPreviewEnabled({ org: this.ctx.org, site: this.ctx.repo }),
    ]);
    if (version !== this._loadVersion) {
      return;
    }

    this._previewEnabled = previewEnabled;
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
   * Links to the da.live schema editor of the site.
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
   * Renders the editor and the optional preview of a started document.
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

    const showPreview = this._previewEnabled !== false;

    return html`
      <div class="ew-form-wrapper">
        <div class="ew-form-pane ${showPreview ? 'ew-form-pane-with-preview' : ''}">
          <ew-form-fields
            .editor=${this._editor}
            .state=${this._state}
            .nav=${this._navigation}
            .onSelect=${this._onSelect}
            .assetSources=${this._assetSources}
            .previewOrigin=${this._previewOrigin}
          ></ew-form-fields>
          ${showPreview ? html`<ew-form-preview .state=${this._state}></ew-form-preview>` : nothing}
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
