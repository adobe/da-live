import { expect } from '@esm-bundle/chai';
import '../../setup-nx.js';
import { getNx } from '../../../../scripts/utils.js';
import { CON_ORIGIN } from '../../../../blocks/shared/constants.js';
import { needsContentLogin, loadContentImage } from '../../../../blocks/shared/content-login.js';
import { ensurePreviewProxySession } from '../../../../blocks/shared/preview-proxy.js';

const { setImsResult } = await import(`${getNx()}/utils/ims.js`);

const nextFrame = () => new Promise((resolve) => { setTimeout(resolve, 20); });

let requests;
let savedFetch;
let savedHref;

function setup() {
  requests = [];
  savedHref = window.location.href;
  savedFetch = window.fetch;
  setImsResult({ accessToken: { token: 'token' } });
  window.fetch = async (href, opts) => {
    const url = String(href?.url ?? href);
    if (url.includes('/ping/cookie-org/broken')) throw new Error('offline');
    if (!url.includes('/ping/') && !url.includes('.gimme_cookie')) return savedFetch(href, opts);
    requests.push(url);
    const headers = url.includes('/ping/cookie-org/hlx6') ? { 'x-api-upgrade-available': 'true' } : {};
    return new Response('', { status: 200, headers });
  };
}

function teardown() {
  window.fetch = savedFetch;
  setImsResult(undefined);
  localStorage.removeItem('hlx6-upgrade');
  window.history.replaceState(null, '', savedHref);
}

const cookieRequests = () => requests.filter((url) => url.includes('gimme_cookie'));

function addImage(parent, src) {
  const img = document.createElement('img');
  img.setAttribute('src', src);
  img.loads = 0;
  img.setAttribute = function countLoads(name, value) {
    if (name === 'src') this.loads += 1;
    HTMLImageElement.prototype.setAttribute.call(this, name, value);
  };
  parent.append(img);
  return img;
}

describe('content login', () => {
  let root;

  beforeEach(() => {
    setup();
    root = document.createElement('div');
    root.addEventListener('error', loadContentImage, true);
  });

  afterEach(teardown);

  it('is needed on a legacy site', async () => {
    expect(await needsContentLogin('cookie-org', 'legacy')).to.equal(true);
  });

  it('is not needed on a Helix 6 site', async () => {
    expect(await needsContentLogin('cookie-org', 'hlx6')).to.equal(false);
  });

  it('is needed when the Helix 6 check fails', async () => {
    expect(await needsContentLogin('cookie-org', 'broken')).to.equal(true);
  });

  it('gets the cookie once and loads failed content.da.live images again on Helix 6', async () => {
    window.history.replaceState(null, '', '#/cookie-org/hlx6/page');
    const one = addImage(root, `${CON_ORIGIN}/other-org/library/one.png`);
    const two = addImage(root, `${CON_ORIGIN}/other-org/library/two.png`);
    one.dispatchEvent(new Event('error'));
    two.dispatchEvent(new Event('error'));
    await nextFrame();
    expect(cookieRequests()).to.deep.equal([`${CON_ORIGIN}/other-org/library/.gimme_cookie`]);
    expect(one.loads).to.equal(1);
    expect(two.loads).to.equal(1);
  });

  it('loads an image again only once', async () => {
    window.history.replaceState(null, '', '#/cookie-org/hlx6/page');
    const img = addImage(root, `${CON_ORIGIN}/other-org/library/missing.png`);
    img.dispatchEvent(new Event('error'));
    await nextFrame();
    img.dispatchEvent(new Event('error'));
    await nextFrame();
    expect(img.loads).to.equal(1);
  });

  it('gets the cookie again for a later image, e.g. after a failed login', async () => {
    window.history.replaceState(null, '', '#/cookie-org/hlx6/page');
    for (const name of ['one', 'two']) {
      const img = addImage(root, `${CON_ORIGIN}/other-org/library/${name}.png`);
      img.dispatchEvent(new Event('error'));
      // eslint-disable-next-line no-await-in-loop
      await nextFrame();
    }
    expect(cookieRequests().length).to.equal(2);
  });

  it('gets the cookie before a plugin of another org is shown on Helix 6', async () => {
    window.history.replaceState(null, '', '#/cookie-org/hlx6/page');
    const url = `${CON_ORIGIN}/other-org/library/plugin.html`;
    expect(await ensurePreviewProxySession(url, { currentOrg: 'cookie-org' })).to.equal(false);
    expect(cookieRequests()).to.deep.equal([`${CON_ORIGIN}/other-org/library/.gimme_cookie`]);
  });

  it('gets no other cookie for a plugin of another org on a legacy page', async () => {
    window.history.replaceState(null, '', '#/cookie-org/legacy/page');
    const url = `${CON_ORIGIN}/other-org/library/plugin.html`;
    await ensurePreviewProxySession(url, { currentOrg: 'cookie-org' });
    expect(cookieRequests()).to.deep.equal([]);
  });

  it('ignores failed images from other hosts', async () => {
    window.history.replaceState(null, '', '#/cookie-org/hlx6/page');
    const img = addImage(root, '/not-content.png');
    img.dispatchEvent(new Event('error'));
    await nextFrame();
    expect(img.loads).to.equal(0);
    expect(cookieRequests()).to.deep.equal([]);
  });

  it('ignores failed images on a legacy page, which gets the cookie up front', async () => {
    window.history.replaceState(null, '', '#/cookie-org/legacy/page');
    const img = addImage(root, `${CON_ORIGIN}/cookie-org/legacy/missing.png`);
    img.dispatchEvent(new Event('error'));
    await nextFrame();
    expect(img.loads).to.equal(0);
    expect(cookieRequests()).to.deep.equal([]);
  });
});

describe('content.da.live images in the editors on Helix 6', () => {
  beforeEach(() => {
    setup();
    window.history.replaceState(null, '', '#/cookie-org/hlx6/page');
  });

  afterEach(teardown);

  [
    ['da-editor', () => import('../../../../blocks/edit/da-editor/da-editor.js')],
    ['da-prepare', () => import('../../../../blocks/edit/da-prepare/da-prepare.js')],
    ['da-library', () => import('../../../../blocks/edit/da-library/da-library.js')],
    ['ew-editor-doc', () => import('../../../../blocks/canvas/ew-editor-doc/ew-editor-doc.js')],
    ['prepare-menu', () => import('../../../../blocks/canvas/editor-utils/prepare-menu.js')],
    ['da-tool-panel', () => import('../../../../blocks/shared/tool-panel/tool-panel.js')],
    ['ew-panel-library', () => import('../../../../blocks/canvas/ew-panel-extensions/ew-panel-library.js')],
  ].forEach(([name, load]) => {
    it(`${name} loads them again with the cookie`, async () => {
      await load();
      const el = document.createElement(name);
      el.config = [];
      document.body.append(el);
      await el.updateComplete;
      const img = addImage(el.shadowRoot, `${CON_ORIGIN}/other-org/library/one.png`);
      img.dispatchEvent(new Event('error'));
      await nextFrame();
      expect(img.loads).to.equal(1);
      el.remove();
    });
  });
});
