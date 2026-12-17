# Form — Request flow

How a request moves through the block.

---

## 1. Initial load

From `decorate(block)` to a rendered editor (or a status screen).

```txt
decorate(block)                                  ← form.js (EW workspace wrapper)
  ├─ ensureAppFrame() / ensureNavPath()          sync
  ├─ decorateEditor(block)                        sync
  │    ├─ create <ew-form-editor>                  sync
  │    └─ formEditor.startRouting()                ← subscribe ctx to hashChange
  ├─ setupChat(block)                             ← header + docked chat when ew.enabled
  └─ <ew-form-editor> upgrades                     ← editor.js element
       ├─ connectedCallback → adoptedStyleSheets sync
       ├─ hashChange emits → set `ctx`            sync
       ├─ updated(changed) sees `ctx`             sync
       └─ _loadContext()
            ├─ checkHelix6({ owner, repo })      ← every load (cached per site)
            ├─ _details = detailsFromContext(ctx, { hlx6 }); bail if none
            │    (`.json` on Helix 6, `.html` otherwise; a named extension is replaced)
            ├─ status = 'loading' → render nothing (no spinner, no message)
            ├─ loadFormContext({ details })      ← network
            │    ├─ openSiteSchemas({ owner, repo })  ← DA list of the schema folder
            │    ├─ fetchSourceHtml({ sourceUrl })    ← single GET, with the list
            │    │  (fetchSourceText({ path }) for a `.json` document)
            │    └─ after the document:
            │         ├─ existing → loadSchemaByName(schemaName) ← single GET
            │         └─ new or empty → loadSchemas()            ← N source GETs
            ├─ Route by status:
            │    ├─ 'blocked'        → inline message
            │    ├─ 'select-schema'  → schema picker
            │    ├─ 'no-schemas'     → "No schemas available" message
            │    ├─ 'outdated-schemas' → "No supported schemas available" message
            │    └─ 'ready'          → _start({ schema, json })
            ├─ _loadAssetContext(version)        ← for 'ready' and 'select-schema'
            │    ├─ loadPreviewOrigin({ owner, repo })
            │    │    ├─ livePreviewLogin(owner, repo, 'main', getPreviewOrigin)
            │    │    └─ contentLogin(owner, repo) (Helix 5 only, skipped on Helix 6)
            │    └─ loadAssetSetup({ details, isCurrent })
            └─ _start({ schema, json })
                 ├─ createEngine({ schema, document, onChange })   ← synchronous
                 │    (engine compiles schema, builds model, validates;
                 │     onChange suppressed during init. See
                 │     [SDK lifecycle.md §1](https://github.com/adobe-rnd/da-sc-sdk/blob/main/docs/lifecycle.md#1-createengine-lifecycle)
                 │     for the full call flow.)
                 └─ attachPersistence(engine, { path, serialize })  ← single-flight save layer
       → render editor + preview, publish state on formEvents
```

**Context routing.** [`loadFormContext`](../utils/context.js) consults the loaded HTML in this order:

| Condition                         | Resulting status            | UI                     |
| --------------------------------- | --------------------------- | ---------------------- |
| No `details` (incomplete context) | `blocked: not-document` | "Unsupported resource" |
| Source GET fails 401/403          | `blocked: no-access`        | "No access"            |
| Source GET fails 404              | `blocked: not-document`     | "Unsupported resource" |
| Source GET fails other            | `blocked: load-failed`      | "Couldn't open"        |
| Schemas fail to load              | `blocked: load-failed`      | "Couldn't open"        |
| HTML is empty AND schemas exist   | `select-schema`             | Schema picker          |
| HTML is empty AND no schemas      | `no-schemas`                | "No schemas available" message  |
| HTML is empty AND only outdated schemas (Helix 6) | `outdated-schemas` | "No supported schemas available" message |
| HTML is not structured content    | `blocked: not-form-content` | "Unsupported resource" |
| HTML has unknown `schemaName`     | `blocked: missing-schema`   | "Schema not found"     |
| HTML's schema is outdated (Helix 6) | `blocked: outdated-schema` | "Schema not supported" |
| Otherwise                         | `ready`                     | Editor                 |

A `.json` document (Helix 6) is read as is, without an HTML conversion:

| Condition                                  | Resulting status            | UI                     |
| ------------------------------------------ | --------------------------- | ---------------------- |
| Source GET fails 401/403                   | `blocked: no-access`        | "No access"            |
| Source GET fails other than 404            | `blocked: load-failed`      | "Couldn't open"        |
| Schemas fail to load                       | `blocked: load-failed`      | "Couldn't open"        |
| No `.da/forms/schemas` folder (404 list)   | Same as no schemas          | As for HTML            |
| 404, empty text or `{}` (new document)     | `select-schema` / `no-schemas` / `outdated-schemas` | As for HTML |
| Invalid JSON or no `metadata.schemaName`   | `blocked: not-form-content` | "Unsupported resource" |
| Unknown or outdated `schemaName`           | `blocked: missing-schema` / `outdated-schema` | As for HTML |
| Otherwise                                  | `ready`                     | Editor                 |

