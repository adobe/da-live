// Test double for nx2/utils/editor-path.js (da-nx).
export const EDITOR = Object.freeze({
  EDIT: 'edit',
  CANVAS: 'canvas',
  FORM: 'form',
  SHEET: 'sheet',
});

export function parseEditorPathRule(value) {
  if (typeof value !== 'string') return undefined;
  const separator = value.indexOf('=');
  if (separator < 0) return undefined;
  const [editor, icon, ...label] = value.slice(separator + 1).split('|');
  return {
    pattern: value.slice(0, separator).trim(),
    editor: editor?.trim() || undefined,
    icon: icon?.trim() || undefined,
    label: label.join('|').trim() || undefined,
  };
}

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function compilePattern(pattern) {
  if (!pattern.includes('*')) {
    return {
      test: (path) => path.startsWith(pattern),
      literalLength: pattern.length,
      globstars: 0,
      wildcards: 0,
    };
  }
  const segments = pattern.replace(/\/+$/, '/').split('/')
    .map((segment) => (segment === '**' ? segment : segment.replace(/\*+/g, '*')))
    .filter((segment, i, all) => !(segment === '**' && all[i - 1] === '**'));
  const source = segments.map((segment, i) => (segment === '**'
    ? '(?:/[^/]+)*'
    : `${i ? '/' : ''}${segment === '*' ? '[^/]+' : segment.split('*').map(escapeRegExp).join('[^/]*')}`)).join('');
  const end = segments.at(-1) === '**' ? '(?:/|$)' : '';
  const regex = new RegExp(`^${source}${end}`);
  const literal = segments.filter((segment) => segment !== '**').join('/');
  return {
    test: (path) => regex.test(path),
    literalLength: literal.replaceAll('*', '').length,
    globstars: segments.filter((segment) => segment === '**').length,
    wildcards: (literal.match(/\*/g) || []).length,
  };
}

export function compileEditorPathRules(editorConfs) {
  const rules = (Array.isArray(editorConfs) ? editorConfs : [])
    .map(parseEditorPathRule)
    .filter(Boolean)
    .map((rule, index) => ({ rule: Object.freeze(rule), index, ...compilePattern(rule.pattern) }))
    .sort((a, b) => b.literalLength - a.literalLength
      || a.globstars - b.globstars
      || a.wildcards - b.wildcards
      || a.index - b.index);
  return (path) => (typeof path === 'string'
    ? rules.find(({ test }) => test(path))?.rule
    : undefined);
}

export function getConfiguredEditor(path, editorConfs, defaultEditor) {
  return compileEditorPathRules(editorConfs)(path)?.editor ?? defaultEditor;
}

export function toEditorName(editor) {
  if (!editor) return undefined;
  try {
    const name = new URL(editor, window.location.origin).pathname.slice(1);
    return Object.values(EDITOR).find((value) => value === name);
  } catch {
    return undefined;
  }
}

export const getEditorName = async () => undefined;
