// `editor.path` rows in the data sheet hold `<path>=<editor>|<icon>|<label>`, read with the same
// parser the editors route with. The dialog edits the four fields, and the path can also be
// picked by browsing folders. Each row keeps the sheet row it was read from as JSON (`source`, a
// flat string that cleanRow and sameRow handle), so an unchanged value is written back byte for
// byte and extra columns survive a save.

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

// Where browsing starts for a path: the folders before its first wildcard, without the last
// segment, which may be a document or the start of a name (`/org/site/docs` also matches
// `/org/site/docs-archive`). '' when no folder is known.
export function browseFolder(path) {
  const value = String(path ?? '').trim();
  if (!value.startsWith('/')) return '';
  const segments = value.slice(1).split('/');
  const wildcard = segments.findIndex((segment) => segment.includes('*'));
  const folder = segments.slice(0, wildcard === -1 ? -1 : wildcard).filter(Boolean);
  return folder.length ? `/${folder.join('/')}` : '';
}

// The folder a rule maps as a whole (`/org/site/docs/`), so browsing doesn't offer it again.
const mappedFolder = (path) => (path?.endsWith('/') && !path.includes('*')
  ? path.replace(/\/+$/, '') : '');

const pathPattern = (value) => {
  if (!value) return null;
  if (!value.startsWith('/') || /\s/.test(value)) return VALIDATION.editorConfig.path;
  const segments = value.split('/');
  if (segments.some((segment) => segment.includes('**') && segment !== '**')) {
    return VALIDATION.editorConfig.wildcard;
  }
  return null;
};

// Browse renders the icon itself, so an SVG symbol reference (#id) has nothing to point at.
const iconUrl = (value) => value && !isPath(value) && VALIDATION.editorConfig.icon;

export const validateRow = validator({
  path: all(required(VALIDATION.editorConfig.path), pathPattern),
  editor: all(required(VALIDATION.editorConfig.editor), (value) => !isPath(value)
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
  noun: 'mapping',
  searchPlaceholder: 'Search paths, editors or types',
  description: 'Choose the editor that opens documents, by path. Paths are full paths that start '
    + 'with the org, like /org/site/forms/. Form editor mappings show as Structured content in '
    + 'Browse; the icon and type are optional overrides.',
  validate: validateRow,
  // Browsing fills in the path field with the chosen folder and its trailing slash, so the
  // mapping covers that folder and not similarly named siblings.
  folderPicker: {
    key: 'path',
    folderOf: browseFolder,
    pathFor: (folder) => `${folder}/`,
    mappedFolder,
  },
  columns: [
    {
      key: 'path',
      label: 'Path',
      hint: 'Browse to a folder or type a path. Without *, the mapping matches every path that '
        + 'starts with it, e.g. /org/site/forms/. With *, it must match the whole path: * matches '
        + 'within one segment (/org/site/forms/foo*), and ** as a whole segment matches any number '
        + 'of segments (/org/site/**/forms/**).',
      required: true,
      placeholder: '/org/site/forms/',
    },
    {
      key: 'editor',
      label: 'Editor',
      className: 'config-table-editor-target',
      hint: 'A path on da.live such as /form#, or the full URL of an editor.',
      required: true,
      placeholder: '/form# or https://example.com/editor',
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