An existing document reads only the schema it names; only a new or empty document reads all the schemas of the site, for the picker. The schema list is cached per site, so a schema created after the first load shows after a reload. Each schema read is cached per site too, except a failed one: opening another document of the same schema, or the picker later, reads that schema no more.

**What's lazy.** `views/editor.js` dynamically imports `array-menu`, `reorder` and the nx2 dialog in `firstUpdated`, which Lit calls after the first render. While the status is `loading`, the editor renders nothing.

---

## 2. Text input (the most frequent path)

Single keystroke into a text or number `<input>`.

```txt
DOM <input> @input
  └─ editor._onTextInput(node, e)
       └─ editor._mutateDebounced(pointer, fn)         ← 350ms per-pointer timer
            └─ [350ms later]
                 └─ editor._mutate(fn)
                      └─ engine.setField(pointer, value)
                         (engine commits new state, fires onChange — see
                          [SDK lifecycle.md §2](https://github.com/adobe-rnd/da-sc-sdk/blob/main/docs/lifecycle.md#2-mutation-lifecycle)
                          for the commit pipeline)
                                ↓
                          shell._onChange()
                            ├─ this._state = engine.getState()
                            │    → Lit re-renders <ew-form-editor> + children
                            └─ persistence.notify()
                                 → single-flight save (see §4)
```

The engine knows nothing about persistence. It fires `onChange` after every mutation; whether that triggers a save is the form block's decision (made in `_onChange` → `persistence.notify()`).

**Why debounced.** Native `<input>` value echo is immediate; the model/validation/save pipeline runs in the background after 350ms of quiet. Typing always feels instant regardless of document size.

---

## 3. Boolean / select / button action (immediate)

Toggle a checkbox, change a select, or click an array action.

```txt
DOM @change or @click
  └─ editor._onBooleanInput | _onSelectInput | array event handler
       └─ editor._mutate(fn)                    ← no debounce
            └─ engine.setField | addItem | insertItem | removeItem | moveItem
               (same SDK commit + onChange path as §2 → shell re-render + persistence.notify())
```

Immediate because there is no per-keystroke noise to coalesce — a single discrete user action.

---

## 4. Save lifecycle

Lives entirely in [`utils/persistence.js`](../utils/persistence.js). The SDK has no save concept; persistence observes the engine via the shell's `onChange` handler and runs a single-flight POST loop on its own.

Triggered every time the shell's `onChange` fires (after every real mutation).

```txt
shell._onChange()
  └─ persistence.notify()
       ├─ reference-compare state.document vs last captured
       │    (mutate.js deep-clones on every real mutation → new ref = new content)
       ├─ if same reference: return (no-op)
       └─ persist()  ← async, NOT awaited by notify
            │
            ├─ if inFlight:
            │    └─ pending = true; return
            │       (current branch will re-iterate with the latest state)
            │
            └─ inFlight = true
                 └─ do {
                      pending = false
                      const { body, error } = serialize(engine.getState())
                        ├─ htmlSerializer: convertJsonToHtml({ json: document, model })
                        │    (leaves out empty data values)
                        └─ serializeJson (`.json`): JSON.stringify({ metadata, data })
                             (no HTML; leaves out the same empty data values)
                      if error: return              ← do-while exits cleanly
                      try {
                        await save({ path, body })  ← saveSource → source.save({ body }) (nx2 api)
                          └─ daFetch (auth + retry handled in the nx2 api)
                      } catch {
                        return                       ← do-while exits cleanly
                      }
                 } while (pending)
                 inFlight = false
```

### Key properties

- **Fire-and-forget at the mutation site.** `engine.setField` returns synchronously. UI never waits on the network.
- **Single-flight.** At most one POST is in flight. New mutations during a save flip `pending`.
- **Latest-wins.** When the in-flight save completes with `pending=true`, the loop iterates and POSTs `engine.getState().document` again — which reflects every edit that happened during the wait. An earlier POST cannot land after a newer one.
- **Errors stop the loop.** A failed POST exits the loop cleanly; the next user edit kicks off a fresh save. No infinite retry.
- **`detach()` halts everything.** A teardown (hashchange / context reset) calls `persistence.detach()`; subsequent `notify()` calls become no-ops. A stale in-flight save from a previous document cannot trigger a resave of the new one.
- **No save status in the SDK.** The engine never emits a `saveStatus` field. If a save-indicator UI is added later, the form block's persistence would gain a status callback at that layer — the SDK stays uninvolved.

Contract details verified by [test/unit/blocks/form/utils/persistence.test.js](../../../test/unit/blocks/form/utils/persistence.test.js).

---

## 5. Array operations

