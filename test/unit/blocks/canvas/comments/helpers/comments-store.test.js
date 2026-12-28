import { expect } from '@esm-bundle/chai';
import { stub } from 'sinon';
import { setNx, getNx2Api } from '../../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { createCommentsStore } = await import('../../../../../../blocks/canvas/comments/helpers/comments-store.js');

// nx2 api.js pings `/ping/{org}/{site}` to tell Helix 6 sites from legacy ones and caches the
// answer, so prime it once and keep the pings out of the request lists below. Each paced test
// uses its own Helix 6 site, so it gets a fresh per-site limiter.
async function primeHlx6Cache(orgSitePairs, headers = {}) {
  const tempStub = stub(window, 'fetch').callsFake(async () => new Response('', { status: 200, headers }));
  try {
    const { isHlx6 } = await getNx2Api();
    await Promise.all(orgSitePairs.map(([org, site]) => isHlx6(org, site)));
  } finally {
    tempStub.restore();
  }
}

before(async () => {
  await primeHlx6Cache([['o', 'r']]);
  await primeHlx6Cache(
    ['h6a', 'h6b', 'h6c', 'h6d', 'h6e'].map((site) => ['h6o', site]),
    { 'x-api-upgrade-available': 'true' },
  );
});

let originalFetch;

function mockFetch(handler) {
  if (!originalFetch) originalFetch = window.fetch;
  window.fetch = (url, opts) => Promise.resolve(handler({ url: url.toString(), opts }));
}

function restoreFetch() {
  if (originalFetch) window.fetch = originalFetch;
  originalFetch = null;
}

const fileId = (url) => new URL(url).pathname.split('/').pop().replace('.json', '');
const isList = (url) => url.includes('/list/') || new URL(url).pathname.endsWith('/');

// Answers lists the way each backend does: da-admin with `name` and `ext`, the Helix 6 source
// bus with file names and content types, and a 404 for a folder that is missing or empty.
function listResponse(url, ids) {
  if (url.includes('/list/')) {
    return Response.json(ids.map((id) => ({ path: `/o/r/${id}.json`, name: id, ext: 'json' })));
  }
  if (!ids.length) return new Response(null, { status: 404 });
  return Response.json(ids.map((id) => ({ name: `${id}.json`, 'content-type': 'application/json' })));
}

function makeServerMock({ failNext = false, onCall } = {}) {
  const serverData = new Map();
  let shouldFail = failNext;
  mockFetch(async ({ url, opts }) => {
    const method = opts?.method || 'GET';
    onCall?.({ url, method, opts });
    const id = fileId(url);

    if (method === 'POST') {
      if (shouldFail) {
        shouldFail = false;
        return new Response(null, { status: 500 });
      }
      const text = typeof opts.body === 'string' ? opts.body : await opts.body.get('data').text();
      serverData.set(id, JSON.parse(text));
      return new Response(null, { status: 201 });
    }
    if (method === 'DELETE') {
      if (shouldFail) {
        shouldFail = false;
        return new Response(null, { status: 500 });
      }
      serverData.delete(id);
      return new Response(null, { status: 204 });
    }
    if (isList(url)) return listResponse(url, [...serverData.keys()]);
    if (serverData.has(id)) return Response.json(serverData.get(id));
    return new Response(null, { status: 404 });
  });
  return serverData;
}

