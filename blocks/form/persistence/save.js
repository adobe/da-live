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

const SAVE_FAILED = 'Could not save source document.';
const CONVERT_FAILED = 'Could not convert document to HTML';

export const SAVED = Object.freeze({ ok: true });

// Reported when an edit is not saved and no save result gives a reason.
export const NOT_SAVED = Object.freeze({ ok: false, error: SAVE_FAILED });

// Makes a failure from a save result that can be empty or have no error.
function toFailure(result) {
  return { ok: false, error: result?.error ?? SAVE_FAILED };
}

async function convertAndSave({ state, path, save }) {
  try {
    const { html, error } = convertJsonToHtml({ json: state.document, model: state.model });
    if (error) {
      return toFailure({ error: `${CONVERT_FAILED}: ${error}` });
    }
    const result = await save({ path, html });
    if (result?.ok) {
      return SAVED;
    }
    return toFailure(result);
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
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
export async function saveDocument({ state, path, save }) {
  const result = await convertAndSave({ state, path, save });
  if (!result.ok) {
    // eslint-disable-next-line no-console
    console.warn(`[form] Could not save ${path}`, result.error);
  }
  return result;
}