```txt
addItem → click "Add item" button
  └─ editor._mutate(engine => engine.addItem(arrayPointer))
     (engine guards maxItems/readonly, seeds defaults for the new item, commits)

removeItem → array-menu "Remove"
  └─ engine.removeItem(itemPointer)
     (engine guards minItems/readonly, removes the item, commits)

moveItem  → reorder dialog confirm
  └─ engine.moveItem(arrayPointer, fromIndex, toIndex)
     (engine guards length/readonly, reorders, commits)
```

Each commit flows through the same `onChange` path as §2: shell re-renders, persistence saves. See [SDK schema-builder.md](https://github.com/adobe-rnd/da-sc-sdk/blob/main/docs/schema-builder.md) and [SDK model-builder.md](https://github.com/adobe-rnd/da-sc-sdk/blob/main/docs/model-builder.md) for how the engine builds default-seeded items and rebuilds the model.

After a reorder, the model is rebuilt positionally — items have no separate stable id. DOM nodes are diffed by index; focus tracking lives at the editor level via `data-pointer` attributes.

---

## 6. Schema picker (empty document)

```txt
context.status === 'select-schema'
  └─ render <ew-form-schema-picker>: search, list and Create button
       └─ user picks a schema, clicks Create
            └─ ew-form-editor._applySelectedSchema()
                 ├─ build empty json: { metadata: { schemaName }, data: {} }
                 ├─ context = { ...context, status: 'ready', schema, json }
                 └─ _start({ schema, json })   ← same entry as §1's _start
```

Nothing is saved until the first edit, which creates the document (a `.json` one on Helix 6). Result: an empty doc loaded with the picked schema, defaults already materialized by the engine, ready to type. The materialization rule lives in the SDK — see [SDK architecture.md §10](https://github.com/adobe-rnd/da-sc-sdk/blob/main/docs/architecture.md).

---

## 7. Hash change

```txt
window hash changes
  └─ hashChange emits new { org, site, path }   ← editor.js subscribed in startRouting()
       └─ contextFromHashState(state) → set `ctx`
            └─ updated() sees `ctx` → _loadContext() → see §1
```

The `ew-form-editor` element subscribes to `hashChange` once (in `startRouting`); a new hash sets `ctx`, which re-runs `_loadContext`. No element teardown/re-mount — `_loadContext` resets state and detaches the previous persistence in place.

---

## 8. State change notification

The engine fires `onChange` exactly once per mutation (and never at construction — see [SDK lifecycle.md §1–§2](https://github.com/adobe-rnd/da-sc-sdk/blob/main/docs/lifecycle.md) for the contract). The shell wires it once in `_start`:

```js
this._onChange = () => {
  this._state = this._editor.getState();
  this._persistence?.notify();
};
```

That's the entire seam. The shell's reactive Lit property `_state` triggers re-render; `notify()` runs single-flight save (§4). No `requestUpdate`, no events, no manual diffing — every mutation reaches both UI and persistence through this one callback. The engine has no save-status concept of its own; that lives entirely in the form block's `persistence.js`.

---

## 9. Asset selection and preview (Helix 6)

```txt
Local image upload (ew-form-asset → sources.js → upload.js)
  └─ uploadFile({ details, file })
       ├─ check SUPPORTED_IMAGE_TYPES and refuseOversizedImage (4.5 MB on Helix 6)
       ├─ source.uploadMedia(path, { body: file })
       └─ return { href: './media_<hash>.<ext>', name }
            └─ ew-form-asset resolves `${previewOrigin}/media_<hash>.<ext>`

AEM Assets image without link mode on Helix 6 (ew-form-asset → sources.js → ingest.js → upload.js)
  └─ selectAemAsset({ repositoryConfig, imagesOnly: true })
       └─ ingestImage({ details, selection })
            ├─ fetch(selection.href) and validate response MIME type
            ├─ build File with matching extension and run uploadFile(...)
            ├─ on fetch, MIME, or upload failure: return { error } (never save raw AEM URL)
            └─ return { href: './media_<hash>.<ext>', name: selection.name, alt: selection.alt }

Link mode, file fields, or Helix 5
  └─ selectAemAsset(...) → return resolved AEM URL directly
```

When a document reloads, `ew-form-asset` leaves `previewHref` undefined for `./media_<hash>.<ext>` until `loadPreviewOrigin({ owner, repo })` completes login against `getPreviewOrigin(owner, repo)`. Once `previewOrigin` settles, the field renders `${previewOrigin}/media_<hash>.<ext>`.

For delivery on `.aem.page`, `.aem.live`, or custom domains, consumers resolve `./media_<hash>.<ext>` against the site origin. They request optimized EDS renditions with `?width=...&format=webply&optimize=medium` or `createOptimizedPicture`.

---

## Cross-references

- Detailed contracts and rules: [architecture.md](./architecture.md)
- Schema contract (what consumers can write): SDK [schema-spec.md](https://github.com/adobe-rnd/da-sc-sdk/blob/main/docs/schema-spec.md)
- Headless / agentic consumer example: SDK [headless-consumer.md](https://github.com/adobe-rnd/da-sc-sdk/blob/main/docs/headless-consumer.md)