describe('comments-store: store basics', () => {
  let store;

  beforeEach(() => {
    makeServerMock();
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
  });
  afterEach(() => restoreFetch());

  it('starts empty', () => {
    expect(store.size).to.equal(0);
    let count = 0;
    store.forEach(() => { count += 1; });
    expect(count).to.equal(0);
  });

  it('is not loaded until the first load completes', async () => {
    expect(store.loaded).to.equal(false);
    await store.load();
    expect(store.loaded).to.equal(true);
  });

  it('notifies once on the first load even when there are no comments', async () => {
    let fired = 0;
    store.observe(() => { fired += 1; });
    await store.load();
    expect(fired).to.equal(1);
    expect(store.loaded).to.equal(true);
    expect(store.loadError).to.equal(false);
  });

  it('get returns undefined for missing ids', () => {
    expect(store.get('missing')).to.be.undefined;
  });

  it('observe fires after successful set', async () => {
    let fired = 0;
    store.observe(() => { fired += 1; });
    await store.set('a', { id: 'a', body: 'hi' });
    expect(fired).to.equal(1);
  });

  it('unobserve stops the callback', async () => {
    let fired = 0;
    const fn = () => { fired += 1; };
    store.observe(fn);
    store.unobserve(fn);
    await store.set('a', { id: 'a', body: 'hi' });
    expect(fired).to.equal(0);
  });

  it('forEach iterates with (value, id, map) signature', async () => {
    await store.set('a', { id: 'a', body: '1' });
    await store.set('b', { id: 'b', body: '2' });
    const seen = [];
    store.forEach((_value, id, map) => {
      seen.push({ id, isMap: map === store });
    });
    expect(seen.length).to.equal(2);
    expect(seen[0].id).to.equal('a');
    expect(seen[0].isMap).to.be.true;
    expect(seen[1].id).to.equal('b');
  });
});

describe('comments-store: source API', () => {
  afterEach(() => restoreFetch());

  it('sends legacy comment requests through nx2 to DA admin', async () => {
    const calls = [];
    makeServerMock({ onCall: ({ url, method }) => calls.push(`${method} ${url.replace(/\?nocache=\d+$/, '')}`) });
    const store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });

    await store.set('a', { id: 'a', body: 'hi' });
    await store.load();

    expect(calls).to.deep.equal([
      'POST https://admin.da.live/source/o/r/.da/comments/doc-1/a.json',
      'GET https://admin.da.live/list/o/r/.da/comments/doc-1',
      'GET https://admin.da.live/source/o/r/.da/comments/doc-1/a.json',
    ]);
  });

  it('sends Helix 6 comment requests straight to the source API', async () => {
    const calls = [];
    let posted;
    makeServerMock({
      onCall: ({ url, method, opts }) => {
        calls.push(`${method} ${url.replace(/\?nocache=\d+$/, '')}`);
        if (method === 'POST') posted = opts;
      },
    });
    const store = createCommentsStore({ docId: 'DOC1', owner: 'h6o', repo: 'h6a' });

    await store.set('a', { id: 'a', body: 'hi' });
    await store.load();

    expect(calls).to.deep.equal([
      'POST https://api.aem.live/h6o/sites/h6a/source/.da/comments/DOC1/a.json',
      'GET https://api.aem.live/h6o/sites/h6a/source/.da/comments/DOC1/',
      'GET https://api.aem.live/h6o/sites/h6a/source/.da/comments/DOC1/a.json',
    ]);
    expect(posted.body).to.equal('{"id":"a","body":"hi"}');
    expect(posted.headers['Content-Type']).to.equal('application/json');
    expect(store.get('a')).to.deep.equal({ id: 'a', body: 'hi' });
  });

  it('reads a 404 list from the Helix 6 source API as no comments', async () => {
    makeServerMock();
    const store = createCommentsStore({ docId: 'DOC1', owner: 'h6o', repo: 'h6b' });
    await store.load();
    expect(store.loaded).to.equal(true);
    expect(store.loadError).to.equal(false);
    expect(store.size).to.equal(0);
  });

  it('waits out a 429 on Helix 6 for its retry-after and then loads', async () => {
    let tries = 0;
    mockFetch(({ url }) => {
      if (isList(url)) return listResponse(url, ['a']);
      tries += 1;
      if (tries === 1) return new Response(null, { status: 429, headers: { 'retry-after': '1' } });
      return Response.json({ id: 'a', body: 'A' });
    });
    const store = createCommentsStore({ docId: 'DOC1', owner: 'h6o', repo: 'h6c' });
    const start = Date.now();
    await store.load();
    expect(Date.now() - start).to.be.at.least(900);
    expect(tries).to.equal(2);
    expect(store.get('a').body).to.equal('A');
    expect(store.loadError).to.equal(false);
  });

  it('paces Helix 6 reads at five per second', async () => {
    const starts = [];
    mockFetch(({ url }) => {
      starts.push(Date.now());
      if (isList(url)) return listResponse(url, ['a', 'b']);
      return Response.json({ id: fileId(url), body: 'x' });
    });
    const store = createCommentsStore({ docId: 'DOC1', owner: 'h6o', repo: 'h6d' });
    await store.load();
    expect(store.size).to.equal(2);
    expect(starts.length).to.equal(3);
    expect(starts[1] - starts[0]).to.be.at.least(150);
    expect(starts[2] - starts[1]).to.be.at.least(150);
  });

  it('reads legacy comments without pacing', async () => {
    const starts = [];
    mockFetch(({ url }) => {
      starts.push(Date.now());
      if (isList(url)) return listResponse(url, ['a', 'b']);
      return Response.json({ id: fileId(url), body: 'x' });
    });
    const store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    await store.load();
    expect(store.size).to.equal(2);
    expect(starts[2] - starts[0]).to.be.below(300);
  });
});

