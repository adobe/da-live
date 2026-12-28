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
// `replace(state)` writes a restored version inside the same single-flight loop.
// It waits for the save in flight, saves `state`, detaches on success, and
// resumes held edits on failure.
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
 * Leaves out empty data values, the way the SDK's HTML writer does: null, blank strings,
 * and arrays or objects whose every value is empty. `0` and `false` are values. So a
 * `.json` document stores the same content as its `.html` counterpart, without the
 * placeholder rows the form seeds for required arrays.
 * @param {unknown} value A data value.
 * @returns {unknown} The value without its empty values, or undefined when it is empty.
 */
export function pruneEmpty(value) {
  if (Array.isArray(value)) {
    const items = value.map(pruneEmpty).filter((item) => item !== undefined);
    return items.length ? items : undefined;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value)
      .map(([key, entry]) => [key, pruneEmpty(entry)])
      .filter(([, entry]) => entry !== undefined);
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return value;
}

/**
 * Serializes the document of a `.json` source as is, `{ metadata, data }`, without its
 * empty data values.
 * @param {{ document: { metadata?: object, data?: object } }} state The engine's state.
 * @returns {{ body: string }} The JSON text of the document.
 */
export function serializeJson({ document: { metadata, data } }) {
  return { body: JSON.stringify({ metadata, data: pruneEmpty(data) ?? {} }) };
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
 * @returns {{ notify: () => void, detach: () => void,
 *   replace: (state: object) => Promise<boolean> }} Saves after a change, stops saving, or
 *   replaces the stored document with a new state.
 */
export function attachPersistence(editor, {
  path,
  serialize = htmlSerializer(),
  save = saveSource,
} = {}) {
  let inFlight = false;
  let pending = false;
  let replacing = false;
  let saving = Promise.resolve();
  let lastValues = editor.getState()?.document;
  let detached = false;

  /**
   * Saves the latest document one request at a time. A change during a save marks the
   * document as pending, so the loop saves again with the latest document once the
   * current save settles. A conversion or save error ends the loop until the next change.
   * A replace call ends the loop too and resumes any pending change if the replace fails.
   */
  async function loop() {
    try {
      do {
        pending = false;
        let body;
        let error;
        try {
          ({ body, error } = serialize(editor.getState()));
        } catch {
          return;
        }
        if (error) {
          return;
        }

        try {
          await save({ path, body });
        } catch {
          return;
        }
      } while (pending && !replacing && !detached);
    } finally {
      inFlight = false;
    }
  }

  /** Saves now, or once the save in flight settles. */
  function persist() {
    if (inFlight) {
      pending = true;
      return;
    }
    inFlight = true;
    saving = loop();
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
      if (replacing) {
        pending = true;
        return;
      }
      persist();
    },
    /** Stops saving, so later changes are ignored. */
    detach: () => {
      detached = true;
    },
    /**
     * Writes a replacement state, such as a restored version, inside the single-flight
     * sequence. Rejects concurrent or detached calls, detaches on success, and resumes
     * held edits if serialization or saving fails.
     * @param {object} state The replacement engine state.
     * @returns {Promise<boolean>} True if the replacement state was saved.
     */
    replace: async (state) => {
      if (detached || replacing) {
        return false;
      }

      replacing = true;
      let saved = false;
      try {
        await saving;
        if (detached) {
          return false;
        }

        let result;
        try {
          const { body, error } = serialize(state);
          result = error ? { error } : await save({ path, body });
        } catch (error) {
          result = { error };
        }

        if (detached || !result?.ok) {
          return false;
        }

        detached = true;
        saved = true;
        return true;
      } finally {
        replacing = false;
        if (!saved && !detached && pending) {
          persist();
        }
      }
    },
  };
}
