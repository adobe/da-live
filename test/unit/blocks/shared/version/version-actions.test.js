import { expect } from '@esm-bundle/chai';
import { setNx } from '../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

let fetchVersions;
let createVersion;
let fetchVersionHtml;
let getVersionId;

before(async () => {
  const mod = await import('../../../../../blocks/shared/version/version-actions.js');
  ({ fetchVersions, createVersion, fetchVersionHtml, getVersionId } = mod);
});

const PATH = '/testorg/testsite/doc.html';
const PING_URL = 'https://admin.hlx.page/ping/testorg/testsite';
const LIST_URL = 'https://admin.da.live/versionlist/testorg/testsite/doc.html';
const CREATE_URL = 'https://admin.da.live/versionsource/testorg/testsite/doc.html';
const GET_URL = 'https://admin.da.live/versionsource/testorg/testsite/v1';
const LOG_URL = 'https://admin.hlx.page/log/testorg/testsite/main?since=7d';

// Routes the fixture nx2 api.js's real fetch calls: the hlx6 upgrade-probe
// ping (always answered as "not upgraded", routing to the legacy endpoints
// below) plus whichever of list/create/get the test under-test needs.
function mockFetch({ list, create, get, log } = {}) {
  window.fetch = (url, opts) => {
    if (url === PING_URL) return Promise.resolve(new Response('', { status: 200 }));
    if (url.startsWith(LOG_URL) && log) return log(url);
    if (url === LIST_URL && list) return list(opts);
    if (url === CREATE_URL && opts?.method === 'POST' && create) return create(opts);
    if (url === GET_URL && get) return get(opts);
    return Promise.reject(new Error(`Unexpected fetch: ${url}`));
  };
}

describe('getVersionId', () => {
  it('strips the /versionsource/{org}/{site}/ prefix from a legacy url', () => {
    const id = getVersionId(PATH, { url: '/versionsource/testorg/testsite/abc123.html' });
    expect(id).to.equal('abc123.html');
  });

  it('falls back to versionId when there is no legacy url (hlx6)', () => {
    const id = getVersionId(PATH, { versionId: '01ABCDEF' });
    expect(id).to.equal('01ABCDEF');
  });
});

describe('fetchVersions', () => {
  let savedFetch;
  beforeEach(() => { savedFetch = window.fetch; });
  afterEach(() => { window.fetch = savedFetch; });

  it('returns null when the list request is not ok', async () => {
    mockFetch({ list: () => Promise.resolve(new Response('', { status: 404 })) });
    expect(await fetchVersions(PATH)).to.be.null;
  });

  it('returns null (not an uncaught rejection) when the underlying fetch throws', async () => {
    mockFetch({ list: () => Promise.reject(new Error('network down')) });
    expect(await fetchVersions(PATH)).to.be.null;
  });

  it('formats the list on success', async () => {
    const raw = [{
      url: '/versionsource/testorg/testsite/v1.html',
      users: [{ email: 'a@b.com' }],
      timestamp: 1715594886177,
      path: 'doc.html',
    }];
    mockFetch({ list: () => Promise.resolve(new Response(JSON.stringify(raw), { status: 200 })) });
    const result = await fetchVersions(PATH);
    expect(result).to.have.lengthOf(1);
    expect(result[0].isVersion).to.be.true;
  });

  it('merges unpublish events for the doc from the admin log, following nextToken', async () => {
    const raw = [{ url: '/versionsource/testorg/testsite/v1.html', users: [], timestamp: 1000 }];
    const logUrls = [];
    mockFetch({
      list: () => Promise.resolve(new Response(JSON.stringify(raw), { status: 200 })),
      log: (url) => {
        logUrls.push(url);
        const body = logUrls.length === 1
          ? { entries: [{ route: 'live', method: 'DELETE', path: '/doc', user: 'u@x.com', timestamp: 2000 }], nextToken: 't1' }
          : { entries: [{ route: 'live', method: 'DELETE', path: '/other', user: 'u@x.com', timestamp: 3000 }] };
        return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
      },
    });
    const result = await fetchVersions(PATH);
    expect(logUrls).to.deep.equal([LOG_URL, `${LOG_URL}&nextToken=t1`]);
    expect(result).to.have.lengthOf(2);
    expect(result[0].audits[0]).to.include({ action: 'Unpublished', timestamp: 2000 });
    expect(result[0].audits[0].users).to.deep.equal([{ email: 'u@x.com' }]);
  });

  it('does not hold the version list past the log time budget', async function budget() {
    this.timeout(5000);
    const raw = [{ url: '/versionsource/testorg/testsite/v1.html', users: [], timestamp: 1000 }];
    mockFetch({
      list: () => Promise.resolve(new Response(JSON.stringify(raw), { status: 200 })),
      log: () => new Promise(() => {}),
    });
    const start = Date.now();
    expect(await fetchVersions(PATH)).to.have.lengthOf(1);
    expect(Date.now() - start).to.be.below(3000);
  });

  it('still returns versions when the admin log is not accessible', async () => {
    const raw = [{ url: '/versionsource/testorg/testsite/v1.html', users: [], timestamp: 1000 }];
    mockFetch({
      list: () => Promise.resolve(new Response(JSON.stringify(raw), { status: 200 })),
      log: () => Promise.resolve(new Response('', { status: 403 })),
    });
    expect(await fetchVersions(PATH)).to.have.lengthOf(1);
  });
});

describe('createVersion', () => {
  let savedFetch;
  beforeEach(() => { savedFetch = window.fetch; });
  afterEach(() => { window.fetch = savedFetch; });

  it('returns true on 201', async () => {
    mockFetch({ create: () => Promise.resolve(new Response('', { status: 201 })) });
    expect(await createVersion(PATH, 'label')).to.be.true;
  });

  it('returns false on a non-201 status', async () => {
    mockFetch({ create: () => Promise.resolve(new Response('', { status: 500 })) });
    expect(await createVersion(PATH, 'label')).to.be.false;
  });

  it('returns false (not an uncaught rejection) when the underlying fetch throws', async () => {
    mockFetch({ create: () => Promise.reject(new Error('network down')) });
    expect(await createVersion(PATH, 'label')).to.be.false;
  });
});

describe('fetchVersionHtml', () => {
  let savedFetch;
  beforeEach(() => { savedFetch = window.fetch; });
  afterEach(() => { window.fetch = savedFetch; });

  it('returns null when the get request is not ok', async () => {
    mockFetch({ get: () => Promise.resolve(new Response('', { status: 404 })) });
    expect(await fetchVersionHtml(PATH, { versionId: 'v1' })).to.be.null;
  });

  it('returns null (not an uncaught rejection) when the underlying fetch throws', async () => {
    mockFetch({ get: () => Promise.reject(new Error('network down')) });
    expect(await fetchVersionHtml(PATH, { versionId: 'v1' })).to.be.null;
  });
});