describe('comments-store: store writes', () => {
  let store;
  let fetchCalls;

  beforeEach(() => {
    fetchCalls = [];
  });
  afterEach(() => restoreFetch());

  it('set POSTs to the correct URL — value is in store after await', async () => {
    makeServerMock({ onCall: ({ url, method }) => fetchCalls.push({ url, method }) });
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    let fired = 0;
    store.observe(() => { fired += 1; });

    await store.set('a', { id: 'a', body: 'hi' });

    expect(store.get('a')).to.deep.equal({ id: 'a', body: 'hi' });
    expect(fired).to.equal(1);
    const postCall = fetchCalls.find((c) => c.method === 'POST');
    expect(postCall.url).to.include('/source/o/r/.da/comments/doc-1/a.json');
  });

  it('set on failure throws and leaves cache unchanged', async () => {
    makeServerMock({ failNext: true });
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    let fired = 0;
    store.observe(() => { fired += 1; });

    let thrown;
    try {
      await store.set('a', { id: 'a', body: 'hi' });
    } catch (err) {
      thrown = err;
    }

    expect(thrown).to.be.an('error');
    expect(thrown.message).to.include('[comments]');
    expect(store.get('a')).to.be.undefined;
    expect(fired).to.equal(0);
  });

  it('delete DELETEs the correct URL — value removed after await', async () => {
    makeServerMock({ onCall: ({ url, method }) => fetchCalls.push({ url, method }) });
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    await store.set('a', { id: 'a', body: 'hi' });
    fetchCalls.length = 0;

    let fired = 0;
    store.observe(() => { fired += 1; });

    await store.delete('a');

    expect(store.get('a')).to.be.undefined;
    expect(fired).to.equal(1);
    const deleteCall = fetchCalls.find((c) => c.method === 'DELETE');
    expect(deleteCall.url).to.include('/source/o/r/.da/comments/doc-1/a.json');
  });

  it('delete on failure throws and leaves cache unchanged', async () => {
    makeServerMock();
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    await store.set('a', { id: 'a', body: 'hi' });

    makeServerMock({ failNext: true });
    let thrown;
    try {
      await store.delete('a');
    } catch (err) {
      thrown = err;
    }

    expect(thrown).to.be.an('error');
    expect(thrown.message).to.include('[comments]');
    expect(store.get('a')).to.deep.equal({ id: 'a', body: 'hi' });
  });

  it('deleteInOrder aborts at the first failure, leaving later ids intact', async () => {
    makeServerMock();
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    await store.set('r1', { id: 'r1', threadId: 'root' });
    await store.set('root', { id: 'root' });

    makeServerMock({ failNext: true });
    let thrown;
    try {
      await store.deleteInOrder(['r1', 'root']);
    } catch (err) {
      thrown = err;
    }

    expect(thrown).to.be.an('error');
    expect(store.get('r1')).to.exist;
    expect(store.get('root')).to.exist;
  });
});

