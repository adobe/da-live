# Form — Live preview extensions

A live preview of structured content is an ordinary extension. The form ships no preview of its own: it shows the configured extensions, as a view next to the fields or in its tools panel, and pushes the document data to the ones that ask for it, unsaved edits included. Each extension owns its whole pane: what it renders, its toolbar (channel or device pickers, reload, open in a new tab) and where it reads its own settings.

---

## 1. Configure an extension

Extensions are rows of the org or site `library` sheet, managed in **Config > Plugins**, the same rows canvas reads. Site rows win over org rows with the same title.

| Column | Value |
|---|---|
| `title` | Name of the view or of the tools panel entry, for example `Kiosk preview` |
| `path` | URL of the extension page. A path starting with `/` resolves on the site, `https://<branch>--<site>--<org>.aem.live/<path>` |
| `icon` | Optional icon URL |
| `experience` | `sc-live-preview` shows it as a view of the header switch, next to the fields; `sc-toolbar` shows it in the tools panel |
| `ref` | Optional plugin branch; the row only shows with a matching `?ref=` |

The form shows only the rows with an `sc-*` experience, and the document editors (canvas and classic) never show them, so existing plugins stay where they are. An `sc-live-preview` row is a preview app: the header's **Preview** view, after **Content** and **JSON Preview**, opens it in the pane next to the fields, like the JSON. Each app decides which schemas it shows (see [Several preview apps](#4-several-preview-apps)): with one app that shows the document, the button carries the app's title (its `library` row title, such as **WKND Preview**); with several, it is a split button whose menu picks the app. While the apps are being asked, **Preview** shows a spinner; when none shows the document, it stays in place but disabled, with the tooltip "No preview available for this document". A site without preview apps has no **Preview**. An `sc-toolbar` row appears in the tools panel's **Extensions** section, next to the Outline. Canvas actions, such as `sendHTML`, do nothing in the form.

## 2. Handshake

The host is `connectFormExtension` in [`tool-panel/extensions.js`](../tool-panel/extensions.js), built on the shared [`blocks/shared/extensions/channel.js`](../../shared/extensions/channel.js) that canvas uses. Once the iframe loads, the host posts one message to it, with a `MessagePort` as its transfer:

```js
{
  ready: true,
  context: { org, site, repo, ref, branch, path: '/forms/roast', view, hash },
  project: { /* same as context */ },
  token,                                   // the user's IMS access token
  capabilities: { liveData: 1, chatTurnCompleted: 1 }, // preview apps also get previewSupport: 1
}
```

All further messages travel over that port. The host keeps one port per iframe and closes it when the pane unmounts; it remounts the iframe, with a new handshake, when the document changes. The generic actions (`setHash`, `setHref`, `closeLibrary`, `showPanel`, `setPrompt`, chat turn subscriptions) work as in canvas.

## 3. Live data

Check `capabilities.liveData === 1` before subscribing; hosts without it never answer. With the SDK, also check that `actions.subscribeLiveData` exists, since an older SDK lacks it.

| Direction | Message | Meaning |
|---|---|---|
| extension → host | `{ action: 'subscribeLiveData' }` | Start receiving data |
| host → extension | `{ action: 'liveData', path, json }` | The current document |
| extension → host | `{ action: 'unsubscribeLiveData' }` | Stop |

- `json` is the whole form document, `{ metadata, data }`, the same shape as its stored and published `.json`, so one renderer serves the draft and the published record. Read the schema from `json.metadata.schemaName`. `json` is `null` while no document is loaded. `path` is the document's site-relative path without extension, as in the handshake.
- The host answers a subscription right away with the current document, then sends the whole document after every change, unsaved edits included. Changes are debounced by 150 ms, so rapid typing yields only the latest data. An unchanged document is not resent.
- `liveData` is the edited draft, not the saved document. Render it as a preview; read the saved document from DA when you need what is stored.
- Implemented in [`tool-panel/live-data.js`](../tool-panel/live-data.js), fed by `formEvents.formState`.

The da-nx SDK wraps the same messages:

```js
import DA_SDK from 'https://da.live/nx/utils/sdk.js';

const { context, token, actions, capabilities } = await DA_SDK;
if (capabilities?.liveData === 1 && typeof actions.subscribeLiveData === 'function') {
  const unsubscribe = actions.subscribeLiveData(({ path, json }) => {
    render(json?.data, json?.metadata.schemaName);
  });
}
```

An extension can also implement the contract itself: listen for the `ready` message with a port, then post `subscribeLiveData` on it. Accept the `ready` message only from `https://da.live` (and your own preview hosts); it carries the user's token.

## 4. Several preview apps

The library table has no schema column: each preview app knows which schemas it shows, from its own settings, and tells the form. Apps that get `capabilities.previewSupport === 1` answer once they know the document's schema, usually after the first `liveData`:

| Direction | Message | Meaning |
|---|---|---|
| extension → host | `{ action: 'previewSupport', schemaName, supported }` | Whether the app shows documents of `schemaName` (`supported` is a boolean) |

- To learn the answers, the form loads the apps that have not answered for the document's schema in hidden frames, out of sight, and drops each frame once it answers. Answers last for the page session, per app and schema, so moving between documents of the same schema probes nothing.
- An app that does not answer within 8 seconds is kept, so apps without the reply still show. Until then the header shows a busy, disabled **Preview**.
- An app that answers `false` leaves the menu; if it was on screen, the form switches to the next app that shows the document, or to **Content**.
- The menu remembers the author's pick per org, site and schema (in `localStorage`); **Preview** opens it next time.
- Implemented in [`utils/preview-apps.js`](../utils/preview-apps.js), `Form._connectPreview` in [`editor.js`](../editor.js) and the header's [`views/view-switch.js`](../views/view-switch.js).

## 5. Building a preview extension

- Render with the same code the site uses for the content, so the preview matches production.
- Keep the last good render when data is incomplete or invalid; the user is mid-edit.
- Preview settings, such as channels, devices or URLs, belong to the extension: read them from its own config sheet or from the site config with the `token`.
- The frame of the extension needs to allow being framed by `https://da.live`.
