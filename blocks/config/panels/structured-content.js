const STRUCTURED_CONTENT_EDITOR = 'https://da.live/form#';
const EDITOR_PATH_KEY = 'editor.path';
const EDITOR_SUFFIX = `=${STRUCTURED_CONTENT_EDITOR}`;

export function normalizeFolderPath(path) {
  if (typeof path !== 'string') return '';
  return `/${path.split('/').filter((part) => part && part !== '.').join('/')}`
    .replace(/\/+$/, '') || '';
}

export function parseEditorPath(value) {
  if (typeof value !== 'string') return { path: '', editor: '' };
  const separator = value.indexOf('=');
  if (separator === -1) return { path: '', editor: '' };
  const path = normalizeFolderPath(value.slice(0, separator));
  return { path, editor: value.slice(separator + 1) };
}

export function mappingPath(value) {
  if (typeof value !== 'string') return '';
  const mapping = parseEditorPath(value);
  return mapping.path;
}

export function mappingValue(path) {
  const normalized = normalizeFolderPath(path);
  return `${normalized}/${EDITOR_SUFFIX}`;
}

export function isStructuredContentMapping(row) {
  if (row?.key !== EDITOR_PATH_KEY) return false;
  const mapping = parseEditorPath(row.value);
  return mapping.path && mapping.editor === STRUCTURED_CONTENT_EDITOR;
}

export function conflictsWithCustomEditor(path, rows) {
  const selected = normalizeFolderPath(path);
  if (!selected) return [];
  return (rows || []).filter((row) => {
    if (row?.key !== EDITOR_PATH_KEY) return false;
    const mapping = parseEditorPath(row.value);
    if (!mapping.path || mapping.editor === STRUCTURED_CONTENT_EDITOR) return false;
    return selected === mapping.path;
  }).map((row) => parseEditorPath(row.value));
}

function validateRow(row) {
  const path = mappingPath(row.value);
  const segments = path.split('/').filter(Boolean);
  return path.startsWith('/') && segments.length >= 3
    && segments.every((segment) => segment !== '..' && !segment.includes('*'))
    ? {} : { value: 'Choose a folder inside a site.' };
}

export default {
  kind: 'rows',
  idKey: 'value',
  idOf: (row) => mappingPath(row.value),
  owns: isStructuredContentMapping,
  noun: 'folder',
  description: 'Choose folders whose documents should open in the Structured Content editor.',
  validate: validateRow,
  folderPicker: {
    pathOf: (row) => mappingPath(row.value),
    rowFor: (path) => ({ key: EDITOR_PATH_KEY, value: mappingValue(path) }),
    conflictFor: conflictsWithCustomEditor,
  },
  columns: [
    {
      key: 'value',
      label: 'Folder',
      hint: 'Documents in this folder and its subfolders open in the Structured Content editor.',
      display: (row) => mappingPath(row.value),
    },
  ],
};
