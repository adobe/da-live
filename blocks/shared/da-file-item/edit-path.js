import { getNx2 } from '../../../scripts/utils.js';

const { EDITOR, getConfiguredEditor, toEditorName } = await import(`${getNx2()}/utils/editor-path.js`);

export { EDITOR, getConfiguredEditor, toEditorName };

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
