// Plugin rows of the `library` sheet, read by the canvas, classic and form editors as their
// `editors` column says (blocks/shared/extensions/surfaces.js): org + site rows, matched by name,
// site wins. The built-in library entries in the same sheet belong to the Library
// tab and are left alone.

import {
  all, validator, required, isPath, icon, ref,
} from '../editors/validators.js';
import { VALIDATION } from '../messages.js';
import { ALL_SURFACES, SURFACES, parseSurfaces } from '../../shared/extensions/surfaces.js';

// The canvas names each row from its title, so "My Tool" and "my tool" are the same plugin.
const nameOf = (row) => (row.title ?? '').trim().toLowerCase().replaceAll(' ', '-');

const LIBRARY_ENTRIES = new Set(['blocks', 'templates', 'icons', 'placeholders', 'aem-assets']);

export const validateRow = validator({
  title: all(
    required(VALIDATION.title),
    (value) => LIBRARY_ENTRIES.has(nameOf({ title: value })) && VALIDATION.plugins.reserved,
  ),
  path: all(
    required(VALIDATION.plugins.url),
    (value) => !value.split(',').every((part) => isPath(part.trim()))
      && VALIDATION.plugins.urls,
  ),
  icon,
  ref: ref('uat'),
  surface: (value) => parseSurfaces(value)
    .some((surface) => surface !== ALL_SURFACES && !SURFACES.includes(surface))
    && VALIDATION.plugins.surface,
});

export default {
  kind: 'rows',
  idKey: 'title',
  idOf: nameOf,
  owns: (row) => !LIBRARY_ENTRIES.has(nameOf(row)),
  noun: 'plugin',
  description: 'Tools authors can open from the editor, such as a media library or a tagger.',
  validate: validateRow,
  columns: [
    {
      key: 'title',
      label: 'Title',
      hint: 'Panel name. A plugin with the same name as an org plugin replaces it.',
      required: true,
      placeholder: 'Media Library',
    },
    {
      key: 'path',
      label: 'Path',
      hint: 'URL of the plugin, or a path on this site. Separate several sources with commas.',
      required: true,
      placeholder: 'https://main--site--org.aem.live/tools/plugins/my-plugin.html',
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
      hint: 'How the plugin opens.',
      // The classic editor opens any value containing "dialog" in a dialog; the canvas only knows
      // fullsize-dialog and window and shows everything else in the side panel. The structured
      // content editor shows preview plugins as a view next to the form instead of in its
      // panel; the document editors leave them out.
      options: [
        { value: 'dialog', label: 'Dialog (classic editor)' },
        { value: 'fullsize-dialog', label: 'Full-size dialog' },
        { value: 'window', label: 'New window' },
        { value: 'preview', label: 'Preview next to the form (structured content)' },
      ],
      emptyLabel: 'Side panel (default)',
    },
    {
      key: 'surface',
      label: 'Surface',
      hint: 'Where the plugin shows: canvas, form, or both separated by a comma, or all. Empty shows '
        + 'it in the document editors only, canvas and classic.',
      placeholder: 'canvas, form',
    },
    {
      key: 'ref',
      label: 'Ref',
      hint: 'Optional. Only show the plugin when the editor is opened with ?ref=<value>.',
      placeholder: 'uat',
    },
  ],
};
