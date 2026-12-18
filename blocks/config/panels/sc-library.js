// `sc-library` sheet: apps of the structured content editor (blocks/form), read by
// blocks/form/utils/extensions-config.js. The columns of the `library` sheet (title, path, icon,
// experience, ref) mean the same here; schemas, layout and group are added for the editor's
// views. Org + site rows, matched by name, site wins. Canvas and the classic editor never read
// this sheet.

import { all, validator, required, icon, ref } from '../editors/validators.js';
import { VALIDATION } from '../messages.js';

export const EXPERIENCES = ['view'];
export const LAYOUTS = ['full', 'split'];

// The editor names each row from its title, so "My App" and "my app" are the same extension.
export const nameOf = (row) => (row.title ?? '').trim().toLowerCase().replaceAll(' ', '-');

// A full https:// URL, a site path, or a local development server.
const isExtensionUrl = (value) => (
  /^(https:\/\/\S+|\/\S*|http:\/\/localhost(:\d+)?(\/\S*)?)$/i.test(value));

const isView = (row) => String(row.experience ?? '').trim() === 'view';

export const validateRow = validator({
  title: required(VALIDATION.title),
  path: all(
    required(VALIDATION.scExtensions.url),
    (value) => !value.split(',').every((part) => isExtensionUrl(part.trim()))
      && VALIDATION.scExtensions.urlFormat,
  ),
  icon,
  experience: (value) => value && !EXPERIENCES.includes(value)
    && VALIDATION.scExtensions.experience,
  layout: (value, row) => {
    if (!value) return null;
    if (!LAYOUTS.includes(value)) return VALIDATION.scExtensions.layout;
    return !isView(row) && VALIDATION.scExtensions.viewOnly;
  },
  group: (value, row) => value && !isView(row) && VALIDATION.scExtensions.viewOnly,
  ref: ref('uat'),
});

export default {
  kind: 'rows',
  idKey: 'title',
  idOf: nameOf,
  noun: 'extension',
  description: 'Apps authors open in the structured content editor: in the tools panel, or as a '
    + 'view in the header, such as a live preview. Each app receives the author\'s sign-in, so '
    + 'only add apps you trust.',
  validate: validateRow,
  columns: [
    {
      key: 'title',
      label: 'Title',
      hint: 'Label of the panel or view. An extension with the same title as an org extension replaces it.',
      required: true,
      placeholder: 'Kiosk preview',
    },
    {
      key: 'path',
      label: 'Path',
      hint: 'https:// URL of the app, or a path on this site. Separate several sources with commas.',
      required: true,
      placeholder: 'https://main--kiosk--org.aem.live/tools/preview.html',
    },
    {
      key: 'icon',
      label: 'Icon',
      hint: 'Optional URL or site path of the icon; add #id for an SVG symbol.',
      placeholder: 'https://example.com/icon.svg',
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
      hint: 'Views only. Split shows the view next to the fields, Full shows it in place of them.',
      options: [{ value: 'full', label: 'Full' }],
      emptyLabel: 'Split (default)',
    },
    {
      key: 'group',
      label: 'Group',
      hint: 'Views only. Views with the same group share one header tab with a menu.',
      placeholder: 'Previews',
    },
    {
      key: 'ref',
      label: 'Ref',
      hint: 'Optional. Only offer the app when the editor is opened with ?ref=<value>.',
      placeholder: 'uat',
    },
  ],
};
