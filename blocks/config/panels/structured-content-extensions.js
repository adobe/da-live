// `structured-content-extensions` sheet: apps of the structured content editor (blocks/form),
// read by blocks/form/utils/extensions-config.js. Org + site rows, matched by name, site wins.
// Canvas and the classic editor never read this sheet.

import { all, validator, required } from '../editors/validators.js';
import { VALIDATION } from '../messages.js';

export const EXPERIENCES = ['panel', 'view'];
export const LAYOUTS = ['full', 'split', 'both'];

// The editor names each row from its name, so "My App" and "my app" are the same extension.
export const nameOf = (row) => (row.name ?? '').trim().toLowerCase().replaceAll(' ', '-');

// A full https:// URL, a site path, or a local development server.
const isExtensionUrl = (value) => (
  /^(https:\/\/\S+|\/\S*|http:\/\/localhost(:\d+)?(\/\S*)?)$/i.test(value));

const isView = (row) => String(row.experience ?? '').trim() === 'view';

export const validateRow = validator({
  name: required(VALIDATION.name),
  url: all(
    required(VALIDATION.scExtensions.url),
    (value) => !isExtensionUrl(value) && VALIDATION.scExtensions.urlFormat,
  ),
  experience: (value) => value && !EXPERIENCES.includes(value)
    && VALIDATION.scExtensions.experience,
  layout: (value, row) => {
    if (!value) return null;
    if (!LAYOUTS.includes(value)) return VALIDATION.scExtensions.layout;
    return !isView(row) && VALIDATION.scExtensions.viewOnly;
  },
  group: (value, row) => value && !isView(row) && VALIDATION.scExtensions.viewOnly,
});

export default {
  kind: 'rows',
  idKey: 'name',
  idOf: nameOf,
  noun: 'extension',
  description: 'Apps authors open in the structured content editor: in the tools panel, or as a '
    + 'view in the header, such as a live preview. Each app receives the author\'s sign-in, so '
    + 'only add apps you trust.',
  validate: validateRow,
  columns: [
    {
      key: 'name',
      label: 'Name',
      hint: 'Label of the panel or view. An extension with the same name as an org extension replaces it.',
      required: true,
      placeholder: 'Kiosk preview',
    },
    {
      key: 'url',
      label: 'URL',
      hint: 'https:// URL of the app, or a path on this site.',
      required: true,
      placeholder: 'https://main--kiosk--org.aem.live/tools/preview.html',
    },
    {
      key: 'experience',
      label: 'Opens in',
      hint: 'Where the app opens.',
      options: [{ value: 'view', label: 'Header view' }],
      emptyLabel: 'Tools panel (default)',
    },
    {
      key: 'schemas',
      label: 'Schemas',
      hint: 'Optional. Only offer the app for these schemas, comma-separated. Empty means every schema.',
      placeholder: 'roast, product',
    },
    {
      key: 'layout',
      label: 'Layout',
      hint: 'Views only. Full fills the editor, Split shows it next to the fields, Both lets the author switch.',
      options: [
        { value: 'full', label: 'Full' },
        { value: 'split', label: 'Split' },
      ],
      emptyLabel: 'Both (default)',
    },
    {
      key: 'group',
      label: 'Group',
      hint: 'Views only. Views with the same group share one header tab with a menu.',
      placeholder: 'Previews',
    },
  ],
};
