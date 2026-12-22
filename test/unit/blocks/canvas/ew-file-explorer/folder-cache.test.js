import { expect } from '@esm-bundle/chai';
import { setNx } from '../../../../../scripts/utils.js';
import { listFolderCached, clearFolderCache } from '../../../../../blocks/canvas/ew-file-explorer/folder-cache.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

describe('folder-cache', () => {
  let savedFetch;
  let savedNow;
  let calls;
  let status;
  let now;

  beforeEach(() => {
    clearFolderCache();
    calls = [];
    status = 200;
    now = 1000;
    savedNow = Date.now;
    Date.now = () => now;
    savedFetch = window.fetch;
    window.fetch = async (url) => {
      calls.push(String(url));
      return status === 200
        ? new Response(JSON.stringify([{ name: 'a.html', path: '/org/site/a.html', ext: 'html' }]))
        : new Response('', { status });
    };
  });

  afterEach(() => {
    window.fetch = savedFetch;
    Date.now = savedNow;
  });

  const lists = () => calls.filter((url) => url.includes('/list/')).length;

  it('shares one fetch per folder for a minute', async () => {
    const [first, second] = await Promise.all([
      listFolderCached('/org/site'),
      listFolderCached('/org/site'),
    ]);
    expect(first).to.equal(second);
    now += 59 * 1000;
    await listFolderCached('/org/site');
    expect(lists()).to.equal(1);
    now += 2 * 1000;
    await listFolderCached('/org/site');
    expect(lists()).to.equal(2);
  });

  it('refetches when fresh, and the fresh listing is reused', async () => {
    await listFolderCached('/org/site');
    await listFolderCached('/org/site', { fresh: true });
    await listFolderCached('/org/site');
    expect(lists()).to.equal(2);
  });

  it('does not cache failures', async () => {
    status = 403;
    expect(Array.isArray(await listFolderCached('/org/site'))).to.be.false;
    status = 200;
    expect(await listFolderCached('/org/site')).to.have.length(1);
    expect(lists()).to.equal(2);
  });
});
