# Form — Structured content extensions

Extensions add apps to the structured content editor: a live preview, a translation side by side, an SEO card, a locale switcher. The editor ships none of its own. It shows the configured extensions, in its tools panel or as views in its header, and gives them the document data as the author edits it, unsaved edits included. An extension can also select a field and write a field value. Each extension owns its whole frame: what it renders, its toolbar and where it reads its own settings.

Canvas extensions are separate: canvas reads the `library` sheet and never shows these rows, and the structured content editor never shows `library` rows.

---

## 1. Configure an extension

Extensions are rows of the org or site `sc-library` sheet, managed in **Config > Extensions > Structured content extensions**. The sheet reuses the columns of canvas's `library` sheet, with the same meaning, and adds `schemas` and `group`. Its `experience` column adds two values for header views. A site row replaces the org row with the same title.

| Column | Value |
|---|---|
| `title` | Name shown in the header tab or the tools panel, for example `Product preview` |
| `path` | URL of the extension page. A path starting with `/` resolves on the site, `https://<branch>--<site>--<org>.aem.live/<path>` |
| `icon` | Optional icon URL, as in `library`. Accepted, not shown yet |
| `experience` | Empty (default) opens it in the tools panel; `split-view` adds it to the header as a view next to the fields; `full-view` adds it as a view that fills the editor |
| `schemas` | Optional comma-separated schema names. Empty offers it for every schema |
| `group` | Views only. Views with the same value share one header tab |
| `ref` | Optional code branch, as in `library`: the row shows only when the editor runs with that `?ref=`. Empty means always |

Unknown `experience` values fall back to the tools panel, so a typo never hides an extension. Rows without a title or path are skipped. Implemented in [`utils/extensions-config.js`](../utils/extensions-config.js).

**Only configure apps you trust.** Like canvas extensions, every extension receives the author's IMS token in the handshake and can read and write the document as the author.

### Views in the header

The header shows **Editor**, then the tabs the author pinned. **JSON Preview** is built in. Nothing is pinned by default, and while nothing is pinned the header shows **Editor** as a plain title rather than a lone tab: the author pins tabs from the **Views** picker at the end of the header, which works like the **Panels** picker of the tools panel, with a check after each pinned view. The choice is remembered per org and site. The picker lists every view offered for the document's schema, the editor's own **JSON Preview** under **Editor** and the views from the `sc-library` sheet under **Extensions**; pinning one also opens it.

- A `group` tab is labelled with its active member: the view on screen, otherwise the last one picked, otherwise the first. Its menu button switches members. Pinning applies to the whole group; each member keeps its own split or full layout. A group with one member is a plain tab.
- A view shown next to the fields has the split icon before its label, on its tab and in its group menu. Each pane scrolls on its own. A `full-view` view has no icon and fills the editor.
- The fields stay mounted across switches, so the engine, unsaved edits and the scroll position are kept, and switching never saves.
- A view loads when it is opened. There is no availability check: an app that can't show a document says so in its own frame.

### Panels

A row with an empty `experience` appears in the tools panel's **Extensions** section, after the Outline. For a document of another schema the panel shows a note instead of the app. The author pins a panel as a tab from the tools panel's **Panels** picker; the pinned tabs and the open one are kept for the browser session, so they come back after a reload.

## 2. Handshake

The host is `connectFormExtension` in [`tool-panel/extensions.js`](../tool-panel/extensions.js), built on the shared [`blocks/shared/extensions/channel.js`](../../shared/extensions/channel.js) that canvas uses. Panels and views connect the same way and get the same capabilities. Once the iframe loads, the host posts one message to it, with a `MessagePort` as its transfer:

```js
{
  ready: true,
  context: { org, site, repo, ref, branch, path: '/forms/roast', view, hash },
  project: { /* same as context */ },
  token,                                   // the author's IMS access token
  capabilities: { liveData: 1, setSelection: 1, setValue: 1, chatTurnCompleted: 1 },
  editor: 'structured-content',            // canvas sends no `editor`
}
```

All further messages travel over that port. The host keeps one port per iframe and closes it when the frame unmounts; it remounts the iframe, with a new handshake, when the document changes. The generic actions (`setHash`, `setHref`, `closeLibrary`, `showPanel`, `setPrompt`, chat turn subscriptions) work as in canvas. Before `setHash` and `setHref` the editor applies the author's pending typing, so it is saved; a `setHref` that leaves the page can still cancel that save. Canvas actions, such as `sendHTML`, do nothing here.

Check a capability before using it: hosts without it never answer, or answer `unsupported`.

## 3. Live data

| Direction | Message | Meaning |
|---|---|---|
| extension → host | `{ action: 'subscribeLiveData' }` | Start receiving data |
| host → extension | `{ action: 'liveData', path, json, selection, source? }` | The current document and selection |
| extension → host | `{ action: 'unsubscribeLiveData' }` | Stop |

- `json` is the whole document, `{ metadata, data }`, the same shape as its stored and published `.json`, so one renderer serves the draft and the published record. Read the schema from `json.metadata.schemaName`. `json` is `null` while no document is loaded. `path` is the document's site-relative path without extension, as in the handshake.
- `selection` is `{ pointer }`, the JSON pointer of the field or group the author selected (`/data/hero/title`), with `pointer: null` when nothing is selected. It is `null` without a document. A change of selection alone is sent too.
- `source: 'self'` marks the update caused by this extension's own `setValue`, so it can skip re-rendering what it just wrote.
- The host answers a subscription right away, then sends the whole document after every change, unsaved edits included. Changes are debounced by 150 ms, so rapid typing yields only the latest data. An unchanged state is not resent.
- `liveData` is the edited draft, not the saved document, and not a save, preview or publish acknowledgement. Read the saved document from DA when you need what is stored.
- Implemented in [`tool-panel/live-data.js`](../tool-panel/live-data.js), fed by `formEvents.formState` and `formEvents.selectionState`.

