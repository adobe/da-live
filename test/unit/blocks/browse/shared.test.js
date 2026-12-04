import { expect } from '@esm-bundle/chai';
import '../../setup-nx.js';
import getEditPath, {
  isFormEditor,
  isFormJsonSite,
} from '../../../../blocks/shared/da-file-item/edit-path.js';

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

  it('Opens json in the form editor when it is the configured editor on Helix 6', () => {
    const result = getEditPath({
      path: '/adobe/geometrixx/forms/product.json',
      ext: 'json',
      editor: '/form#',
      hlx6: true,
    });
    expect(result).to.equal('/form#/adobe/geometrixx/forms/product');
  });

  it('Keeps json in the sheet editor outside Helix 6 or the form editor', () => {
    const path = '/adobe/geometrixx/forms/product.json';
    expect(getEditPath({ path, ext: 'json', editor: '/form#' }))
      .to.equal('/sheet#/adobe/geometrixx/forms/product');
    expect(getEditPath({ path, ext: 'json', editor: '/canvas#', hlx6: true }))
      .to.equal('/sheet#/adobe/geometrixx/forms/product');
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

describe('browse/shared isFormJsonSite', () => {
  let savedFetch;
  let pings;

  beforeEach(() => {
    savedFetch = window.fetch;
    pings = [];
    window.fetch = async (url) => {
      if (String(url).includes('/ping/')) pings.push(String(url));
      const headers = String(url).endsWith('/hlx6') ? { 'x-api-upgrade-available': 'true' } : {};
      return new Response('', { headers });
    };
  });

  afterEach(() => {
    window.fetch = savedFetch;
  });

  it('Does not check Helix 6 without a form editor rule', async () => {
    const editorConfs = ['/fjs-org/hlx6/docs=/canvas#'];
    expect(await isFormJsonSite({ org: 'fjs-org', site: 'hlx6', editorConfs })).to.equal(false);
    expect(await isFormJsonSite({ org: 'fjs-org', site: 'hlx6' })).to.equal(false);
    expect(pings).to.have.lengthOf(0);
  });

  it('Answers whether a site with a form editor rule is a Helix 6 site', async () => {
    const editorConfs = ['/fjs-org/hlx6/forms=/form#'];
    expect(await isFormJsonSite({ org: 'fjs-org', site: 'hlx6', editorConfs })).to.equal(true);
    expect(await isFormJsonSite({ org: 'fjs-org', site: 'hlx5', editorConfs })).to.equal(false);
  });
});
