import { createChannel } from '../shared/channel.js';

/** Where a selection came from. */
export const NAV_ORIGIN = Object.freeze({
  EDITOR: 'editor',
  OUTLINE: 'outline',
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
  /** The group to reveal in the editor. */
  jumpRequest: createChannel(),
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
