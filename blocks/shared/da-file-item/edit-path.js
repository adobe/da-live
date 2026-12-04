import { getNx2, getNx2Api } from '../../../scripts/utils.js';

const { EDITOR, getConfiguredEditor, toEditorName } = await import(`${getNx2()}/utils/editor-path.js`);

export { EDITOR, getConfiguredEditor, toEditorName };

/**
 * Answers whether `.json` files of a site can open in the form editor: an `editor.path`
 * rule assigns the form editor and the site is a Helix 6 site. Helix 6 is only checked
 * when a rule names the form editor.
 * @param {{ org?: string, site?: string, editorConfs?: string[] }} params
 * @returns {Promise<boolean>}
 */
export async function isFormJsonSite({ org, site, editorConfs }) {
  if (!org || !site) return false;
  if (!editorConfs?.some((conf) => toEditorName(conf.split('=')[1]) === EDITOR.FORM)) return false;
  try {
    const { isHlx6 } = await getNx2Api();
    return Boolean(await isHlx6(org, site));
  } catch {
    return false;
  }
}

/**
 * Returns the editor link of a file. `.json` files open in the sheet editor, or in the
 * form editor when it is their configured editor on a Helix 6 site.
 * @param {{ path: string, ext: string, editor?: string, hlx6?: boolean }} params
 * @returns {string}
 */
export default function getEditPath({ path, ext, editor, hlx6 = false }) {
  if (ext === 'html' || ext === 'json') {
    const jsonInForm = ext === 'json' && hlx6 && toEditorName(editor) === EDITOR.FORM;
    const route = ext === 'html' || jsonInForm ? editor : '/sheet#';
    const lastIndex = path.lastIndexOf(`.${ext}`);

    if (route.includes('experience.adobe.com')) {
      return `${route}/${path.substring(0, lastIndex).split('/').slice(3).join('/')}`;
    }

    return `${route}${path.substring(0, lastIndex)}`;
  }
  return `/media#${path}`;
}
