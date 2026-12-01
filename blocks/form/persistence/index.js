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

import { saveSourceHtml } from '../utils/da-api.js';
import { createSaveQueue } from './queue.js';
import { NOT_SAVED, SAVED, saveDocument } from './save.js';

/**
 * Saves the document of an editor after each edit, one save at a time.
 * @param {object} editor The SDK engine.
 * @param {object} options
 * @param {string} options.path The document path.
 * @param {Function} [options.save] Saves the HTML to the DA source by default.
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

  // True when a successful save included every edit up to the target revision.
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
      // Only reading the editor state can throw here, so log that error with the document path.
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
   * @returns {Promise<{ ok: boolean, error?: string }>} Ok only when a successful save
   *   included every edit made before this call.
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
    if (lastFailure) {
      return lastFailure;
    }
    // A save that stopped with an unexpected error leaves no failure to report.
    return NOT_SAVED;
  }

  /** Stops new saves. Saves that were already requested still run. */
  function detach() {
    detached = true;
  }

  return { notify, flush, detach };
}
