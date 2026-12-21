// `editor.path` rows are stored in the data sheet as path=editor|icon|label. Keep that
// serialized shape at the config boundary; the editor manages the fields separately.

import { all, validator, required, isPath, icon } from '../editors/validators.js';
import { VALIDATION } from '../messages.js';

const RULE_KEY = 'editor.path';

function readRow(row) {
  const [route, iconValue = '', ...labelParts] = String(row.value ?? '').split('|');
  const label = labelParts.join('|');
  const separator = route.indexOf('=');
  return {
    path: separator < 0 ? route : route.slice(0, separator),
    editor: separator < 0 ? '' : route.slice(separator + 1),
    icon: iconValue,
    label,
    rawValue: String(row.value ?? ''),
    originalPath: separator < 0 ? route : route.slice(0, separator),
    originalEditor: separator < 0 ? '' : route.slice(separator + 1),
    originalIcon: iconValue,
    originalLabel: label,
  };
}

function writeRow({
  path, editor, icon: iconValue, label, rawValue,
  originalPath, originalEditor, originalIcon, originalLabel,
}) {
  if (rawValue !== undefined
    && path === originalPath
    && editor === originalEditor
    && iconValue === originalIcon
    && label === originalLabel) {
    return { key: RULE_KEY, value: rawValue };
  }
  const hasDisplayOverrides = iconValue || label;
  const value = `${path}=${editor}${hasDisplayOverrides ? `|${iconValue ?? ''}|${label ?? ''}` : ''}`;
  return { key: RULE_KEY, value };
}

const pathPattern = (value) => {
  if (!value) return null;
  if (!value.startsWith('/') || /\s/.test(value)) return VALIDATION.editorPaths.path;
  const segments = value.split('/');
  if (segments.some((segment) => segment.includes('**') && segment !== '**')) {
    return VALIDATION.editorPaths.wildcard;
  }
  return null;
};

export const validateRow = validator({
  path: all(required(VALIDATION.editorPaths.path), pathPattern),
  editor: all(required(VALIDATION.editorPaths.editor), (value) => !isPath(value)
    && VALIDATION.urlOrPath('/form#')),
  icon,
});

export default {
  kind: 'rows',
  idKey: 'path',
  idOf: (row) => row.path,
  owns: (row) => row.key === RULE_KEY,
  readRow,
  writeRow,
  noun: 'editor path',
  description: 'Route matching paths to an editor. Use * within a path segment and ** as a '
    + 'whole segment to match zero or more segments. Form editor rules default to Structured '
    + 'content; icon and type overrides are optional.',
  validate: validateRow,
  columns: [
    {
      key: 'path',
      label: 'Path pattern',
      hint: 'Use * within one segment (for example /forms/foo*) or ** for any number of segments '
        + '(for example /sites/**/forms). Existing paths without wildcards remain prefix matches.',
      required: true,
      placeholder: '/forms/**',
    },
    {
      key: 'editor',
      label: 'Editor URL',
      hint: 'URL or path of the editor. Form editor rules default to Structured content.',
      required: true,
      placeholder: 'https://da.live/form#',
    },
    {
      key: 'icon',
      label: 'Icon',
      hint: 'Optional SVG URL or site path; add #icon to reference a symbol.',
      placeholder: '/img/icons/s2-icon-filetext-20-n.svg#icon',
    },
    {
      key: 'label',
      label: 'Type',
      hint: 'Optional Browse type label. Leave empty to use the editor default.',
      placeholder: 'Structured content',
    },
  ],
};
