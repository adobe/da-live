import { createChannel } from '../shared/channel.js';

/** Where a selection came from. */
export const NAV_ORIGIN = Object.freeze({
  EDITOR: 'editor',
  OUTLINE: 'outline',
  EXTENSION: 'extension',
});

/** The built-in views: the fields alone, or the JSON. Extension views are `extension:<name>`. */
export const VIEW = Object.freeze({
  CONTENT: 'content',
  JSON: 'json',
});

/**
 * Connects the form editor with its tool panel views and header, which live in
 * other subtrees. The editor emits the `*State` channels, which replay their last
 * value to late subscribers, and the views emit `*Request` commands.
 */
export const formEvents = Object.freeze({
  /**
   * `{ pointer, origin, focus?, reply }`: the field or group to reveal in the editor. `origin`
   * defaults to the outline; an extension's request also gets the field focused, unless `focus`
   * is false, and is answered through `reply({ ok })` or `reply({ ok: false, error })`.
   */
  jumpRequest: createChannel(),
  /**
   * `{ pointer, value, expected?, reply }`: an extension's write into one field of the open
   * document, answered through `reply({ ok: true, document })` or `reply({ ok: false, error })`.
   * `expected`, when present, is the value the extension last saw; a different value is a
   * `conflict`.
   */
  valueRequest: createChannel(),
  /** Applies the author's pending typing now, before an extension navigates away. */
  flushRequest: createChannel(),
  /** The engine state, or null without a document. */
  formState: createChannel({ replay: true }),
  /** The current selection and where it came from. */
  selectionState: createChannel({ replay: true }),
  /**
   * A view id to show (see `VIEW`), `{ pin, pinned }` to pin or unpin a header tab, or
   * `{ split }` to show the current view next to the fields or alone.
   */
  viewRequest: createChannel(),
  /**
   * `{ view, ready, tabs, mode, layout }`: the view shown, whether a document is ready to
   * switch it, the header tabs (see `viewTabs` in `utils/views.js`), and how it shows.
   */
  viewState: createChannel({ replay: true }),
});
