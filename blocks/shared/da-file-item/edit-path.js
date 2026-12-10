import { getNx2 } from '../../../scripts/utils.js';

const { EDITOR, getConfiguredEditor, toEditorName } = await import(`${getNx2()}/utils/editor-path.js`);

export { EDITOR, getConfiguredEditor, toEditorName };

/**
 * Returns the editor link of a file. `.json` files open in the sheet editor, or in the
 * form editor when an `editor.path` rule assigns it: such a folder holds structured content.
 * @param {{ path: string, ext: string, editor?: string }} params
 * @returns {string}
 */
export default function getEditPath({ path, ext, editor }) {
  if (ext === 'html' || ext === 'json') {
    const jsonInForm = ext === 'json' && toEditorName(editor) === EDITOR.FORM;
    const route = ext === 'html' || jsonInForm ? editor : '/sheet#';
    const lastIndex = path.lastIndexOf(`.${ext}`);

    if (route.includes('experience.adobe.com')) {
      return `${route}/${path.substring(0, lastIndex).split('/').slice(3).join('/')}`;
    }

    return `${route}${path.substring(0, lastIndex)}`;
  }
  return `/media#${path}`;
}
