# Form — Architecture

JSON Schema-driven structured content editor. A thin Lit element wires [da-sc-sdk](https://github.com/adobe-rnd/da-sc-sdk) (the headless engine for state, mutation, validation, and HTML serialization) to a set of Lit components that render the model and dispatch user input back into the SDK.

The `/form` page loads da-live's `blocks/form/form.js` as a `form` block in Experience Workspace (EW). The block sets up the app-frame grid, canvas header, tools panel and docked chat, then mounts the `ew-form-editor` Lit element defined in `editor.js`, which owns the SDK and editing UI. The block's elements use the `ew-form-` prefix, like canvas's `ew-canvas-`. The block was moved from da-nx's `nx/blocks/form`.

The block imports nx2 at runtime through `getNx2()` instead of bundling it, so it shares the module instances the page already loaded, including the stateful `nx2/scripts/nx.js`.

For engine internals such as schema compilation, model build, validation, defaults policy and persistence semantics, see the SDK's [architecture.md](https://github.com/adobe-rnd/da-sc-sdk/blob/main/docs/architecture.md). This document only covers the da-live form block and what it adds on top.

---

## 1. Layout

```txt
blocks/form/
  form.js                 EW workspace wrapper with the app-frame grid, tools panel (outline) and docked chat (flag-gated)
  form.css                workspace layout
  editor.js / .css        ew-form-editor Lit element: routes (ctx/hash), mounts SDK, state snapshot + nav
  events.js               formEvents, the observable channels between ew-form-editor and its tool panel views
  icons.js                sprite-backed icon() helper
  fields/                 Spectrum 2 field components (ew-form-input, ew-form-picker, ew-form-checkbox, ew-form-asset, ...)
  assets/
    asset-types.js        asset type descriptors (image, file) and their capabilities
    setup.js              loadAssetSetup, the sources and writer config from the site's AEM Assets configuration
    sources.js            source adapters and composable decorators (upload, AEM Assets, ingestion, stale guard)
    upload.js             uploadFile, uploads an image to the document's Media Bus folder
    ingest.js             ingestImage, fetches and uploads a remote image selection into the Media Bus
    aem-selector.js       AEM Assets selector dialog
    media.js              asset URL display helpers
    constants.js          source labels and the cancelled selection result
  tool-panel/
    host.js               toolPanelHost, the form's delegate for the shared tool panel
    outline/
      outline-view.js     createOutlineView, the form's Outline view of the tools panel
      outline.js / .css   ew-form-outline, the groups of the document in the tools panel
  utils/
    context.js            loadFormContext — routes documents to ready / blocked / select-schema
    da-api.js             fetch/save against DA source via the nx2 source api
    schemas.js            loadSchemas / loadSchemaByName — schema discovery + module cache
    persistence.js        attachPersistence — single-flight save with re-queue
    model.js              shared predicates over SDK model nodes
    preview.js            preview login and origin for uploaded images
    safe-href.js          safeHref — drops links that run script or local programs
    rich-text/            rich-text schema with its HTML conversion, commands and toolset
  views/
    editor.js / .css      ew-form-fields, field rendering + array rendering
    preview.js / .css     ew-form-preview, read-only JSON preview
    array-menu.js         ew-form-array-menu, per-item actions
    reorder.js            ew-form-reorder, reorder dialog
  preview/
    channels.js           site channel matching, template validation and device presets
    live-preview.js / .css rendered channel iframe and debounced unsaved drafts
    messages.js           exact-frame/origin validation and protocol negotiation
    receiver.js           optional app-side, preview-only v1 receiver
  deps/                   prism syntax highlighting
  docs/                   (this directory)
```

The block uses the bundled SDK at [`deps/da-sc-sdk/dist/index.js`](../../../deps/da-sc-sdk/dist/index.js). It is built from the published [`@adobe/da-sc-sdk`](https://www.npmjs.com/package/@adobe/da-sc-sdk) npm package, which [`deps/da-sc-sdk/src/index.js`](../../../deps/da-sc-sdk/src/index.js) re-exports. To update the SDK, bump its version in `package.json`, run `npm install`, then run `npm run build:da-sc-sdk` from the repo root.

---

## 2. Dependency direction

```txt
form.js (workspace) →  editor.js          (mounts the ew-form-editor element; sets up header + chat)
form.js (workspace) →  tool-panel/host.js (the tools panel views)
tool-panel/host.js →  tool-panel/outline/ (the Outline view, loaded lazily)
editor.js (element) →  da-sc-sdk          (createEngine, convertJsonToHtml)
editor.js          →  utils/              (loadFormContext, attachPersistence)
editor.js          →  views/ + fields/    (editor, preview, S2 field components)
editor.js          →  events.js           (publishes state and selection, handles jumps)
tool-panel/outline/ →  events.js           (subscribes to state and selection, publishes jumps)
utils/context.js   →  da-sc-sdk          (convertHtmlToJson)
utils/persistence.js → da-sc-sdk        (convertJsonToHtml)
editor.js          →  assets/setup.js     (asset sources and writer config)
assets/setup.js    →  nx2 aem-assets      (repository configuration, loaded on demand)
assets/sources.js  →  assets/upload.js    (local Media Bus file upload)
assets/sources.js  →  assets/ingest.js    (remote image ingestion decorator)
assets/sources.js  →  nx2 aem-assets      (AEM Assets source, loaded on demand)
assets/upload.js   →  blocks/shared/      (Canvas image types and size limit)
assets/ingest.js   →  assets/upload.js    (reuses uploadFile and file-name validation)
utils/preview.js   →  blocks/shared/      (Canvas preview origin and login)
views/editor.js  →  fields/rich-text.js (loaded once a form renders a rich-text field)
fields/rich-text.js → utils/rich-text/  (schema, commands, tools)
fields/rich-text.js → da-y-wrapper      (ProseMirror)
fields/rich-text.js → blocks/shared/    (da-link-dialog)
fields/rich-text-toolbar.js → nx2       (picker and popover, loaded on demand)
views/           →  (SDK engine only via prop binding from the element — no direct imports)
```

The SDK is the only piece that holds canonical state. Everything in `utils/`, `views/` and `tool-panel/` is specific to the form block. That covers DA I/O, UI components, schema discovery and single-flight save.

Rich-text fields (`"x-semantic-type": "rich-text"`) render a ProseMirror editor in `fields/rich-text.js`. The SDK owns their value contract and storage, as its [schema spec](https://github.com/adobe/da-sc-sdk/blob/main/docs/schema-spec.md) describes. ProseMirror comes from the `da-y-wrapper` bundle the Canvas editor already loads, so the form block does not bundle it. The field and its utils import ProseMirror directly like Canvas does. `views/editor.js` only imports the field once a form renders a rich-text field, so other forms do not load ProseMirror.

The editor schema in `utils/rich-text/schema.js` only allows the subset the SDK keeps. The SDK stores a list item as one line, so a list item holds a single paragraph and nested lists. ProseMirror's list commands cannot wrap or lift several blocks at once in such a schema, so `utils/rich-text/commands.js` has its own list commands. Canvas allows several blocks per list item and uses the ProseMirror ones. It also reads and writes values with the ProseMirror DOM parser and serializer, like da-parser does for Canvas. The SDK brings each value into its canonical HTML when it saves. Parity tests run every case through the SDK converters, so a saved value reloads as the same document.

The toolbar in `fields/rich-text-toolbar.js` renders a toolset that `utils/rich-text/tools.js` binds to the editor. Each tool carries its own command and selection checks, and the toolbar fires `form-rich-text-command` for the field to run. The toolbar holds no rich-text knowledge, so a new tool only changes the toolset.

Asset types are descriptors in `assets/asset-types.js` that declare what each type can do, such as previews and uploads. Fields, sources and the editor ask a descriptor for a capability instead of comparing type names, so supporting a new SDK asset type means adding one descriptor. The SDK validates every asset source and decides how it is written, so the form keeps no copy of those rules.

---

## 3. Shell wiring

`editor.js` (the `ew-form-editor` element) instantiates the SDK engine with the (schema, document, onChange) triple. It holds the current state snapshot and the navigation state. `form.js` only wraps the EW workspace. It mounts the element via `decorateEditor(block)`, registers the tools panel, and adds the header and docked chat when `ew.enabled` is set. The element passes the engine and the callbacks to its children:

```js
<ew-form-fields
  .editor=${this._editor}
  .state=${this._state}
  .nav=${this._navigation}
  .onSelect=${this._onSelect}
></ew-form-fields>
```

Components call the engine directly (`engine.setField(...)`, `engine.addItem(...)`). They do not signal the shell — the engine calls its `onChange` callback after every mutation, and the shell pulls a fresh snapshot in response. The engine has only one notification path (mutations); save-status updates live entirely in the form block's `persistence.js` and are not signalled through the SDK. Selection changes go through `onSelect(pointer, origin)`.

Shell ↔ direct-child communication uses property bindings and callbacks. CustomEvents are used only for bubbled signals from nested components that cross a shadow root (e.g. `array-menu` → editor).

### Outline in the tools panel

The tools panel is the shared `da-tool-panel` from [`blocks/shared/tool-panel`](../../shared/tool-panel/). Canvas and the form register it through the same helper, [`tool-panel-section.js`](../../shared/tool-panel/tool-panel-section.js), which owns the section config and keeps the panel in sync with the hash. Each editor passes a host delegate that supplies its views and, optionally, which views are pinned and how the active view is remembered.

The form's host is `toolPanelHost` in `tool-panel/host.js`. It offers one view, the **Outline**, [`createOutlineView()`](../tool-panel/outline/outline-view.js), which loads `ew-form-outline`. Canvas has its own Outline under the same name. Canvas's edits the page structure, while the form's navigates the groups of the document, so the two share no code.

Offering another view is one more entry in `getViews`. Views shared with canvas, such as Content and Preflight, come in a later change.

The outline (`tool-panel/outline/outline.js`) lives in the tools panel aside, outside the element's tree, so property bindings can't reach it. The two talk through `formEvents` ([`events.js`](../events.js)), built on `createChannel` from [`blocks/shared/channel.js`](../../shared/channel.js).

| Channel | Publisher | Payload |
|---|---|---|
| `formState` | `ew-form-editor` | Engine state snapshot, or null while no document is loaded |
| `selectionState` | `ew-form-editor` | `nav` |
| `jumpRequest` | outline | `{ pointer }` of the group or field to reveal |
| `editorViewRequest` | header | `content`, `preview`, or `split` |
| `editorViewState` | editor | `{ view, ready }` |

The `*State` channels replay their last value, so an outline that mounts later still renders right away. A jump becomes `onSelect(pointer, 'outline')`, and the editor scrolls the target to the top of its scroller at once.

The outline lists the groups of the model, which are the root and every object and array below it. Array items show their position as `#n` before their label. The row of the current selection is marked, and only a selection changes it, not scrolling the editor. Rows hang from their parent by tree lines, like the former navigation sidebar. A selection made in the editor brings its row into view.

`form.js` registers the `tools` panel section with the shared `da-tool-panel` and the Outline view. Like canvas and the chat, the panel reopens when it was open last time.

### Rendered live preview

The centered **Content | JSON Preview | Live Preview** control changes layout without remounting
the fields, replacing the engine, or triggering saves. Content is the default and shows
only the form, with no inline JSON preview. JSON Preview
shows the current document's JSON on the left and the same mounted form on the right.
The retired `editor.structuredContent.jsonPreview` setting is no longer read.
It was not exposed in the configuration editor; existing stored rows are left untouched
when other settings are saved.
JSON refreshes on every engine update without a second debounce after the
fields' typing debounce, and its top spacing matches the fields.
Live Preview shows the rendered application on the left and the Content editor on the right.
The panes follow the same DOM and visual order without moving or remounting the fields.
Both reserve equal-width grid tracks so long JSON values, channel labels, or iframe
content cannot push the form out of view. Both preview controls use the split icon.
The live-preview header reuses the form picker and shared workspace action buttons.
Its iframe retains the channel device's full viewport dimensions and scales uniformly
to fit the available width and height, inside a rounded bezel on a light checkerboard.
Resizing the pane never reloads the iframe.
Both use independent scrolling panes; on narrow screens the preview stacks above the form instead of
compressing the form. The rendered preview uses a light checkerboard backdrop outside
the application iframe, leaving the application's own styling unchanged.
The live-preview module and site configuration load on first Live Preview activation, independently
of document persistence. Navigation clears the previous document's channels and drafts.

In the site configuration editor, **Workspace → Preview channels** edits the `channels`
sheet. Columns are `schema`, `label`, `url`, and `device`. A blank schema matches every
document; otherwise only an exact schema name matches. No channels from another schema
are used. Legacy `previews` is read when `channels` is absent. Shared configuration
access supports both legacy named sheets and Helix 6 arrays; channels are site-only.

URL templates must use HTTPS. Supported tokens are `{org}`, `{site}`, `{path}`, `{slug}`,
`{tier}`, and `{tld}`. Path is site-relative and extensionless. The initial tier is
`preview` (`tld` = `page`); there is no live-tier switch. Devices are `phone` (default),
`tablet`, `desktop`, `kiosk`, and `car`. For example:

```text
schema: article
label: Website
url: https://main--{site}--{org}.aem.{tld}{path}
device: desktop
```

The application must allow framing by `https://da.live` (including CSP `frame-ancestors`
and authentication/cookie requirements) and render incoming drafts. A handshake is
required before any data is sent. The editor supports either legacy
`structured-content-ready` → `structured-content { org, site, path, data }`, or version 1
`sc:ready` → `sc:connect { edit: false, accepts: false }` → acknowledgement → `sc:draft`.
Version 1 requires `sc:connected { org, site, path }` or the existing bridge's
`sc:page { site: 'org/site', ... }` acknowledgement before sending drafts or reporting
a connection. A bridge that announces readiness but rejects da.live remains unavailable.
The first supported handshake selects one protocol per frame; they are not sent in
parallel. Messages go only to the configured URL's exact origin and must come from that
iframe. Only `state.document.data` is sent, never metadata, credentials, or tokens.
Updates are debounced by 250 ms and do not reload the frame. Reload explicitly replaces
the frame and waits for a new handshake.

SC Studio's existing visual-editing bridge does not trust a direct da.live parent by
default. Do not broaden it to arbitrary parent origins or assume its legacy protocol
is interchangeable. Applications can instead host `preview/receiver.js` with their
own code and connect their renderer after it is ready:

```js
import { connectPreview } from './receiver.js';

const disconnect = connectPreview({
  org: 'my-org',
  site: 'my-site',
  path: '/articles/example',
  onDraft: (data) => renderArticle(data),
});
// Call disconnect() when the application's view unmounts.
```

This receiver trusts only `https://da.live`, requires the exact org/site/path, and
never enables inline editing. `onDraft` must update the application's own state,
including rich text, images and nested values; the receiver does not rewrite DOM or
sanitize application HTML. Apps must retain their normal safe rendering rules.
Host the module with the app if cross-origin modules are not allowed by CORS/CSP.
An app without a draft receiver shows delivered content only. After a readiness timeout,
the editor explicitly reports unavailable live updates and offers Reload/Open in new tab.
Framing/authentication failures do not block Content. Local HTTPS development apps may
also require an explicit browser local/loopback-network permission and trusted certificate.
No polling, publication, source reloads, reindexing, or customer configuration writes
are performed by the preview.

---

## 4. Navigation state

Lives in the shell only. Shape:

```js
nav = { pointer, origin, seq }
```

- `pointer` — RFC 6901 pointer of the focused field
- `origin` is `'editor'`, `'outline'` or `null`. When origin is `'outline'`, the editor reveals the pointer. The outline marks the row of the pointer in both cases, and brings it into view when origin is `'editor'`.
- `seq` — monotonic counter so re-selecting the same pointer still triggers scroll.

Components receive `nav` as a prop and call `onSelect(pointer, origin)` to update it.

---

## 5. Input debouncing

Lives in [views/editor.js](../views/editor.js), keyed per pointer, default 350ms. Boolean, select, and array mutations are immediate.

```js
_mutateDebounced(pointer, mutation) {
  clearTimeout(this._inputTimers.get(pointer));
  this._inputTimers.set(pointer, setTimeout(() => {
    this._inputTimers.delete(pointer);
    this._mutate(mutation);   // → mutation(this.editor); state notification flows through editor.onChange
  }, DEBOUNCE_DELAY_MILLISECONDS));
}
```

Debouncing lives in the UI component, not the SDK. The SDK's mutations are synchronous and assume the caller has already decided when to apply them.

Note: a navigation away within the debounce window currently drops the last keystroke. Address with a `beforeunload` flush if it becomes a problem.

---

## 6. Context routing

`utils/context.js#loadFormContext` decides what to show for a given document. See [request-flow.md](./request-flow.md) for the full state machine. Possible outcomes:

- `ready` — document loaded, schema bound, mount the editor.
- `select-schema` — empty document, project has schemas, show a picker.
- `no-schemas` — empty document, project has no schemas, link to the schema editor.
- `outdated-schemas` — empty document, project has only schemas in an older format (Helix 6), link to the schema editor.
- `blocked` — not a document / wrong shape / no access / load failed / missing or outdated schema.

Schema discovery (`utils/schemas.js`) and DA storage (`utils/da-api.js`) live in the form block. The SDK only operates on a schema object.

Schemas are keyed by their file name, which documents reference as `metadata.schemaName`. A top-level `id` in a schema does not change the key. The form checks one time for each site whether it is a Helix 6 site (`isHlx6` of the nx2 API), and uses one storage type, as the Schema Editor does. A legacy site stores a schema as a `.html` file, with the JSON in a `<code>` element, and the form uses only its `.html` files. A Helix 6 site stores a schema as a `.json` file, and the form uses only its `.json` files. On a Helix 6 site, the form opens a schema only when it is a document schema, with the shared Metadata and a Data group. Otherwise `loadSchemas` returns the name of the schema in `outdated`, and not in `schemas`. When the list of the schema folder or the site check fails, `loadSchemas` returns an `error`, and the form shows "Unable to load". An existing document reads only the schema it names, with `loadSchemaByName`; only a new or empty document reads all the schemas, for the picker. Documents follow the same rule: on a Helix 6 site, the form reads and saves a document as a `.json` file, `{ metadata, data }`, without an HTML conversion. It leaves out empty data values on save, as the HTML writer does (`serializeJson`), and a missing `.json` document is a new one. The site check, not the path, picks the format: on a Helix 6 site the form opens the `.json` document, never a legacy `.html` one, also when the path names `.html`.

The editor shows a dialog only for schema issues that are errors. An issue without a `severity` is an error. Warnings, such as a schema that is not a document schema, are for the schema author, so the form does not show them.

---

## 7. Persistence — owned by the form block

The SDK engine is a pure state machine; it does not persist. The form block owns persistence entirely via [`utils/persistence.js`](../utils/persistence.js), which exposes a `notify()` method that the shell's `onChange` handler calls. When a mutation has actually changed the document, the persistence serializes and POSTs to DA. Single-flight with re-queue prevents out-of-order overwrites.

Wiring (in `editor.js`):

```js
import { createEngine } from '../../deps/da-sc-sdk/dist/index.js';
import { attachPersistence } from './utils/persistence.js';

// In _start — single synchronous creation. The SDK's createEngine doesn't
// fire onChange at init, so we never see a spurious "save" from the load
// itself — no flag, no observing toggle.
this._editor = createEngine({ schema, document: json, onChange: this._onChange });
this._state = this._editor.getState();
this._persistence = attachPersistence(this._editor, { path: this._details?.fullpath });

// On teardown (`_loadContext` reset, hashchange to a different doc):
this._persistence?.detach();
```

`persistence.js` is ~50 lines, self-contained: it imports `convertJsonToHtml` from the SDK and accepts a `serialize` function (default `htmlSerializer()`, or `serializeJson` for a `.json` document) and a `save` function (default `saveSource` from `./da-api.js`). The form block's call site is one line — no callback factory needed. If a save-indicator UI is ever added, the persistence would gain a status callback at that time.

For test details on the single-flight + re-queue contract, see [test/unit/blocks/form/utils/persistence.test.js](../../../test/unit/blocks/form/utils/persistence.test.js).

---

## 8. Assets on Helix 6

### Storage contract

Media Bus assets store a relative path in the form `./media_<hash>.<ext>`, the same format as Helix 5. The `@adobe/da-sc-sdk` shared schemas (`image/1.1.0` and `file/1.1.0`) do not change. File fields and AEM Assets images in link mode (`insertAsLink: true` or `imageType: 'link'`) store their resolved external URL directly.

### AEM Assets ingestion

On Helix 6 sites, `assets/sources.js` wraps the AEM Assets source with `withMediaBusIngestion` when link mode is off. That decorator sends uploadable image selections through `assets/ingest.js`:

1. `selectAemAsset` resolves the selected AEM image URL, display `name`, and `alt` text.
2. `ingestImage` fetches the resolved AEM URL and reads the response blob.
3. It checks the normalized MIME type against `SUPPORTED_IMAGE_TYPES`.
4. It uploads the image through `uploadFile` in `assets/upload.js`. That helper enforces the 4.5 MB Helix 6 limit (`refuseOversizedImage`) and calls `source.uploadMedia`.
5. It returns `{ href: './media_<hash>.<ext>', name, alt }`. The result keeps the AEM display `name` and `alt` text.

If fetch, MIME validation, or upload fails, the source returns an error and does not save the raw AEM URL. Link mode, file fields, and Helix 5 sites do not ingest AEM Assets images at selection time.

### Editor preview origin

`utils/preview.js` calls `getPreviewOrigin(owner, repo)` from `blocks/shared/preview-url.js` and passes it to `livePreviewLogin(owner, repo, 'main', getPreviewOrigin)`. On Helix 6 sites, `loadPreviewOrigin` skips legacy `contentLogin` (`content.da.live`). `ew-form-asset` waits until `previewOrigin` settles before it resolves `./media_<hash>.<ext>`. Thus, protected sites do not fail preview image requests before login completes.

### Consumer rendering guidance

Media Bus images are served from the root of `.aem.page`, `.aem.live`, and custom domains as `/media_<hash>.<ext>`:

- Resolve `./media_<hash>.<ext>` against the site origin (for example `new URL(src, siteOrigin)` or `/${src.replace(/^\.\//, '')}`).
- Request optimized Edge Delivery Services (EDS) renditions with query parameters such as `?width=750&format=webply&optimize=medium`.
- On EDS sites that use the boilerplate `aem.js`, pass the resolved URL and `alt` text to `createOptimizedPicture` for responsive `<picture>` markup.

---

## 9. Configuration

The form reads these keys from the Experience Workspace config sheet. Site config overrides org config. See the public [Structured content](https://www.aem.live/docs/ew/administering/structured-content) and [Configs](https://www.aem.live/docs/ew/administering/configs) guides.

| Key | Value | Effect |
|---|---|---|
| `editor.path` | `/<ORG>/<SITE>/<FOLDER>=https://da.live/form#` | Opens documents in that folder with the structured content editor. On a Helix 6 site, the `.json` files of that folder open in it, and Browse offers New → Structured content; elsewhere `.json` opens in the sheet editor. Read by da-live, not by this block. |

---

## 10. Rules

### NEVER

- Let UI mutate document state directly (always via `engine.setField` etc).
- Let UI call persistence directly. Mutations flow into the SDK engine; persistence observes engine state via the shell's `onChange` → `persistence.notify()` path.
- Re-implement engine concerns (schema compilation, validation, serialization) in the shell — those belong in the SDK.

### ALWAYS

- Keep UI/navigation state local to the shell (`_navigation`, focus, scroll, debounce).
- Use JSON Pointer for canonical addressing in props and event payloads.
- Refresh the bundled SDK via `npm install` + `npm run build:da-sc-sdk` after bumping `@adobe/da-sc-sdk` in `package.json`.
