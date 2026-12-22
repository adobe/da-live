// `editor.path` rows in the data sheet hold `<path>=<editor>|<icon>|<label>`, read with the same
// parser the editors route with. The dialog edits the four fields; each row also keeps the sheet
// row it was read from as JSON (`source`, a flat string that cleanRow and sameRow handle), so an
// unchanged value is written back byte for byte and extra columns survive a save.

import { parseEditorPathRule } from '../../shared/da-file-item/edit-path.js';
import { all, validator, required, isPath } from '../editors/validators.js';
import { VALIDATION } from '../messages.js';

const RULE_KEY = 'editor.path';
const FIELDS = ['path', 'editor', 'icon', 'label'];

// A value without `=` isn't a rule; it shows whole as the path.
function fieldsOf(value) {
  const text = String(value ?? '');
  const rule = parseEditorPathRule(text);
  if (!rule) return { path: text.trim() };
  return { path: rule.pattern, editor: rule.editor, icon: rule.icon, label: rule.label };
}

const sameFields = (a, b) => FIELDS.every((key) => (a[key] || '') === (b[key] || ''));

// Empty fields are left out, as cleanRow leaves them out of edited rows.
function readRow(row) {
  const fields = Object.entries(fieldsOf(row.value)).filter(([, value]) => value);
  return { ...Object.fromEntries(fields), source: JSON.stringify(row) };
}

function writeRow({ source, ...fields }) {
  const original = source ? JSON.parse(source) : {};
  if (source && sameFields(fields, fieldsOf(original.value))) return original;
  const { path, editor, icon, label } = fields;
  const display = icon || label ? `|${icon ?? ''}|${label ?? ''}` : '';
  return { ...original, key: RULE_KEY, value: `${path}=${editor}${display}` };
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

// Browse renders the icon itself, so an SVG symbol reference (#id) has nothing to point at.
const iconUrl = (value) => value && !isPath(value) && VALIDATION.editorPaths.icon;

export const validateRow = validator({
  path: all(required(VALIDATION.editorPaths.path), pathPattern),
  editor: all(required(VALIDATION.editorPaths.editor), (value) => !isPath(value)
    && VALIDATION.urlOrPath('/form#')),
  icon: iconUrl,
});

export default {
  kind: 'rows',
  idKey: 'path',
  idOf: (row) => row.path,
  owns: (row) => row.key === RULE_KEY,
  readRow,
  writeRow,
  noun: 'editor path',
  description: 'Route matching paths to an editor. Paths are full paths that start with the org, '
    + 'like /org/site/forms. Form editor rules default to the Structured content type; the icon '
    + 'and type are optional overrides.',
  validate: validateRow,
  columns: [
    {
      key: 'path',
      label: 'Path pattern',
      hint: 'Without *, the rule matches every path that starts with it, e.g. /org/site/forms. '
        + 'With *, it must match the whole path: * matches within one segment '
        + '(/org/site/forms/foo*), and ** as a whole segment matches any number of segments '
        + '(/org/site/**/forms/**).',
      required: true,
      placeholder: '/org/site/forms',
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
      hint: 'Optional image URL (SVG, PNG, WebP, ...) shown in Browse. A path starting with / loads '
        + 'from da.live, not from your site; use a full URL for an icon on your site.',
      placeholder: 'https://main--site--org.aem.page/icons/story.svg',
    },
    {
      key: 'label',
      label: 'Type',
      hint: 'Optional Browse type label, shown as written. Leave empty to use the editor default.',
      placeholder: 'Structured content',
    },
  ],
};
