const EDITOR_PATH_KEY = 'editor.path';

export function normalizeFolderPath(path) {
  if (typeof path !== 'string') return '';
  return `/${path.split('/').filter((part) => part && part !== '.').join('/')}`
    .replace(/\/+$/, '') || '';
}

export function parseEditorPath(value) {
  if (typeof value !== 'string') return { path: '', target: '' };
  const separator = value.indexOf('=');
  if (separator === -1) return { path: '', target: '' };
  const path = normalizeFolderPath(value.slice(0, separator));
  return { path, target: value.slice(separator + 1) };
}

export function mappingPath(value) {
  if (typeof value !== 'string') return '';
  const mapping = parseEditorPath(value);
  return mapping.path;
}

export function mappingTarget(value) {
  if (typeof value !== 'string') return '';
  return parseEditorPath(value).target;
}

export function mappingValue(path, target) {
  const normalized = normalizeFolderPath(path);
  return `${normalized}/=${String(target ?? '').trim()}`;
}

export function isEditorPathMapping(row) {
  if (row?.key !== EDITOR_PATH_KEY) return false;
  return !!parseEditorPath(row.value).path;
}

function validateRow(row) {
  const path = mappingPath(row.value);
  const target = mappingTarget(row.value);
  const segments = path.split('/').filter(Boolean);
  if (!path.startsWith('/') || segments.length < 2
    || !segments.every((segment) => segment !== '..' && !segment.includes('*'))) {
    return { value: 'Choose a folder inside a site.' };
  }
  return target.trim() ? {} : { value: 'Enter an editor.' };
}

export default {
  kind: 'rows',
  idKey: 'value',
  idOf: (row) => mappingPath(row.value),
  owns: isEditorPathMapping,
  noun: 'mapping',
  searchPlaceholder: 'Search folders or editors',
  description: 'Map folders to editor destinations.',
  validate: validateRow,
  folderPicker: {
    pathOf: (row) => mappingPath(row.value),
    targetOf: (row) => mappingTarget(row.value),
    rowFor: (path, target) => ({ key: EDITOR_PATH_KEY, value: mappingValue(path, target) }),
  },
  columns: [
    {
      key: 'value',
      label: 'Folder',
      hint: 'Documents in this folder and its subfolders open in this editor.',
      display: (row) => mappingPath(row.value),
    },
    {
      key: 'target',
      label: 'Editor',
      className: 'config-table-editor-target',
      display: (row) => mappingTarget(row.value),
    },
  ],
};
