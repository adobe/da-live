/*
 * Copyright 2026 Adobe. All rights reserved.
 * This file is licensed to you under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License. You may obtain a copy
 * of the License at http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under
 * the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
 * OF ANY KIND, either express or implied. See the License for the specific language
 * governing permissions and limitations under the License.
 */

import { convertJsonToHtml } from '../../../deps/da-sc-sdk/dist/index.js';
import { saveSourceHtml } from './da-api.js';

const SAVE_FAILED = 'Could not save source document.';
const CONVERT_FAILED = 'Could not convert document to HTML';

const SAVED = Object.freeze({ ok: true });

// Reported when an edit is not saved and no save result gives a reason.
const NOT_SAVED = Object.freeze({ ok: false, error: SAVE_FAILED });

// Makes a failure from a `save()` result that can be null or have no error.
function toFailure(result) {
  const failure = { ok: false, error: result?.error ?? SAVE_FAILED };
  if (result?.status) {
    failure.status = result.status;
  }
  return failure;
}

async function convertAndSave({ state, path, save }) {
  try {
    const { html, error } = convertJsonToHtml({ json: state.document, model: state.model });
    if (error) {
      return toFailure({ error: `${CONVERT_FAILED}: ${error}` });
    }
    const result = await save({ path, html });
    return result?.ok ? SAVED : toFailure(result);
  } catch (thrown) {
    return toFailure({ error: thrown?.message });
  }
}

/**
 * Converts the document of one editor state to HTML and saves it.
 * @param {object} args
 * @param {{ document: object, model: object }} args.state One editor state.
 * @param {string} args.path The document path.
 * @param {Function} args.save Saves the HTML.
 * @returns {Promise<{ ok: boolean, error?: string, status?: number }>}
 */
async function saveDocument({ state, path, save }) {
  const result = await convertAndSave({ state, path, save });
  if (!result.ok) {
    // eslint-disable-next-line no-console
    console.warn(`[form] Could not save ${path}`, result.status, result.error);
  }
  return result;
}

/**
 * Runs a save task one at a time, so an older save never overwrites a newer one.
 *
 * A request queues one run after the current run. All requests made before that
 * run starts share it. The promises of the queue never reject, so a run that
 * throws does not stop the runs after it.
 *
 * @param {() => Promise<void>} task Saves the latest state when it runs.
 * @returns {{ request: () => Promise<void>, whenIdle: () => Promise<void> }}
 */
function createSaveQueue(task) {
  let tail = Promise.resolve();
  let queued = false;

  function runQueued() {
    queued = false;
    return task();
  }

  // Queues a run, or shares the run that waits in the queue.
  function request() {
    if (!queued) {
      queued = true;
      tail = tail.then(runQueued).catch((error) => {
        // eslint-disable-next-line no-console
        console.error('[form] A save run failed unexpectedly', error);
      });
    }
    return tail;
  }

  return {
    request,
    // Resolves after every run requested so far.
    whenIdle: () => tail,
  };
}

/**
 * Saves the document of an editor after each edit, one save at a time.
 * @param {object} editor The SDK engine.
 * @param {object} options
 * @param {string} options.path The document path.
 * @param {Function} [options.save] Saves the HTML. Defaults to `saveSourceHtml`.
 * @returns {{ notify: () => void, flush: () => Promise<object>, detach: () => void }}
 */
export function attachPersistence(editor, { path, save = saveSourceHtml } = {}) {
  let lastSeenDocument = editor.getState()?.document;
  let revision = 0;
  // The newest revision that a successful save sent.
  let savedRevision = 0;
  // The result of the newest failed save, or null after a successful save.
  let lastFailure = null;
  let detached = false;

  // True when a successful save included every edit up to `target`.
  const isSavedThrough = (target) => savedRevision >= target;

  async function saveLatest() {
    try {
      // The revision and the state are read in the same step, so they always match.
      const sentRevision = revision;
      const result = await saveDocument({ state: editor.getState(), path, save });
      if (result.ok) {
        savedRevision = sentRevision;
        lastFailure = null;
      } else {
        lastFailure = result;
      }
    } catch (error) {
      // `saveDocument` never rejects, so this error comes from the editor or a result listener.
      // eslint-disable-next-line no-console
      console.error(`[form] Autosave of ${path} failed unexpectedly`, error);
    }
  }

  const saves = createSaveQueue(saveLatest);

  /**
   * Saves the document when the engine replaced it. The engine replaces the
   * document on every edit, so a new reference means new content.
   */
  function notify() {
    const next = editor.getState()?.document;
    if (detached || next === lastSeenDocument) {
      return;
    }
    lastSeenDocument = next;
    revision += 1;
    saves.request();
  }

  /**
   * Waits until the queue is empty and saves once more if the last save failed.
   * @returns {Promise<{ ok: boolean, error?: string, status?: number }>} Ok only when a
   *   successful save included every edit made before this call.
   */
  async function flush() {
    const target = revision;
    await saves.whenIdle();
    if (!isSavedThrough(target) && !detached) {
      // The last save failed, so save once more.
      await saves.request();
    }
    if (isSavedThrough(target)) {
      return SAVED;
    }
    // A save that stopped with an unexpected error leaves no failure to report.
    return lastFailure ?? NOT_SAVED;
  }

  /** Stops new saves. Saves that were already requested still run. */
  function detach() {
    detached = true;
  }

  return { notify, flush, detach };
}
