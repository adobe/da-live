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
// `save` is injectable so the call is testable in isolation; default is the
// form block's `saveSourceHtml`, or `saveSourceJson` for a `.json` document
// (Helix 6), which is saved as is, `{ metadata, data }`, without HTML. A
// different consumer could swap in a queue-backed save, an offline write, etc.,
// without touching persistence.

import { convertJsonToHtml } from '../../../deps/da-sc-sdk/dist/index.js';
import { saveSourceHtml, saveSourceJson } from './da-api.js';

/**
 * Serializes the document of a `.json` source.
 * @param {{ metadata?: object, data?: object }} document The engine's document.
 * @returns {string} The JSON text of the document.
 */
function toJsonText({ metadata, data }) {
  return JSON.stringify({ metadata, data });
}

/**
 * Saves the engine's document as HTML whenever it changes. The engine's model is passed
 * to the SDK, so each rich-text value is written into a block of its own, asset fields are
 * written as images that EDS ingests and other files as links.
 * @param {object} editor The engine, see `createEngine`.
 * @param {object} [options] The save settings.
 * @param {string} options.path The path of the source document.
 * @param {boolean} [options.json] Saves the document as JSON, see `saveSourceJson`.
 * @param {Function} [options.save] Saves the HTML, see `saveSourceHtml`, or the JSON.
 * @param {() => object|undefined} [options.getConfig] Returns the SDK writer `config`,
 *   such as `externalImagesAsLinks`. It is read on every save.
 * @returns {{ notify: () => void, detach: () => void }} Saves after a change, and stops
 *   saving.
 */
export function attachPersistence(editor, {
  path,
  json = false,
  save = json ? saveSourceJson : saveSourceHtml,
  getConfig = () => undefined,
} = {}) {
  let inFlight = false;
  let pending = false;
  let lastValues = editor.getState()?.document;
  let detached = false;

  /**
   * Serializes the document as HTML with the latest writer config.
   * @param {object} document The engine's document.
   * @param {object} model The engine's model.
   * @returns {{ html?: string, error?: unknown }} The HTML, or the conversion error.
   */
  function serializeHtml(document, model) {
    const { html, error } = convertJsonToHtml({ json: document, model, config: getConfig() });
    return { html, error };
  }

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
        const { document, model } = editor.getState();
        const { error, ...content } = json
          ? { json: toJsonText(document) }
          : serializeHtml(document, model);
        if (error) {
          return;
        }

        try {
          await save({ path, ...content });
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
