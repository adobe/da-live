// Test double for nx2/utils/editor-path.js (da-nx). Same EDITOR, matching and name logic.
export const EDITOR = Object.freeze({
  EDIT: 'edit',
  CANVAS: 'canvas',
  FORM: 'form',
  SHEET: 'sheet',
});

export function getConfiguredEditor(path, editorConfs, defaultEditor) {
  const matchedConfs = (editorConfs || []).filter(
    (conf) => path.startsWith(conf.split('=')[0]),
  );
  if (matchedConfs.length === 0) return defaultEditor;

  const matchedConf = matchedConfs.sort(
    (a, b) => b.split('=')[0].length - a.split('=')[0].length,
  )[0];
  return matchedConf.split('=')[1];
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
