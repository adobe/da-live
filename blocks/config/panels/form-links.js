/* eslint-disable no-template-curly-in-string -- the hints show the URL placeholders */
// `editor.structuredContent.previewUrl` / `liveUrl` in the `data` sheet, as read by
// blocks/form/utils/config.js. Site overrides org.

import { VALIDATION } from '../messages.js';

const HTTPS_URL = /^https:\/\/\S+$/i;

export function validateOpenUrl(value) {
  return HTTPS_URL.test(value) ? null : VALIDATION.https;
}

const PLACEHOLDERS = 'Use ${path}, ${slug} and ${schema} for the record. Empty opens the record\'s JSON.';

export default {
  description: 'Choose the page the structured content editor opens after an author sends a record.',
  fields: [
    {
      key: 'editor.structuredContent.previewUrl',
      label: 'Preview page',
      hint: `Opens after Update. ${PLACEHOLDERS}`,
      placeholder: 'https://app.example.com/${schema}/${slug}?preview=true',
      validate: validateOpenUrl,
    },
    {
      key: 'editor.structuredContent.liveUrl',
      label: 'Published page',
      hint: `Opens after Publish. ${PLACEHOLDERS}`,
      placeholder: 'https://app.example.com/${schema}/${slug}',
      validate: validateOpenUrl,
    },
  ],
};