describe('comments-store: store load and refresh', () => {
  let store;
  let fetchCalls;

  function track(handler) {
    mockFetch(({ url, opts }) => {
      fetchCalls.push({ url, method: opts?.method || 'GET' });
      return handler({ url, opts });
    });
  }

  beforeEach(() => { fetchCalls = []; });
  afterEach(() => restoreFetch());

  it('load lists then fetches each comment', async () => {
    track(({ url }) => {
      if (isList(url)) return listResponse(url, ['a', 'b']);
      if (fileId(url) === 'a') return Response.json({ id: 'a', body: 'A' });
      if (fileId(url) === 'b') return Response.json({ id: 'b', body: 'B' });
      return new Response(null, { status: 404 });
    });

    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    await store.load();

    expect(store.size).to.equal(2);
    expect(store.get('a').body).to.equal('A');
    expect(store.get('b').body).to.equal('B');

    const paths = fetchCalls.map((c) => new URL(c.url).pathname);
    expect(paths).to.include('/list/o/r/.da/comments/doc-1');
    expect(paths).to.include('/source/o/r/.da/comments/doc-1/a.json');
    expect(paths).to.include('/source/o/r/.da/comments/doc-1/b.json');
  });

  it('load fires observer once after the full load', async () => {
    track(({ url }) => {
      if (isList(url)) return listResponse(url, ['a', 'b']);
      const id = fileId(url);
      return Response.json({ id, body: id.toUpperCase() });
    });
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    let fired = 0;
    store.observe(() => { fired += 1; });
    await store.load();
    expect(fired).to.equal(1);
  });

  it('says comments could not be loaded when the list fails', async () => {
    track(() => new Response(null, { status: 500 }));
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    let fired = 0;
    store.observe(() => { fired += 1; });
    await store.load();
    expect(store.loaded).to.equal(true);
    expect(store.loadError).to.equal(true);
    expect(fired).to.equal(1);
  });

  it('says comments could not be loaded when a comment read fails, and keeps the others', async () => {
    track(({ url }) => {
      if (isList(url)) return listResponse(url, ['a', 'b']);
      if (fileId(url) === 'a') return new Response(null, { status: 500 });
      return Response.json({ id: 'b', body: 'B' });
    });
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    await store.load();
    expect(store.loadError).to.equal(true);
    expect(store.get('b').body).to.equal('B');
  });

  it('follows the legacy list pages until there is no continuation token', async () => {
    track(({ url, opts }) => {
      if (isList(url)) {
        if (new Headers(opts?.headers).get('da-continuation-token') === 'page-2') {
          return listResponse(url, ['c']);
        }
        const page = listResponse(url, ['a', 'b']);
        page.headers.set('da-continuation-token', 'page-2');
        return page;
      }
      const id = fileId(url);
      return Response.json({ id, body: id.toUpperCase() });
    });
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    await store.load();
    expect(fetchCalls.filter((c) => isList(c.url)).length).to.equal(2);
    expect(store.size).to.equal(3);
    expect(store.get('c').body).to.equal('C');
    expect(store.loadError).to.equal(false);
  });

  it('says comments could not be loaded when a later list page fails', async () => {
    track(({ url, opts }) => {
      if (isList(url)) {
        if (new Headers(opts?.headers).get('da-continuation-token') === 'page-2') {
          return new Response(null, { status: 500 });
        }
        const page = listResponse(url, ['a']);
        page.headers.set('da-continuation-token', 'page-2');
        return page;
      }
      return Response.json({ id: 'a', body: 'A' });
    });
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    await store.load();
    expect(store.loadError).to.equal(true);
  });

  it('keeps the loaded comments when a refresh fails, and clears the error on the next one', async () => {
    track(({ url }) => {
      if (isList(url)) return listResponse(url, ['a']);
      return Response.json({ id: 'a', body: 'A' });
    });
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    await store.load();

    let fired = 0;
    store.observe(() => { fired += 1; });
    track(() => new Response(null, { status: 503 }));
    await store.refresh();
    expect(store.get('a').body).to.equal('A');
    expect(store.loadError).to.equal(true);
    expect(fired).to.equal(1);

    track(({ url }) => {
      if (isList(url)) return listResponse(url, ['a']);
      return Response.json({ id: 'a', body: 'A' });
    });
    await store.refresh();
    expect(store.loadError).to.equal(false);
    expect(fired).to.equal(2);
  });

  it('refresh fetches new ids and drops removed ids', async () => {
    track(({ url }) => {
      if (isList(url)) return listResponse(url, ['a', 'b']);
      const id = fileId(url);
      return Response.json({ id, body: `${id}-v1` });
    });
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    await store.load();
    expect(store.size).to.equal(2);

    let fired = 0;
    store.observe(() => { fired += 1; });

    track(({ url }) => {
      if (isList(url)) return listResponse(url, ['b', 'c']);
      const id = fileId(url);
      return Response.json({ id, body: `${id}-v1` });
    });

    await store.refresh();
    expect(store.get('a')).to.be.undefined;
    expect(store.get('b')).to.exist;
    expect(store.get('c')).to.exist;
    expect(fired).to.equal(1);
  });

  it('refresh re-fetches existing ids and picks up remote edits', async () => {
    track(({ url }) => {
      if (isList(url)) return listResponse(url, ['a']);
      return Response.json({ id: 'a', body: 'A-v1' });
    });
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    await store.load();
    expect(store.get('a').body).to.equal('A-v1');

    let fired = 0;
    store.observe(() => { fired += 1; });

    track(({ url }) => {
      if (isList(url)) return listResponse(url, ['a']);
      return Response.json({ id: 'a', body: 'A-v2' });
    });
    await store.refresh();
    expect(store.get('a').body).to.equal('A-v2');
    expect(fired).to.equal(1);
  });

  it('refresh does not fire observers when nothing changed', async () => {
    track(({ url }) => {
      if (isList(url)) return listResponse(url, ['a']);
      return Response.json({ id: 'a', body: 'A-v1' });
    });
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    await store.load();

    let fired = 0;
    store.observe(() => { fired += 1; });
    await store.refresh();
    expect(fired).to.equal(0);
  });

  it('runs another full load when a refresh comes in while one runs', async () => {
    let lists = 0;
    let releaseList;
    const listGate = new Promise((resolve) => { releaseList = resolve; });
    let body = 'A-v1';
    track(async ({ url }) => {
      if (isList(url)) {
        lists += 1;
        if (lists === 1) await listGate;
        return listResponse(url, ['a']);
      }
      return Response.json({ id: 'a', body });
    });
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    const loading = store.load();
    const refreshing = store.refresh();
    body = 'A-v2';
    releaseList();
    await Promise.all([loading, refreshing]);
    expect(lists).to.equal(2);
    expect(store.get('a').body).to.equal('A-v2');
  });

  it('keeps a comment deleted while a load runs out of the store', async () => {
    let releaseList;
    const listGate = new Promise((resolve) => { releaseList = resolve; });
    track(async ({ url, opts }) => {
      if ((opts?.method || 'GET') === 'DELETE') return new Response(null, { status: 204 });
      if (isList(url)) {
        await listGate;
        return listResponse(url, ['a', 'b']);
      }
      const id = fileId(url);
      return Response.json({ id, body: id });
    });
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    const loading = store.load();
    await store.delete('b');
    releaseList();
    await loading;
    expect(store.get('a').body).to.equal('a');
    expect(store.get('b')).to.be.undefined;
  });

  it('keeps a comment saved while a load runs', async () => {
    let releaseList;
    const listGate = new Promise((resolve) => { releaseList = resolve; });
    track(async ({ url, opts }) => {
      if ((opts?.method || 'GET') === 'POST') return new Response(null, { status: 201 });
      if (isList(url)) {
        await listGate;
        return listResponse(url, ['a']);
      }
      return Response.json({ id: 'a', body: 'A' });
    });
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    const loading = store.load();
    await store.set('n', { id: 'n', body: 'new' });
    releaseList();
    await loading;
    expect(store.get('a').body).to.equal('A');
    expect(store.get('n').body).to.equal('new');
  });
});

