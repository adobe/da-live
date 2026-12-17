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
| `experience` | `preview` shows it as a view of the header switch, next to the fields; `inline` (default) shows it in the tools panel; `fullsize-dialog` opens it in a dialog |
| `surface` | Where the row shows: `form`, `canvas`, both as `canvas, form`, or `all`. Empty keeps it in the document editors (canvas and classic), as before the column existed |
| `ref` | Optional plugin branch; the row only shows with a matching `?ref=` |

The form shows only the rows whose `surface` names `form` or is `all`, except the library content plugins (blocks, templates, icons, placeholders and AEM Assets), which are for documents. Rows without a `surface` keep showing in the document editors only, so existing sites don't change. A `preview` row becomes a view of the header switch, after **Content** and **JSON Preview**: the extension fills the pane next to the fields, like the JSON. The other rows appear in the tools panel's **Extensions** section, next to the Outline. Canvas and the classic editor never show `preview` rows. An extension that needs canvas actions, such as `sendHTML`, opens in the form too but its canvas actions do nothing there.

## 2. Handshake

The host is `connectFormExtension` in [`tool-panel/extensions.js`](../tool-panel/extensions.js), built on the shared [`blocks/shared/extensions/channel.js`](../../shared/extensions/channel.js) that canvas uses. Once the iframe loads, the host posts one message to it, with a `MessagePort` as its transfer:

```js
{
  ready: true,
  context: { org, site, repo, ref, branch, path: '/forms/roast', view, hash },
  project: { /* same as context */ },
  token,                                   // the user's IMS access token
  capabilities: { liveData: 1, chatTurnCompleted: 1 },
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

## 4. Building a preview extension

- Render with the same code the site uses for the content, so the preview matches production.
- Keep the last good render when data is incomplete or invalid; the user is mid-edit.
- Preview settings, such as channels, devices or URLs, belong to the extension: read them from its own config sheet or from the site config with the `token`.
- The frame of the extension needs to allow being framed by `https://da.live`.