## 4. Select a field and write a value

Both are requests: `{ action, requestId, details }`, answered with `{ action: 'sdkResponse', requestId, result }`. `result` is `{ ok: true }` or `{ ok: false, error }`. Pointers are JSON pointers under `/data`. Both accept an optional `path`; when it is not the open document they answer `not-open`. Implemented in [`tool-panel/actions.js`](../tool-panel/actions.js).

| Action | `details` | Effect |
|---|---|---|
| `setSelection` | `{ pointer, path?, focus? }` | Selects the field or group, scrolls to it and focuses it. In a `full-view` view the editor first switches to **Editor**. With `focus: false` it shows the field without taking the focus or changing the view, for example to follow a click in a preview |
| `setValue` | `{ pointer, value, expected?, path? }` | Writes a leaf field, as if the author typed it |

`setValue` writes strings, numbers, integers, booleans, enum values and assets (`{ src, alt? }`); `null` or `''` clears the field. The author's pending typing in that field is applied first. With `expected`, the write is refused when the field no longer holds that value, and the answer carries the current one, so the extension can show it instead of overwriting the author. The write is an unsaved edit: the editor saves it as usual, and live data reports it with `source: 'self'`.

| Error | Meaning |
|---|---|
| `not-open` | No document is ready, or `path` is another document |
| `not-found` | No field at `pointer` |
| `invalid` | `pointer` is not under `/data`, or the field can't hold `value` |
| `unsupported` | Not a leaf field; objects and arrays can't be written yet |
| `readonly` | The field is read-only |
| `conflict` | The field doesn't hold `expected`; `result.value` is its current value |

## 5. The SDK

The da-nx SDK wraps the same messages (see da-nx `docs/sdk-messaging.md`):

```js
import DA_SDK from 'https://da.live/nx/utils/sdk.js';

const { actions, capabilities } = await DA_SDK;
if (capabilities?.liveData === 1 && typeof actions.subscribeLiveData === 'function') {
  actions.subscribeLiveData(({ json, selection, source }) => {
    if (source !== 'self') render(json?.data, json?.metadata.schemaName, selection?.pointer);
  });
}
// From a click in the preview:
if (capabilities?.setSelection === 1) await actions.setSelection('/data/hero/title');
const result = await actions.setValue('/data/hero/title', 'New title', { expected: 'Old title' });
```

An extension can also implement the contract itself: listen for the `ready` message with a port, then post on it. Accept the `ready` message only from `https://da.live`; it carries the author's token.

## 6. Building a preview extension

- Render with the same code the site uses for the content, so the preview matches production.
- Keep the last good render when data is incomplete or invalid; the author is mid-edit.
- Preview settings, such as channels, devices or URLs, belong to the extension: read them from its own config sheet or from the site config with the `token`.
- Locales and other cross-document concerns are up to the extension, built from these capabilities.
- The extension page needs to allow being framed by `https://da.live`.

### Framing the customer's website

A preview extension can frame the customer's website and stream it the draft. Each step below is needed; without the mode step, clicks and typing on the page do nothing.

- Frame the website with `createPreviewHost` from `https://da.live/nx/public/sc-preview/v1/host.js` (da-nx [`docs/sc-preview-sdk.md`](https://github.com/adobe/da-nx/blob/main/docs/sc-preview-sdk.md), § Host). It sends only to the framed origin and does the handshake, acks and resends.
- Pass it `liveData`: `host.sendRecord({ path, schema: json.metadata.schemaName, data: json.data })`, but only when the record changed (compare `JSON.stringify` of it with the last one sent). The editor also sends `liveData` when only the selection changed; sending the same record again re-renders the website, in the middle of the author's next click on the page.
- Send the selection with `host.sendSelection({ path, pointer })`. The pointer must be into `data`: remove the leading `/data` (`/data/name` → `/name`, `/data` → `''`), and send `''` (no field) for a selection outside `data`.
- Turn on click to edit in `onSelectable`. The page starts in browse mode, so call `host.setMode('edit')` when `host.editable` and the editor's capabilities include both `setSelection` and `setValue`, else `host.setMode('select')` when `host.selectable` and they include `setSelection`, else `host.setMode('browse')`. Do it again when `onSelectable` reports `false` (the page left) and after creating a new host.
- Map `onSelect` to `setSelection('/data' + pointer, { path })`, with `focus: false` when the page sends it (an edit on the page started), and `onEdit` to `setValue('/data' + pointer, value, { path })`: the page's pointers are into `data`. Both pass the `path` the page showed, so the editor refuses them for another document.
- The website's `connect({ hosts })` must list your extension's origin; the SDK default is `https://da.live` only.
- Frame the website in a sandbox (for example `allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads`, never `allow-top-navigation`), and never frame a page on your extension's own origin: it could reach into the extension and the token.
- Fix the website's host in your settings. A URL template must not let the document path choose the host, or a document could send its draft to any site.
- Treat every listed website as trusted: it receives the draft and, with `onEdit`, can change or clear any editable field of the open document.