describe('comments-store: refreshIds', () => {
  let store;
  let fetchCalls;

  function track(handler) {
    mockFetch(({ url, opts }) => {
      fetchCalls.push({ url, method: opts?.method || 'GET' });
      return handler({ url, opts });
    });
  }

  beforeEach(async () => {
    fetchCalls = [];
    track(({ url }) => {
      if (isList(url)) return listResponse(url, ['a', 'b', 'c']);
      const id = fileId(url);
      return Response.json({ id, body: `${id}-v1` });
    });
    store = createCommentsStore({ docId: 'doc-1', owner: 'o', repo: 'r' });
    await store.load();
    fetchCalls = [];
  });
  afterEach(() => restoreFetch());

  it('reads only the changed comments and drops the deleted ones', async () => {
    track(({ url }) => {
      const id = fileId(url);
      return Response.json({ id, body: `${id}-v2` });
    });
    let fired = 0;
    store.observe(() => { fired += 1; });

    await store.refreshIds({ changed: ['a', 'd'], deleted: ['c'] });

    expect(fetchCalls.map((c) => fileId(c.url)).sort()).to.deep.equal(['a', 'd']);
    expect(store.get('a').body).to.equal('a-v2');
    expect(store.get('b').body).to.equal('b-v1');
    expect(store.get('c')).to.be.undefined;
    expect(store.get('d').body).to.equal('d-v2');
    expect(fired).to.equal(1);
  });

  it('drops a changed comment that is gone', async () => {
    track(() => new Response(null, { status: 404 }));
    await store.refreshIds({ changed: ['a'] });
    expect(store.get('a')).to.be.undefined;
    expect(store.size).to.equal(2);
  });

  it('says comments could not be loaded when a changed comment cannot be read, and keeps it', async () => {
    track(() => new Response(null, { status: 500 }));
    let fired = 0;
    store.observe(() => { fired += 1; });

    await store.refreshIds({ changed: ['a'] });

    expect(store.get('a').body).to.equal('a-v1');
    expect(store.loadError).to.equal(true);
    expect(fired).to.equal(1);
  });

  it('keeps a comment saved while its remote change is read', async () => {
    let releaseRead;
    const readGate = new Promise((resolve) => { releaseRead = resolve; });
    track(async ({ opts }) => {
      if ((opts?.method || 'GET') === 'POST') return new Response(null, { status: 201 });
      await readGate;
      return Response.json({ id: 'a', body: 'remote' });
    });
    const reading = store.refreshIds({ changed: ['a'] });
    await store.set('a', { id: 'a', body: 'local' });
    releaseRead();
    await reading;
    expect(store.get('a').body).to.equal('local');
  });

  it('does nothing before the first load', async () => {
    const fresh = createCommentsStore({ docId: 'doc-2', owner: 'o', repo: 'r' });
    await fresh.refreshIds({ changed: ['a'], deleted: ['b'] });
    expect(fetchCalls.length).to.equal(0);
    expect(fresh.loaded).to.equal(false);
  });
});
