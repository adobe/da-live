// Persistence for the form block.
//
// Single-flight save with re-queue: at most one POST is in flight at a time;
// mutations during a save flip `pending` so the loop re-iterates with the
// latest document when the current save settles. Prevents out-of-order
// overwrites on slow networks.
//
// Usage:
//   const editor = createEngine({ schema, document, onChange });
//   const persistence = attachPersistence(editor, { path });
//   // ...in the shell's onChange handler:
//   persistence.notify();
//   persistence.detach();   // on teardown
//
// `serialize` and `save` are injectable so the call is testable in isolation.
// `serialize` turns the editor state into the body of the source document: HTML
// by default, see `htmlSerializer`, or JSON for a `.json` document (Helix 6),
// see `serializeJson`. `save` writes that body, see `saveSource`. A different
// consumer could swap in a queue-backed save, an offline write, etc., without
// touching persistence.

import { convertJsonToHtml } from '../../../deps/da-sc-sdk/dist/index.js';
import { saveSource } from './da-api.js';

/**
 * Serializes the document of a `.json` source as is, `{ metadata, data }`. Helix 6 stores
 * JSON natively, so the data is saved unchanged.
 * @param {{ document: { metadata?: object, data?: object } }} state The engine's state.
 * @returns {{ body: string }} The JSON text of the document.
 */
export function serializeJson({ document: { metadata, data } }) {
  return { body: JSON.stringify({ metadata, data }) };
}

/**
 * Returns a serializer that writes the document as HTML. The engine's model is passed to
 * the SDK, so each rich-text value is written into a block of its own, asset fields are
 * written as images that EDS ingests and other files as links.
 * @param {() => object|undefined} [getConfig] Returns the SDK writer `config`, such as
 *   `externalImagesAsLinks`. It is read on every save.
 * @returns {(state: { document: object, model?: object }) => { body?: string, error?: unknown }}
 *   The serializer, which returns the HTML or the conversion error.
 */
export function htmlSerializer(getConfig = () => undefined) {
  return ({ document, model }) => {
    const { html, error } = convertJsonToHtml({ json: document, model, config: getConfig() });
    return { body: html, error };
  };
}

/**
 * Saves the engine's document whenever it changes, as HTML or as JSON.
 * @param {object} editor The engine, see `createEngine`.
 * @param {object} [options] The save settings.
 * @param {string} options.path The path of the source document.
 * @param {Function} [options.serialize] Turns the engine's state into the body of the
 *   source document, see `htmlSerializer` and `serializeJson`.
 * @param {Function} [options.save] Saves the body, see `saveSource`.
 * @returns {{ notify: () => void, detach: () => void }} Saves after a change, and stops
 *   saving.
 */
export function attachPersistence(editor, {
  path,
  serialize = htmlSerializer(),
  save = saveSource,
} = {}) {
  let inFlight = false;
  let pending = false;
  let lastValues = editor.getState()?.document;
  let detached = false;

  /**
   * Saves the latest document, one request at a time. A change during a save marks the
   * document as pending, so the loop saves again with the latest document once the
   * current save settles. A conversion or save error ends the loop until the next change.
   * @returns {Promise<void>} Settles once no save is in flight.
   */
  async function persist() {
    if (inFlight) {
      pending = true;
      return;
    }
    inFlight = true;
    try {
      do {
        pending = false;
        const { body, error } = serialize(editor.getState());
        if (error) {
          return;
        }

        try {
          await save({ path, body });
        } catch {
          return;
        }
      } while (pending);
    } finally {
      inFlight = false;
    }
  }

  return {
    /**
     * Saves when the document changed. The shell's onChange calls this after every state
     * transition. Mutations are detected by reference comparison on the document, because
     * mutate.js deep-clones on every real mutation, so a new reference means new content.
     */
    notify: () => {
      if (detached) {
        return;
      }

      const next = editor.getState()?.document;
      if (next === lastValues) {
        return;
      }

      lastValues = next;
      persist();
    },
    /** Stops saving, so later changes are ignored. */
    detach: () => {
      detached = true;
    },
  };
}
