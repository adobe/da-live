import { getNx2 } from '../../../scripts/utils.js';

const { EDITOR, getConfiguredEditor } = await import(`${getNx2()}/utils/editor-path.js`);

export { getConfiguredEditor };

/**
 * Answers whether an editor URL is the form editor.
 * @param {string} [editor] The editor URL, e.g. `/form#` or `https://da.live/form#`.
 * @returns {boolean}
 */
export function isFormEditor(editor) {
  if (!editor) return false;
  try {
    return new URL(editor, window.location.origin).pathname.slice(1) === EDITOR.FORM;
  } catch {
    return false;
  }
}

export default function getEditPath({ path, ext, editor }) {
  if (ext === 'html' || ext === 'json') {
    const route = ext === 'html' ? editor : '/sheet#';
    const lastIndex = path.lastIndexOf(`.${ext}`);

    if (route.includes('experience.adobe.com')) {
      return `${route}/${path.substring(0, lastIndex).split('/').slice(3).join('/')}`;
    }

    return `${route}${path.substring(0, lastIndex)}`;
  }
  return `/media#${path}`;
}
