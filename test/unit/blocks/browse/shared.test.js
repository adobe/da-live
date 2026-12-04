import { expect } from '@esm-bundle/chai';
import '../../setup-nx.js';
import getEditPath, { isFormEditor } from '../../../../blocks/shared/da-file-item/edit-path.js';

describe('browse/shared getEditPath', () => {
  it('Builds an edit path for html using the editor route', () => {
    const result = getEditPath({
      path: '/adobe/geometrixx/page.html',
      ext: 'html',
      editor: '/edit#',
    });
    expect(result).to.equal('/edit#/adobe/geometrixx/page');
  });

  it('Builds a sheet path for json regardless of editor argument', () => {
    const result = getEditPath({
      path: '/adobe/geometrixx/data.json',
      ext: 'json',
      editor: '/edit#',
    });
    expect(result).to.equal('/sheet#/adobe/geometrixx/data');
  });

  it('Strips org/repo prefix when route targets experience.adobe.com', () => {
    const result = getEditPath({
      path: '/adobe/geometrixx/folder/page.html',
      ext: 'html',
      editor: 'https://experience.adobe.com/edit',
    });
    expect(result).to.equal('https://experience.adobe.com/edit/folder/page');
  });

  it('Falls back to /media# for unsupported extensions', () => {
    const result = getEditPath({
      path: '/adobe/geometrixx/image.png',
      ext: 'png',
      editor: '/edit#',
    });
    expect(result).to.equal('/media#/adobe/geometrixx/image.png');
  });
});

describe('browse/shared isFormEditor', () => {
  it('Recognizes relative and absolute form editor URLs only', () => {
    expect(isFormEditor('/form#')).to.equal(true);
    expect(isFormEditor('https://da.live/form#')).to.equal(true);
    expect(isFormEditor('/formy#')).to.equal(false);
    expect(isFormEditor('/edit#')).to.equal(false);
    expect(isFormEditor(undefined)).to.equal(false);
  });
});
