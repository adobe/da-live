import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setNx, getNx2 } from '../../../../scripts/utils.js';
import { DA_ORIGIN } from '../../../../blocks/shared/constants.js';
import {
  daFetch,
  etcFetch,
  aemAction,
  saveToDa,
  getSheetByIndex,
  getSheetByName,
  getFirstSheet,
  getEditorConfigs,
  delay,
  getSidekickConfig,
  sanitizeName,
  fetchDaConfigs,
  fetchConfigBusOptions,
  canEditOrgConfig,
  canReadOrgConfig,
  canReadSiteConfig,
  canEditSiteConfig,
  canReadAccessPolicy,
  canEditAccessPolicy,
  canAdministerAccessPolicy,
  getConfigPermissions,
  getAuthToken,
  isValidHref,
  livePreviewLogin,
  openProfileMenu,
} from '../../../../blocks/shared/utils.js';

// daFetch's 401-no-token path lazy-loads the banner module, which resolves
// `${getNx()}/utils/utils.js`. Configure nx for the test environment so that
// import works.
setNx('/test/fixtures/nx', { hostname: 'example.com' });

describe('getSheetByIndex', () => {
  it('Handles an absent hlx6 org config', () => {
    expect(getSheetByIndex(null)).to.equal(undefined);
    expect(getFirstSheet(null)).to.equal(undefined);
    expect(getSheetByName(null, 'library')).to.equal(undefined);
  });

  it('Returns data directly for non-multi-sheet', () => {
    const json = { ':type': 'sheet', data: [{ a: 1 }] };
    expect(getSheetByIndex(json)).to.deep.equal([{ a: 1 }]);
  });

  it('Returns first declared sheet data at index 0, independent of metadata order', () => {
    const json = {
      ':type': 'multi-sheet',
      ':names': ['sheet1', 'sheet2'],
      sheet2: { data: [{ b: 2 }] },
      sheet1: { data: [{ a: 1 }] },
    };
    expect(getSheetByIndex(json, 0)).to.deep.equal([{ a: 1 }]);
  });

  it('Returns second declared sheet data at index 1', () => {
    const json = {
      ':type': 'multi-sheet',
      ':names': ['sheet1', 'sheet2'],
      sheet1: { data: [{ a: 1 }] },
      sheet2: { data: [{ b: 2 }] },
    };
    expect(getSheetByIndex(json, 1)).to.deep.equal([{ b: 2 }]);
  });

  it('Returns undefined for out-of-bounds index', () => {
    const json = { ':type': 'multi-sheet', sheet1: { data: [{ a: 1 }] } };
    expect(getSheetByIndex(json, 5)).to.equal(undefined);
  });

  it('Defaults to the first declared sheet, not the type key', () => {
    const json = {
      ':type': 'multi-sheet',
      ':names': ['sheet1'],
      sheet1: { data: [{ x: 99 }] },
    };
    expect(getSheetByIndex(json)).to.deep.equal([{ x: 99 }]);
  });
});

describe('getSheetByName', () => {
  it('Returns data for the named sheet in a multi-sheet config', () => {
    const json = { ':type': 'multi-sheet', library: { data: [{ title: 'Blocks', path: '/blocks' }] }, settings: { data: [{ key: 'x' }] } };
    expect(getSheetByName(json, 'library')).to.deep.equal([{ title: 'Blocks', path: '/blocks' }]);
  });

  it('Returns undefined when the named sheet does not exist in a multi-sheet config', () => {
    const json = { ':type': 'multi-sheet', settings: { data: [{ key: 'x' }] } };
    expect(getSheetByName(json, 'library')).to.equal(undefined);
  });

  it('Returns data for a single-sheet config when :sheetname matches', () => {
    const json = { ':type': 'sheet', ':sheetname': 'library', data: [{ title: 'Blocks', path: '/blocks' }] };
    expect(getSheetByName(json, 'library')).to.deep.equal([{ title: 'Blocks', path: '/blocks' }]);
  });

  it('Returns undefined for a single-sheet config when :sheetname does not match', () => {
    const json = { ':type': 'sheet', ':sheetname': 'settings', data: [{ title: 'Blocks', path: '/blocks' }] };
    expect(getSheetByName(json, 'library')).to.equal(undefined);
  });

  it('Returns undefined for a single-sheet config with no :sheetname', () => {
    const json = { ':type': 'sheet', data: [{ title: 'Blocks', path: '/blocks' }] };
    expect(getSheetByName(json, 'library')).to.equal(undefined);
  });

  it('Returns undefined for a single-sheet config with matching :sheetname but no data', () => {
    const json = { ':type': 'sheet', ':sheetname': 'library' };
    expect(getSheetByName(json, 'library')).to.equal(undefined);
  });
});

describe('getFirstSheet', () => {
  it('Returns undefined for multi-sheet (index 0 is the type key)', () => {
    // getFirstSheet calls getSheetByIndex with index 0, which is ':type'
    const json = { ':type': 'multi-sheet', sheet1: { data: [{ a: 1 }] }, sheet2: { data: [{ b: 2 }] } };
    expect(getFirstSheet(json)).to.equal(undefined);
  });

  it('Returns data directly for non-multi-sheet', () => {
    const json = { ':type': 'sheet', data: [{ c: 3 }] };
    expect(getFirstSheet(json)).to.deep.equal([{ c: 3 }]);
  });
});

describe('getEditorConfigs', () => {
  it('keeps site settings before org settings and uses only the first declared sheet', () => {
    const orgConfig = {
      data: [
        { key: 'editor.path', value: '/org/site=/org-editor#' },
        { key: 'editor.hidePublish', value: '/org/site/org-hidden' },
      ],
    };
    const siteConfig = {
      ':type': 'multi-sheet',
      ':names': ['settings', 'other'],
      other: { data: [{ key: 'editor.path', value: '/org/site=/wrong-editor#' }] },
      settings: {
        data: [
          { key: 'editor.path', value: '/org/site=/site-editor#' },
          { key: 'editor.path', value: '/org/site/docs=/docs-editor#' },
          { key: 'editor.hidePublish', value: '/org/site/site-hidden' },
          { key: 'unrelated', value: 'ignored' },
        ],
      },
    };
    const configs = [orgConfig, null, siteConfig];
    expect(getEditorConfigs(configs)).to.deep.equal({
      editorConfs: [
        '/org/site=/site-editor#',
        '/org/site/docs=/docs-editor#',
        '/org/site=/org-editor#',
      ],
      hidePublishConfs: ['/org/site/site-hidden', '/org/site/org-hidden'],
      enforcePreflight: false,
    });
    expect(configs).to.deep.equal([orgConfig, null, siteConfig]);
  });

  it('returns no editor settings when configs or first sheets are missing', () => {
    expect(getEditorConfigs([null, {}, { ':type': 'multi-sheet', ':names': [] }]))
      .to.deep.equal({ editorConfs: [], hidePublishConfs: [], enforcePreflight: false });
  });

  it('enables enforcePreflight when any config sets it to true, case-insensitively', () => {
    const on = { data: [{ key: 'editor.enforcePreflight', value: 'TRUE' }] };
    const off = { data: [{ key: 'editor.enforcePreflight', value: 'false' }] };
    expect(getEditorConfigs([on, off]).enforcePreflight).to.equal(true);
    expect(getEditorConfigs([off]).enforcePreflight).to.equal(false);
  });
});

describe('delay', () => {
  it('Returns a promise that resolves', async () => {
    const result = delay(0);
    expect(result).to.be.instanceOf(Promise);
    await result;
  });
});

describe('sanitizeName', () => {
  it('Lowercases alphanumeric input unchanged', () => {
    expect(sanitizeName('AbC123')).to.equal('abc123');
  });

  it('Replaces a single invalid character with a hyphen', () => {
    expect(sanitizeName('foo bar')).to.equal('foo-bar');
  });

  it('Collapses consecutive invalid characters into a single hyphen', () => {
    expect(sanitizeName('foo!!bar')).to.equal('foo-bar');
    expect(sanitizeName('foo   bar')).to.equal('foo-bar');
    expect(sanitizeName('a!@#$%b')).to.equal('a-b');
  });

  it('Preserves an existing single hyphen between alphanumeric chars', () => {
    expect(sanitizeName('foo-bar')).to.equal('foo-bar');
  });

  it('Collapses hyphens adjacent to hyphens produced by substitution', () => {
    // Simulates: user already has "foo-" and then types an invalid char.
    expect(sanitizeName('foo-!')).to.equal('foo-');
    expect(sanitizeName('foo-!bar')).to.equal('foo-bar');
  });

  it('Preserves a single trailing hyphen by default (typing-time behavior)', () => {
    expect(sanitizeName('foo!')).to.equal('foo-');
    expect(sanitizeName('foo-')).to.equal('foo-');
  });

  it('Removes dots by default', () => {
    expect(sanitizeName('foo.bar')).to.equal('foo-bar');
  });

  it('Preserves dots when allowDot is true', () => {
    expect(sanitizeName('foo.bar', { allowDot: true })).to.equal('foo.bar');
    expect(sanitizeName('my.file.name', { allowDot: true })).to.equal('my.file.name');
  });

  it('Does not collapse dots into hyphens in allowDot mode', () => {
    expect(sanitizeName('foo..bar', { allowDot: true })).to.equal('foo..bar');
  });

  it('Still collapses invalid chars around dots in allowDot mode', () => {
    expect(sanitizeName('foo!.bar', { allowDot: true })).to.equal('foo-.bar');
    expect(sanitizeName('foo.!bar', { allowDot: true })).to.equal('foo.-bar');
  });

  it('Trims a trailing hyphen when trimTrailing is true', () => {
    expect(sanitizeName('foo!', { trimTrailing: true })).to.equal('foo');
    expect(sanitizeName('foo-', { trimTrailing: true })).to.equal('foo');
  });

  it('Trims multiple trailing non-alphanumeric chars when trimTrailing is true', () => {
    expect(sanitizeName('foo!!!', { trimTrailing: true })).to.equal('foo');
  });

  it('Trims trailing hyphens and dots in allowDot + trimTrailing mode', () => {
    expect(sanitizeName('foo.', { allowDot: true, trimTrailing: true })).to.equal('foo');
    expect(sanitizeName('foo-', { allowDot: true, trimTrailing: true })).to.equal('foo');
    expect(sanitizeName('foo.-', { allowDot: true, trimTrailing: true })).to.equal('foo');
  });

  it('Returns empty string when input is only invalid chars and trimTrailing is true', () => {
    expect(sanitizeName('!!!', { trimTrailing: true })).to.equal('');
    expect(sanitizeName('---', { trimTrailing: true })).to.equal('');
  });

  it('Returns empty string for empty input', () => {
    expect(sanitizeName('')).to.equal('');
    expect(sanitizeName('', { trimTrailing: true })).to.equal('');
  });

  it('Does not trim leading hyphens (only trailing)', () => {
    expect(sanitizeName('!foo', { trimTrailing: true })).to.equal('-foo');
  });

  it('Does not affect internal hyphens when trimming trailing', () => {
    expect(sanitizeName('foo-bar-', { trimTrailing: true })).to.equal('foo-bar');
    expect(sanitizeName('foo-bar-baz', { trimTrailing: true })).to.equal('foo-bar-baz');
  });
});

describe('getAuthToken', () => {
  let savedAdobeIMS;

  beforeEach(() => {
    savedAdobeIMS = window.adobeIMS;
    window.localStorage.removeItem('nx-ims');
  });

  afterEach(() => {
    // Always remove rather than restoring — preserving a leaked value would
    // propagate it to later tests/files whose getAuthToken can't survive it.
    window.localStorage.removeItem('nx-ims');
    if (savedAdobeIMS === undefined) {
      delete window.adobeIMS;
    } else {
      window.adobeIMS = savedAdobeIMS;
    }
  });

  it('Returns null when nx-ims is not set', async () => {
    window.localStorage.removeItem('nx-ims');
    window.adobeIMS = { getAccessToken: () => ({ token: 'should-not-see' }) };
    expect(await getAuthToken()).to.be.null;
  });

  it('Reads the live token from window.adobeIMS.getAccessToken when present', async () => {
    window.localStorage.setItem('nx-ims', 'true');
    let calls = 0;
    const tokens = ['T1', 'T2'];
    window.adobeIMS = {
      getAccessToken: () => {
        const t = tokens[calls];
        calls += 1;
        return { token: t };
      },
    };

    expect(await getAuthToken()).to.equal('T1');
    expect(await getAuthToken()).to.equal('T2');
  });

  it('Returns null when getAccessToken returns null (signed out)', async () => {
    window.localStorage.setItem('nx-ims', 'true');
    window.adobeIMS = { getAccessToken: () => null };
    expect(await getAuthToken()).to.be.null;
  });
});

describe('livePreviewLogin', () => {
  let savedAdobeIMS;
  let savedFetch;

  beforeEach(() => {
    savedAdobeIMS = window.adobeIMS;
    savedFetch = window.fetch;
    window.localStorage.removeItem('nx-ims');
  });

  afterEach(() => {
    window.fetch = savedFetch;
    window.localStorage.removeItem('nx-ims');
    if (savedAdobeIMS === undefined) delete window.adobeIMS; else window.adobeIMS = savedAdobeIMS;
  });

  it('is a no-op when there is no IMS token', async () => {
    delete window.adobeIMS;
    let called = false;
    window.fetch = async () => {
      called = true;
      return new Response('', { status: 200 });
    };

    expect(await livePreviewLogin('org', 'site', 'main')).to.equal(false);

    expect(called).to.be.false;
  });

  it('does not request a cookie without an nx-ims session', async () => {
    window.adobeIMS = { getAccessToken: () => ({ token: 'T1' }) };
    let called = false;
    window.fetch = async () => {
      called = true;
      return new Response('', { status: 200 });
    };

    await livePreviewLogin('org', 'site', 'main');

    expect(called).to.be.false;
  });

  it('requests /gimme_cookie from the default live preview origin', async () => {
    window.localStorage.setItem('nx-ims', 'true');
    window.adobeIMS = { getAccessToken: () => ({ token: 'T1' }) };
    const calls = [];
    window.fetch = async (url, opts) => {
      calls.push({ url, headers: opts?.headers });
      return new Response('', { status: 200 });
    };

    expect(await livePreviewLogin('org', 'site', 'feat')).to.equal(true);

    expect(calls).to.have.lengthOf(1);
    expect(calls[0].url).to.equal('https://feat--site--org.preview.da.live/gimme_cookie');
    expect(calls[0].headers.Authorization).to.equal('Bearer T1');
  });

  [401, 403, 503].forEach((status) => {
    it(`reports a failed cookie exchange for HTTP ${status}`, async () => {
      window.localStorage.setItem('nx-ims', 'true');
      window.adobeIMS = { getAccessToken: () => ({ token: 'T1' }) };
      window.fetch = async () => new Response('', { status });
      expect(await livePreviewLogin('org', 'site', 'feat')).to.equal(false);
    });
  });

  it('requests /gimme_cookie from a custom origin builder when provided', async () => {
    window.localStorage.setItem('nx-ims', 'true');
    window.adobeIMS = { getAccessToken: () => ({ token: 'T1' }) };
    const calls = [];
    window.fetch = async (url) => {
      calls.push(url);
      return new Response('', { status: 200 });
    };
    const getUrl = (org, site, branch) => `https://${branch}--${site}--${org}.stage-preview.da.live`;

    await livePreviewLogin('org', 'site', 'feat', getUrl);

    expect(calls).to.deep.equal(['https://feat--site--org.stage-preview.da.live/gimme_cookie']);
  });
});

describe('daFetch', () => {
  let savedFetch;

  beforeEach(() => {
    savedFetch = window.fetch;
    window.localStorage.removeItem('nx-ims');
  });

  afterEach(() => {
    window.fetch = savedFetch;
    window.localStorage.removeItem('nx-ims');
  });

  it('Defaults headers when none are provided', async () => {
    window.localStorage.removeItem('nx-ims');
    let capturedOpts;
    window.fetch = (url, opts) => {
      capturedOpts = opts;
      return Promise.resolve(new Response('ok', { status: 200 }));
    };

    await daFetch('https://example.com/test');
    expect(capturedOpts.headers).to.deep.equal({});
  });

  it('Fetches without auth when nx-ims is not set', async () => {
    window.localStorage.removeItem('nx-ims');
    let capturedOpts;
    window.fetch = (url, opts) => {
      capturedOpts = opts;
      return Promise.resolve(new Response('ok', { status: 200 }));
    };

    const resp = await daFetch('https://example.com/test');
    expect(resp.ok).to.be.true;
    expect(capturedOpts.headers.Authorization).to.be.undefined;
  });

  it('Sets x-da-child-actions as permissions when header present', async () => {
    window.localStorage.removeItem('nx-ims');
    window.fetch = () => Promise.resolve(new Response('ok', {
      status: 200,
      headers: { 'x-da-child-actions': 'actions=read,write,delete' },
    }));

    const resp = await daFetch('https://example.com/test');
    expect(resp.permissions).to.deep.equal(['read', 'write', 'delete']);
  });

  it('Falls back to x-da-actions when x-da-child-actions is not present', async () => {
    window.localStorage.removeItem('nx-ims');
    window.fetch = () => Promise.resolve(new Response('ok', {
      status: 200,
      headers: { 'x-da-actions': 'actions=read' },
    }));

    const resp = await daFetch('https://example.com/test');
    expect(resp.permissions).to.deep.equal(['read']);
  });

  it('Defaults permissions to read,write when no action headers', async () => {
    window.localStorage.removeItem('nx-ims');
    window.fetch = () => Promise.resolve(new Response('ok', { status: 200 }));

    const resp = await daFetch('https://example.com/test');
    expect(resp.permissions).to.deep.equal(['read', 'write']);
  });

  it('On 401 with no token, dispatches banner instead of redirecting to IMS', async () => {
    window.localStorage.removeItem('nx-ims');
    const savedIMS = window.adobeIMS;
    delete window.adobeIMS;

    window.fetch = () => Promise.resolve(new Response('nope', { status: 401 }));

    try {
      // DA_ORIGINS in utils.js includes http://localhost:8787 — use that so the
      // 401 path triggers without us needing to monkey-patch the origin list.
      const resp = await daFetch('http://localhost:8787/source/o/r/p.html');
      // Wait for the dynamic banner import to settle.
      await new Promise((r) => { setTimeout(r, 80); });

      expect(resp.ok).to.equal(false);
      expect(document.querySelector('da-dialog.da-auth-banner')).to.exist;
    } finally {
      document.querySelector('da-dialog.da-auth-banner')?.remove();
      if (savedIMS === undefined) delete window.adobeIMS; else window.adobeIMS = savedIMS;
    }
  });

  it('On 401 with a token, refreshToken-and-retry recovers without redirect', async () => {
    window.localStorage.setItem('nx-ims', 'true');
    const savedIMS = window.adobeIMS;
    let getCalls = 0;
    const tokens = ['stale', 'fresh'];
    window.adobeIMS = {
      getAccessToken: () => {
        const t = tokens[Math.min(getCalls, tokens.length - 1)];
        getCalls += 1;
        return { token: t };
      },
      refreshToken: async () => {},
    };

    let fetchCalls = 0;
    const capturedAuth = [];
    window.fetch = (url, opts) => {
      fetchCalls += 1;
      capturedAuth.push(opts?.headers?.Authorization);
      // First call returns 401; second returns 200.
      return Promise.resolve(new Response('ok', { status: fetchCalls === 1 ? 401 : 200 }));
    };

    try {
      const resp = await daFetch('http://localhost:8787/source/o/r/p.html');
      expect(resp.ok).to.equal(true);
      expect(fetchCalls).to.equal(2);
      expect(capturedAuth).to.deep.equal(['Bearer stale', 'Bearer fresh']);
    } finally {
      if (savedIMS === undefined) delete window.adobeIMS; else window.adobeIMS = savedIMS;
    }
  });

  it('Returns 403 response directly', async () => {
    window.localStorage.removeItem('nx-ims');
    window.fetch = () => Promise.resolve(new Response('forbidden', { status: 403 }));

    const resp = await daFetch('https://example.com/test');
    expect(resp.status).to.equal(403);
  });

  describe('on a Helix 6 site', () => {
    const AEM_API = 'https://api.aem.live';
    const tooMany = () => new Response('', { status: 429, headers: { 'retry-after': '60' } });
    let clock;
    let calls;
    const answer = (respond) => {
      window.fetch = (url) => {
        calls.push(url);
        return Promise.resolve(respond(calls.length));
      };
    };
    const settle = async (promise) => {
      let result;
      promise.then((value) => { result = value; });
      while (!result) {
        // eslint-disable-next-line no-await-in-loop
        await clock.tickAsync(10000);
      }
      return result;
    };

    beforeEach(() => {
      clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      calls = [];
    });

    afterEach(() => clock.restore());

    it('Waits out a 429 and sends again', async () => {
      answer((call) => (call === 1 ? tooMany() : new Response('ok')));
      const start = Date.now();
      const resp = await settle(daFetch(`${AEM_API}/dforg/sites/dfwait/source/a.html`));
      expect(resp.status).to.equal(200);
      expect(calls.length).to.equal(2);
      expect(Date.now() - start).to.be.at.least(60000);
    });

    it('Answers a 429 without sending when the wait would be longer than maxWaitMs', async () => {
      answer(() => tooMany());
      await settle(daFetch(`${AEM_API}/dforg/sites/dfmax/source/a.html`, { maxWaitMs: 0 }));
      calls = [];
      const resp = await daFetch(`${AEM_API}/dforg/sites/dfmax/source/b.html`, { maxWaitMs: 1000 });
      expect(resp.status).to.equal(429);
      expect(calls.length).to.equal(0);
    });

    it('Sends at once with pace: false', async () => {
      answer(() => tooMany());
      const resp = await daFetch(`${AEM_API}/dforg/sites/dfnopace/source/a.html`, { pace: false });
      expect(resp.status).to.equal(429);
      expect(calls.length).to.equal(1);
    });

    it('Reads the site config without waiting for a pause', async () => {
      answer(() => tooMany());
      await settle(daFetch(`${AEM_API}/dforg/sites/dfconfig/source/a.html`, { maxWaitMs: 0 }));
      answer(() => Response.json({ features: { rendering: { version: 2 } } }));
      calls = [];
      const reading = fetchConfigBusOptions({ org: 'dforg', site: 'dfconfig' });
      await clock.tickAsync(1000);
      expect(calls).to.deep.equal([`${AEM_API}/dforg/sites/dfconfig/config.json`]);
      expect(await reading).to.deep.equal({ legacySectionMetadata: false });
      localStorage.removeItem('da-rendering-v2:/dforg/dfconfig');
    });

    it('Does not pace org calls or other origins', async () => {
      answer(() => tooMany());
      const org = await daFetch(`${AEM_API}/dforg/source/a.html`);
      const da = await daFetch(`${DA_ORIGIN}/source/dforg/dfsite/a.html`);
      expect([org.status, da.status]).to.deep.equal([429, 429]);
      expect(calls.length).to.equal(2);
    });
  });
});

describe('etcFetch', () => {
  it('Constructs URL with encoded href and calls fetch', async () => {
    const savedFetch = window.fetch;
    let capturedUrl;
    window.fetch = (url) => {
      capturedUrl = url;
      return Promise.resolve(new Response('ok', { status: 200 }));
    };

    try {
      await etcFetch('https://example.com/path?q=1', 'snapshot');
      expect(capturedUrl).to.include('/snapshot?url=');
      expect(capturedUrl).to.include(encodeURIComponent('https://example.com/path?q=1'));
    } finally {
      window.fetch = savedFetch;
    }
  });

  it('Passes options through to fetch', async () => {
    const savedFetch = window.fetch;
    let capturedOpts;
    window.fetch = (url, opts) => {
      capturedOpts = opts;
      return Promise.resolve(new Response('ok', { status: 200 }));
    };

    try {
      await etcFetch('https://example.com', 'api', { method: 'POST' });
      expect(capturedOpts.method).to.equal('POST');
    } finally {
      window.fetch = savedFetch;
    }
  });
});

describe('saveToDa', () => {
  let savedFetch;
  let savedLocalStorage;

  beforeEach(() => {
    savedFetch = window.fetch;
    savedLocalStorage = window.localStorage.getItem('nx-ims');
    window.localStorage.removeItem('nx-ims');
  });

  afterEach(() => {
    window.fetch = savedFetch;
    if (savedLocalStorage) {
      window.localStorage.setItem('nx-ims', savedLocalStorage);
    } else {
      window.localStorage.removeItem('nx-ims');
    }
  });

  it('Returns undefined when DA response is not ok', async () => {
    window.fetch = () => Promise.resolve(new Response('error', { status: 500 }));

    const result = await saveToDa({ path: '/org/repo/page' });
    expect(result).to.equal(undefined);
  });

  it('Returns undefined when preview is false (default)', async () => {
    window.fetch = () => Promise.resolve(new Response('ok', { status: 200 }));

    const result = await saveToDa({ path: '/org/repo/page' });
    expect(result).to.equal(undefined);
  });

  it('Uses PUT method', async () => {
    let capturedOpts;
    window.fetch = (url, opts) => {
      capturedOpts = opts;
      return Promise.resolve(new Response('ok', { status: 200 }));
    };

    await saveToDa({ path: '/org/repo/page' });
    expect(capturedOpts.method).to.equal('PUT');
  });

  it('Appends blob and props to form data', async () => {
    let capturedBody;
    window.fetch = (url, opts) => {
      capturedBody = opts?.body;
      return Promise.resolve(new Response('ok', { status: 200 }));
    };

    const blob = new Blob(['test'], { type: 'text/html' });
    const props = { title: 'Test' };
    await saveToDa({ path: '/org/repo/page', blob, props });
    expect(capturedBody).to.be.instanceOf(FormData);
    expect(capturedBody.get('data')).to.be.instanceOf(Blob);
    expect(capturedBody.get('props')).to.equal(JSON.stringify(props));
  });

  // preview:true now goes through aemAction (getNx2Api's isHlx6-aware aem.preview),
  // not the legacy aemAdmin() helper.
  it('Runs the AEM preview via aemAction when preview is true', async () => {
    const org = 'savetodaorg';
    const site = 'savetodasite';
    const calls = [];
    window.fetch = async (url, opts) => {
      const href = String(url);
      calls.push({ url: href, opts });
      if (href.includes(`${DA_ORIGIN}/source/`)) return new Response('ok', { status: 200 });
      if (href.includes('/ping/')) return new Response('', { status: 200 });
      if (href.includes(`/preview/${org}/${site}/`)) {
        return new Response(JSON.stringify({ preview: { status: 200 } }), { status: 200 });
      }
      return new Response('', { status: 404 });
    };

    const result = await saveToDa({ path: `/${org}/${site}/page`, preview: true });

    expect(result).to.deep.equal({ preview: { status: 200 } });
    const previewCall = calls.find((c) => c.url.includes(`/preview/${org}/${site}/`));
    expect(previewCall, 'AEM preview was not called').to.exist;
    expect(previewCall.opts.method).to.equal('POST');
  });

  it('Returns an error object when the AEM preview fails', async () => {
    const org = 'savetodaerr';
    const site = 'savetodaerr';
    window.fetch = async (url) => {
      const href = String(url);
      if (href.includes(`${DA_ORIGIN}/source/`)) return new Response('ok', { status: 200 });
      if (href.includes('/ping/')) return new Response('', { status: 200 });
      return new Response('', { status: 500 });
    };

    const result = await saveToDa({ path: `/${org}/${site}/page`, preview: true });
    expect(result.error).to.be.an('object');
    expect(result.error.action).to.equal('preview');
  });
});

describe('getSidekickConfig', () => {
  afterEach(() => {
    window.localStorage.removeItem('hlx6-upgrade');
  });

  it('Returns preview and prod when both hosts are available (legacy DA)', async () => {
    const org = 'org1';
    const site = 'site1';
    const configUrl = `https://admin.hlx.page/sidekick/${org}/${site}/main/config.json`;

    const mockFetch = (url) => {
      if (String(url).includes('/ping/')) return Promise.resolve(new Response('', { status: 200 }));
      if (url === configUrl) {
        return Promise.resolve(new Response(JSON.stringify({
          previewHost: 'preview.example.com',
          host: 'www.example.com',
        }), { status: 200 }));
      }
      return Promise.resolve(new Response('', { status: 404 }));
    };

    const savedFetch = window.fetch;
    try {
      window.fetch = mockFetch;
      const result = await getSidekickConfig({ org, site });
      expect(result).to.deep.equal({
        previewHost: 'preview.example.com',
        host: 'www.example.com',
      });
    } finally {
      window.fetch = savedFetch;
    }
  });

  it('Returns object when only previewHost is available (legacy DA)', async () => {
    const org = 'org2';
    const site = 'site2';
    const configUrl = `https://admin.hlx.page/sidekick/${org}/${site}/main/config.json`;

    const mockFetch = (url) => {
      if (String(url).includes('/ping/')) return Promise.resolve(new Response('', { status: 200 }));
      if (url === configUrl) {
        return Promise.resolve(new Response(JSON.stringify({ previewHost: 'preview.example.com' }), { status: 200 }));
      }
      return Promise.resolve(new Response('', { status: 404 }));
    };

    const savedFetch = window.fetch;
    try {
      window.fetch = mockFetch;
      const result = await getSidekickConfig({ org, site });
      expect(result).to.deep.equal({ previewHost: 'preview.example.com' });
    } finally {
      window.fetch = savedFetch;
    }
  });

  it('Returns object when only host is available (legacy DA)', async () => {
    const org = 'org3';
    const site = 'site3';
    const configUrl = `https://admin.hlx.page/sidekick/${org}/${site}/main/config.json`;

    const mockFetch = (url) => {
      if (String(url).includes('/ping/')) return Promise.resolve(new Response('', { status: 200 }));
      if (url === configUrl) {
        return Promise.resolve(new Response(JSON.stringify({ host: 'www.example.com' }), { status: 200 }));
      }
      return Promise.resolve(new Response('', { status: 404 }));
    };

    const savedFetch = window.fetch;
    try {
      window.fetch = mockFetch;
      const result = await getSidekickConfig({ org, site });
      expect(result).to.deep.equal({ host: 'www.example.com' });
    } finally {
      window.fetch = savedFetch;
    }
  });

  it('Returns empty object when neither previewHost nor host is available (legacy DA)', async () => {
    const org = 'org4';
    const site = 'site4';
    const configUrl = `https://admin.hlx.page/sidekick/${org}/${site}/main/config.json`;

    const mockFetch = (url) => {
      if (String(url).includes('/ping/')) return Promise.resolve(new Response('', { status: 200 }));
      if (url === configUrl) {
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
      }
      return Promise.resolve(new Response('', { status: 404 }));
    };

    const savedFetch = window.fetch;
    try {
      window.fetch = mockFetch;
      const result = await getSidekickConfig({ org, site });
      expect(result).to.deep.equal({});
    } finally {
      window.fetch = savedFetch;
    }
  });

  it('Returns undefined when fetch fails (legacy DA)', async () => {
    const org = 'org5';
    const site = 'site5';

    const mockFetch = (url) => {
      if (String(url).includes('/ping/')) return Promise.resolve(new Response('', { status: 200 }));
      return Promise.resolve(new Response('', { status: 404 }));
    };

    const savedFetch = window.fetch;
    try {
      window.fetch = mockFetch;
      const result = await getSidekickConfig({ org, site });
      expect(result).to.equal(undefined);
    } finally {
      window.fetch = savedFetch;
    }
  });

  it('Uses api.aem.live for an HLX6 site', async () => {
    const org = 'sidekickhlx6org';
    const site = 'sidekickhlx6site';
    const configUrl = `https://api.aem.live/${org}/sites/${site}/sidekick`;

    const mockFetch = (url) => {
      if (String(url).includes('/ping/')) {
        return Promise.resolve(new Response('', { status: 200, headers: { 'x-api-upgrade-available': 'true' } }));
      }
      if (url === configUrl) {
        return Promise.resolve(new Response(JSON.stringify({ previewHost: 'preview.example.com' }), { status: 200 }));
      }
      return Promise.resolve(new Response('', { status: 404 }));
    };

    const savedFetch = window.fetch;
    try {
      window.fetch = mockFetch;
      const result = await getSidekickConfig({ org, site });
      expect(result).to.deep.equal({ previewHost: 'preview.example.com' });
    } finally {
      window.fetch = savedFetch;
    }
  });
});

describe('fetchConfigBusOptions', () => {
  let savedFetch;
  let sandbox;
  let index = 0;

  beforeEach(() => {
    savedFetch = window.fetch;
    sandbox = sinon.createSandbox();
    index += 1;
  });

  afterEach(() => {
    sandbox.restore();
    window.fetch = savedFetch;
    Object.keys(localStorage)
      .filter((key) => key.startsWith(`da-rendering-v2:/preview-options-${index}/`))
      .forEach((key) => localStorage.removeItem(key));
  });

  const cases = [
    { title: 'preserves metadata for rendering version 1', version: 1, expected: true },
    { title: 'extracts metadata for rendering version 2', version: 2, expected: false },
    { title: 'extracts metadata for later rendering versions', version: 3, expected: false },
    { title: 'compares string versions like the pipeline', version: '2', expected: false },
    { title: 'does not treat null as an absent version', version: null, expected: true },
  ];

  cases.forEach(({ title, version, expected }) => {
    it(title, async () => {
      const org = `preview-options-${index}`;
      const site = 'site';
      const requested = [];
      window.fetch = async (url) => {
        requested.push(url);
        return new Response(JSON.stringify({
          features: { rendering: { version } },
          created: expected ? '2026-05-01' : '2026-04-30',
        }), { status: 200 });
      };
      expect(await fetchConfigBusOptions({ org, site }))
        .to.deep.equal({ legacySectionMetadata: expected });
      expect(requested).to.deep.equal([`https://api.aem.live/${org}/sites/${site}/config.json`]);
    });
  });

  [
    { created: '2026-04-30T23:59:59.999Z', expected: true },
    { created: '2026-05-01T00:00:00.000Z', expected: false },
    { created: '2026-11-10T00:00:00.000Z', expected: false },
    { created: undefined, expected: true },
    { created: 'invalid', expected: true },
  ].forEach(({ created, expected }) => {
    it(`uses the pipeline creation-date fallback for ${created}`, async () => {
      const org = `preview-options-${index}`;
      const configUrl = `https://api.aem.live/${org}/sites/site/config.json`;
      const requested = [];
      window.fetch = async (url) => {
        requested.push(url);
        return new Response(JSON.stringify({ created }));
      };
      expect(await fetchConfigBusOptions({ org, site: 'site' }))
        .to.deep.equal({ legacySectionMetadata: expected });
      expect(requested).to.deep.equal([configUrl]);
    });
  });

  it('uses the creation date when rendering exists without a version', async () => {
    window.fetch = async () => new Response(JSON.stringify({
      features: { rendering: {} },
      created: '2026-04-30',
    }));
    expect(await fetchConfigBusOptions({ org: `preview-options-${index}`, site: 'site' }))
      .to.deep.equal({ legacySectionMetadata: true });
  });

  it('shares in-flight and resolved requests for a site, but not across sites', async () => {
    const org = `preview-options-${index}`;
    const requested = [];
    window.fetch = async (url) => {
      requested.push(url);
      return new Response(JSON.stringify({ features: { rendering: { version: url.includes('/sites/legacy/') ? 1 : 2 } } }));
    };
    const first = fetchConfigBusOptions({ org, site: 'legacy' });
    const second = fetchConfigBusOptions({ org, site: 'legacy' });
    expect(first).to.equal(second);
    expect(await first).to.deep.equal({ legacySectionMetadata: true });
    expect(await fetchConfigBusOptions({ org, site: 'legacy' }))
      .to.deep.equal({ legacySectionMetadata: true });
    expect(await fetchConfigBusOptions({ org, site: 'modern' }))
      .to.deep.equal({ legacySectionMetadata: false });
    expect(requested).to.have.lengthOf(2);
    expect(JSON.parse(localStorage.getItem(`da-rendering-v2:/${org}/legacy`)).enabled)
      .to.equal(false);
    expect(JSON.parse(localStorage.getItem(`da-rendering-v2:/${org}/modern`)).enabled)
      .to.equal(true);
  });

  [true, false].forEach((enabled) => {
    it(`uses a persisted ${enabled} decision without an API request`, async () => {
      const org = `preview-options-${index}`;
      localStorage.setItem(`da-rendering-v2:/${org}/site`, JSON.stringify({
        enabled,
        expiresAt: Date.now() + 15 * 60 * 1000,
      }));
      const fetch = sandbox.stub(window, 'fetch').rejects(new Error('unexpected fetch'));
      expect(await fetchConfigBusOptions({ org, site: 'site' }))
        .to.deep.equal({ legacySectionMetadata: !enabled });
      expect(fetch.called).to.equal(false);
    });

    it(`refreshes a ${enabled} decision exactly when its 15-minute TTL expires`, async () => {
      const org = `preview-options-${index}`;
      const key = `da-rendering-v2:/${org}/site`;
      const clock = sandbox.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
      const expiresAt = Date.now() + 15 * 60 * 1000;
      let version = enabled ? 2 : 1;
      const fetch = sandbox.stub(window, 'fetch').callsFake(async () => new Response(
        JSON.stringify({ features: { rendering: { version } } }),
      ));
      expect(await fetchConfigBusOptions({ org, site: 'site' }))
        .to.deep.equal({ legacySectionMetadata: !enabled });
      expect(JSON.parse(localStorage.getItem(key))).to.deep.equal({ enabled, expiresAt });
      version = enabled ? 1 : 2;
      clock.tick(15 * 60 * 1000 - 1);
      expect(await fetchConfigBusOptions({ org, site: 'site' }))
        .to.deep.equal({ legacySectionMetadata: !enabled });
      expect(fetch.callCount).to.equal(1);
      clock.tick(1);
      expect(await fetchConfigBusOptions({ org, site: 'site' }))
        .to.deep.equal({ legacySectionMetadata: enabled });
      expect(fetch.callCount).to.equal(2);
      expect(JSON.parse(localStorage.getItem(key))).to.deep.equal({
        enabled: !enabled,
        expiresAt: expiresAt + 15 * 60 * 1000,
      });
    });
  });

  ['invalid', 'null', '{"enabled":"false","expiresAt":9999999999999}', '{"enabled":true}']
    .forEach((cached) => {
      it(`refreshes an invalid cache entry: ${cached}`, async () => {
        const org = `preview-options-${index}`;
        const key = `da-rendering-v2:/${org}/site`;
        localStorage.setItem(key, cached);
        const fetch = sandbox.stub(window, 'fetch').resolves(new Response(
          JSON.stringify({ features: { rendering: { version: 1 } } }),
        ));
        expect(await fetchConfigBusOptions({ org, site: 'site' }))
          .to.deep.equal({ legacySectionMetadata: true });
        expect(fetch.callCount).to.equal(1);
        expect(JSON.parse(localStorage.getItem(key)).enabled).to.equal(false);
      });
    });

  it('still returns the API decision when cache reads and writes fail', async () => {
    const org = `preview-options-${index}`;
    const key = `da-rendering-v2:/${org}/site`;
    const originalGet = Storage.prototype.getItem;
    sandbox.stub(Storage.prototype, 'getItem').callsFake(function getItem(name) {
      if (name === key) throw new Error('storage unavailable');
      return originalGet.call(this, name);
    });
    sandbox.stub(Storage.prototype, 'setItem').throws(new Error('storage full'));
    const fetch = sandbox.stub(window, 'fetch').callsFake(async () => new Response(
      JSON.stringify({ features: { rendering: { version: 1 } } }),
    ));
    expect(await fetchConfigBusOptions({ org, site: 'site' }))
      .to.deep.equal({ legacySectionMetadata: true });
    expect(await fetchConfigBusOptions({ org, site: 'site' }))
      .to.deep.equal({ legacySectionMetadata: true });
    expect(fetch.callCount).to.equal(2);
  });

  ['unauthorized', 'offline', 'invalid JSON', 'missing site'].forEach((failure) => {
    it(`keeps extraction on ${failure} and allows a retry`, async () => {
      const params = { org: `preview-options-${index}`, site: 'site' };
      window.fetch = async () => {
        if (failure === 'offline') throw new Error('offline');
        if (failure === 'invalid JSON') return new Response('invalid');
        if (failure === 'missing site') return new Response('', { status: 404 });
        return new Response('', { status: 401 });
      };
      expect(await fetchConfigBusOptions(params)).to.deep.equal({ legacySectionMetadata: false });
      expect(localStorage.getItem(`da-rendering-v2:/${params.org}/${params.site}`)).to.equal(null);
      window.fetch = async () => new Response(
        JSON.stringify({ features: { rendering: { version: 1 } } }),
      );
      expect(await fetchConfigBusOptions(params)).to.deep.equal({ legacySectionMetadata: true });
    });
  });

  it('does not request config without an org and site', async () => {
    window.fetch = () => { throw new Error('unexpected fetch'); };
    expect(await fetchConfigBusOptions({ org: 'org' }))
      .to.deep.equal({ legacySectionMetadata: false });
    expect(await fetchConfigBusOptions({ site: 'site' }))
      .to.deep.equal({ legacySectionMetadata: false });
  });

  it('authenticates config requests with the existing AEM fetch helper', async () => {
    const savedIms = window.adobeIMS;
    const savedLocalStorage = localStorage.getItem('nx-ims');
    localStorage.setItem('nx-ims', 'true');
    window.adobeIMS = { getAccessToken: () => ({ token: 'test-token' }) };
    let options;
    window.fetch = async (url, opts) => {
      options = opts;
      return new Response(JSON.stringify({ features: { rendering: { version: 2 } } }));
    };
    try {
      await fetchConfigBusOptions({ org: `preview-options-${index}`, site: 'site' });
      expect(options.credentials).to.equal('include');
      expect(options.headers.Authorization).to.equal('Bearer test-token');
      expect(options.headers['x-content-source-authorization']).to.equal('Bearer test-token');
    } finally {
      window.adobeIMS = savedIms;
      if (savedLocalStorage === null) localStorage.removeItem('nx-ims');
      else localStorage.setItem('nx-ims', savedLocalStorage);
    }
  });
});

describe('fetchDaConfigs', () => {
  let savedFetch;
  let savedLocalStorage;

  beforeEach(() => {
    savedFetch = window.fetch;
    savedLocalStorage = window.localStorage.getItem('nx-ims');
    window.localStorage.removeItem('nx-ims');
  });

  afterEach(() => {
    window.fetch = savedFetch;
    if (savedLocalStorage) {
      window.localStorage.setItem('nx-ims', savedLocalStorage);
    } else {
      window.localStorage.removeItem('nx-ims');
    }
  });

  it('Returns early without calling fetch when org is empty', async () => {
    let fetchCalled = false;
    window.fetch = () => {
      fetchCalled = true;
      return Promise.resolve(new Response('ok', { status: 200 }));
    };

    const results = fetchDaConfigs({ org: '', site: 'something' });
    expect(results).to.be.an('array').with.lengthOf(1);
    const resolved = await results[0];
    expect(resolved).to.equal(null);
    expect(fetchCalled).to.be.false;
  });

  it('Returns early without calling fetch when org is undefined', async () => {
    let fetchCalled = false;
    window.fetch = () => {
      fetchCalled = true;
      return Promise.resolve(new Response('ok', { status: 200 }));
    };

    const results = fetchDaConfigs({ org: undefined, site: 'something' });
    expect(results).to.be.an('array').with.lengthOf(1);
    const resolved = await results[0];
    expect(resolved).to.equal(null);
    expect(fetchCalled).to.be.false;
  });

  // fetchDaConfigs routes through getNx2Api's config.get, which pings isHlx6
  // (HLX_ADMIN/ping/{org}/{site}) before resolving the config url.
  it('goes through the isHlx6-aware config route, not a hardcoded da-admin fetch', async () => {
    const calls = [];
    window.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).includes('/ping/')) return new Response('', { status: 200 });
      return new Response(JSON.stringify({ data: [{ key: 'k', value: 'v' }] }), { status: 200 });
    };

    const [orgConfig, siteConfig] = await Promise.all(
      fetchDaConfigs({ org: 'cfgorg', site: 'cfgsite' }),
    );

    expect(calls.some((u) => u.includes('/ping/cfgorg/cfgsite'))).to.equal(true, 'isHlx6 was not consulted');
    expect(orgConfig).to.deep.equal({ data: [{ key: 'k', value: 'v' }] });
    expect(siteConfig).to.deep.equal({ data: [{ key: 'k', value: 'v' }] });
  });

  it('reports the store status without throwing when the config fetch fails', async () => {
    window.fetch = async (url) => {
      if (String(url).includes('/ping/')) return new Response('', { status: 200 });
      return new Response('', { status: 500 });
    };

    const [orgConfig] = await Promise.all(fetchDaConfigs({ org: 'cfgfail' }));
    expect(orgConfig).to.deep.equal({ error: 'Error loading /cfgfail', status: 500 });
  });

  it('uses only the hlx6 site config and shares concurrent and repeated requests', async () => {
    const org = 'cfg-hlx6-only';
    const site = 'site';
    const calls = [];
    window.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).includes('/ping/')) {
        return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
      }
      if (String(url).startsWith(DA_ORIGIN)) return new Response('', { status: 404 });
      return new Response(JSON.stringify({ config: [{ key: 'editor.path', value: '/canvas#' }] }));
    };

    const [first, second] = await Promise.all([
      Promise.all(fetchDaConfigs({ org, site })),
      Promise.all(fetchDaConfigs({ org, site })),
    ]);
    const repeated = await Promise.all(fetchDaConfigs({ org, site }));
    expect(first).to.have.lengthOf(2);
    expect(first[0]).to.equal(null);
    expect(getFirstSheet(first[1])).to.deep.equal([{ key: 'editor.path', value: '/canvas#' }]);
    expect(second).to.deep.equal(first);
    expect(repeated).to.deep.equal(first);
    expect(calls.filter((url) => url.includes('/config/editor/da.json'))).to.deep.equal([
      `https://api.aem.live/${org}/sites/${site}/config/editor/da.json`,
    ]);
    expect(calls.filter((url) => url === `${DA_ORIGIN}/config/${org}/${site}/`)).to.have.lengthOf(0);
  });

  it('shares one site config request with the nx2 config consumers (e.g. EW flags)', async () => {
    const org = 'cfg-shared-nx2';
    const site = 'site';
    const calls = [];
    window.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).includes('/ping/')) {
        return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
      }
      return new Response(JSON.stringify({ config: [{ key: 'editor.path', value: '/canvas#' }] }), { headers: { 'x-da-actions': `/${org}/${site}=read,write` } });
    };
    const nx2DaConfig = await import(`${getNx2()}/utils/daConfig.js`);

    const [[, nx2Site], [liveOrg, liveSite]] = await Promise.all([
      Promise.all(nx2DaConfig.fetchDaConfigs({ org, site })),
      Promise.all(fetchDaConfigs({ org, site })),
    ]);

    expect(liveOrg).to.equal(null);
    expect(liveSite).to.equal(nx2Site);
    expect(getConfigPermissions(liveSite)).to.deep.equal(['read', 'write']);
    expect(calls.filter((url) => url.includes('/config/editor/da.json'))).to.have.lengthOf(1);
  });

  it('does not inherit cached org config on hlx6 or affect a legacy site in the same org', async () => {
    const org = 'cfg-mixed-backends';
    const orgJson = { data: [{ key: 'legacy', value: 'org' }] };
    const calls = [];
    window.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).includes('/ping/')) {
        return new Response('', { headers: String(url).endsWith('/upgraded') ? { 'x-api-upgrade-available': 'true' } : {} });
      }
      if (String(url).startsWith('https://api.aem.live')) {
        return new Response(JSON.stringify({ config: [] }));
      }
      return new Response(JSON.stringify(orgJson));
    };

    const [cachedOrg] = await Promise.all(fetchDaConfigs({ org }));
    const [hlx6Org] = await Promise.all(fetchDaConfigs({ org, site: 'upgraded' }));
    const [legacyOrg] = await Promise.all(fetchDaConfigs({ org, site: 'legacy' }));
    expect(hlx6Org).to.equal(null);
    expect(legacyOrg).to.equal(cachedOrg);
    expect(calls.filter((url) => url === `${DA_ORIGIN}/config/${org}/`)).to.have.lengthOf(1);
  });

  it('exposes the x-da-actions permissions without changing the config', async () => {
    window.fetch = async (url) => {
      if (String(url).includes('/ping/')) return new Response('', { status: 200 });
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'X-da-actions': '/cfgperm=read,write' },
      });
    };

    const [orgConfig] = await Promise.all(fetchDaConfigs({ org: 'cfgperm' }));
    expect(getConfigPermissions(orgConfig)).to.deep.equal(['read', 'write']);
    expect(orgConfig).to.deep.equal({ data: [] });
  });

  it('keeps the x-da-actions permissions on a failed config fetch', async () => {
    window.fetch = async (url) => {
      if (String(url).includes('/ping/')) return new Response('', { status: 200 });
      return new Response('', { status: 403, headers: { 'X-da-actions': '/cfgdenied=read' } });
    };

    const [orgConfig] = await Promise.all(fetchDaConfigs({ org: 'cfgdenied' }));
    expect(getConfigPermissions(orgConfig)).to.deep.equal(['read']);
    expect(orgConfig).to.deep.equal({ error: 'Error loading /cfgdenied', status: 403 });
  });

  it('does not throw when the same config object is returned twice', async () => {
    const shared = { data: [] };
    window.fetch = async (url) => {
      if (String(url).includes('/ping/')) return new Response('', { status: 200 });
      const resp = new Response('', { status: 200, headers: { 'X-da-actions': '/x=read' } });
      resp.json = async () => shared;
      return resp;
    };

    const [first] = await Promise.all(fetchDaConfigs({ org: 'cfgshared1' }));
    const [second] = await Promise.all(fetchDaConfigs({ org: 'cfgshared2' }));
    expect(first).to.equal(shared);
    expect(getConfigPermissions(second)).to.deep.equal(['read']);
  });

  it('leaves the org config permissions sheet untouched', async () => {
    const sheet = { data: [{ path: 'CONFIG', groups: 'a@b.c', actions: 'write' }] };
    window.fetch = async (url) => {
      if (String(url).includes('/ping/')) return new Response('', { status: 200 });
      return new Response(JSON.stringify({ ':names': ['permissions'], ':type': 'multi-sheet', permissions: sheet }), {
        status: 200,
        headers: { 'X-da-actions': '/x=read,write' },
      });
    };

    const [orgConfig] = await Promise.all(fetchDaConfigs({ org: 'cfgsheet' }));
    expect(orgConfig.permissions).to.deep.equal(sheet);
    expect(JSON.parse(JSON.stringify(orgConfig)).permissions).to.deep.equal(sheet);
    expect(getConfigPermissions(orgConfig)).to.deep.equal(['read', 'write']);
  });
});

describe('configuration access checks', () => {
  let savedFetch;
  let calls;
  beforeEach(() => {
    savedFetch = window.fetch;
    window.localStorage.removeItem('nx-ims');
    calls = [];
  });
  afterEach(() => { window.fetch = savedFetch; });

  const checks = (org, site) => Promise.all([
    canReadOrgConfig(org),
    canEditOrgConfig(org),
    canReadSiteConfig(org, site),
    canEditSiteConfig(org, site),
    canReadAccessPolicy(org, site),
    canEditAccessPolicy(org, site),
    canAdministerAccessPolicy(org, site),
  ]);
  const mockDa = (orgResponse, siteResponse = orgResponse) => {
    window.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).includes('/ping/')) return new Response('');
      const { status, actions } = String(url).endsWith('/site/') ? siteResponse : orgResponse;
      return new Response(status === 200 ? '{}' : '', {
        status,
        headers: actions ? { 'x-da-actions': `/x=${actions}` } : {},
      });
    };
  };

  it('distinguishes DA config readers from writers', async () => {
    mockDa({ status: 200, actions: 'read' });
    expect(await checks('cap-org-read', 'site')).to.deep.equal([true, false, true, false, true, false, false]);
    mockDa({ status: 200, actions: 'read,write' });
    expect(await checks('cap-org-write', 'site')).to.deep.equal([true, true, true, true, true, true, true]);
  });

  it('keeps DA site editing independent of org config and org-owned policy editing', async () => {
    mockDa({ status: 200, actions: 'read' }, { status: 200, actions: 'read,write' });
    expect(await checks('cap-site-write', 'site')).to.deep.equal([true, false, true, true, true, false, false]);
    expect(calls.filter((url) => !url.includes('/ping/'))).to.have.lengthOf(2);

    mockDa({ status: 403 }, { status: 200, actions: 'read' });
    expect(await checks('cap-site-only', 'site')).to.deep.equal([false, false, true, false, false, false, false]);

    mockDa({ status: 200, actions: 'read' }, { status: 403 });
    expect(await checks('cap-site-denied', 'site')).to.deep.equal([true, false, false, false, true, false, false]);
  });

  it('uses server action headers when a DA config does not exist yet', async () => {
    mockDa({ status: 404, actions: 'read' });
    expect(await checks('cap-missing-read', 'site')).to.deep.equal([true, false, true, false, true, false, false]);
    mockDa({ status: 404, actions: 'write' });
    expect(await checks('cap-missing-write', 'site')).to.deep.equal([true, true, true, true, true, true, true]);
    mockDa({ status: 404 });
    expect(await checks('cap-missing-no-actions', 'site')).to.deep.equal(Array(7).fill(false));
  });

  it('does not assume write access from a successful DA response with no action hints', async () => {
    mockDa({ status: 200 });
    expect(await checks('cap-no-actions', 'site')).to.deep.equal([true, false, true, false, true, false, false]);
  });

  it('keeps DA scopes independent when either config lookup fails', async () => {
    mockDa({ status: 500 }, { status: 200, actions: 'read' });
    expect(await checks('cap-org-error', 'site')).to.deep.equal([false, false, true, false, false, false, false]);
    mockDa({ status: 200, actions: 'read' }, { status: 500 });
    expect(await checks('cap-site-error', 'site')).to.deep.equal([true, false, false, false, true, false, false]);
  });

  const mockHlx6 = (config, profile = { email: 'user@example.com' }, status = 200) => {
    window.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).includes('/ping/')) {
        return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
      }
      if (String(url).includes('/profile?')) return new Response(JSON.stringify({ profile }));
      if (String(url).startsWith(DA_ORIGIN)) {
        return new Response('{}', { headers: { 'x-da-actions': '/x=read' } });
      }
      return new Response(typeof config === 'string' ? config : JSON.stringify(config), { status });
    };
  };
  const policy = (admin) => ({ access: { admin } });
  const siteChecks = (org) => Promise.all([
    canReadSiteConfig(org, 'site'),
    canEditSiteConfig(org, 'site'),
    canReadAccessPolicy(org, 'site'),
    canEditAccessPolicy(org, 'site'),
    canAdministerAccessPolicy(org, 'site'),
  ]);

  it('allows hlx6 redacted reads but never trusts the adapter fake write flag', async () => {
    mockHlx6({ code: {}, content: {}, editor: {}, version: 1 });
    expect(await siteChecks('cap-hlx6-reader')).to.deep.equal([true, false, false, false, false]);
    expect(calls).to.deep.equal([
      'https://admin.hlx.page/ping/cap-hlx6-reader/site',
      'https://api.aem.live/cap-hlx6-reader/sites/site/config.json?aggregated=true',
      'https://api.aem.live/profile?org=cap-hlx6-reader&site=site',
    ]);
  });

  it('separates Config Admin edits from protected Admin-policy changes', async () => {
    mockHlx6(policy({ role: { config_admin: ['user@example.com'] } }));
    expect(await checks('cap-hlx6-config-admin', 'site')).to.deep.equal([true, false, true, true, true, true, false]);
    expect(calls.filter((url) => url.includes('/profile?'))).to.have.lengthOf(1);
    mockHlx6(policy({ role: { admin: ['user@example.com'] } }));
    expect(await siteChecks('cap-hlx6-admin')).to.deep.equal([true, true, true, true, true]);
  });

  it('recognizes matching policy ops as configuration and protected-policy administrators', async () => {
    mockHlx6(policy({ role: { ops: ['user@example.com'] } }));
    expect(await siteChecks('cap-hlx6-policy-ops')).to.deep.equal([true, true, true, true, true]);
    mockHlx6(policy({ role: { ops: ['other@example.com'] } }));
    expect(await siteChecks('cap-hlx6-other-ops')).to.deep.equal([true, false, true, false, false]);
  });

  ['ops', 'admin', 'config_admin'].forEach((role) => {
    it(`honors the authenticated API profile ${role} role without a site policy`, async () => {
      mockHlx6({}, { email: 'user@example.com', roles: [role] });
      expect(await siteChecks(`cap-hlx6-profile-${role}`))
        .to.deep.equal([true, true, true, true, role !== 'config_admin']);
    });
  });

  it('does not turn a content-only API profile role into configuration write access', async () => {
    mockHlx6(policy({ role: { config: ['user@example.com'] } }), { email: 'user@example.com', roles: ['author'] });
    expect(await siteChecks('cap-hlx6-profile-author')).to.deep.equal([true, false, true, false, false]);
  });

  it('requires the current user to match, not just a readable policy or another admin', async () => {
    mockHlx6(policy({ role: { admin: ['other@example.com'], config: ['user@example.com'] } }));
    expect(await siteChecks('cap-hlx6-other-admin')).to.deep.equal([true, false, true, false, false]);
    mockHlx6(policy({}));
    expect(await siteChecks('cap-hlx6-empty-policy')).to.deep.equal([true, false, true, false, false]);
    mockHlx6({ access: {} });
    expect(await siteChecks('cap-hlx6-redacted-policy')).to.deep.equal([true, false, false, false, false]);
  });

  it('resolves case-insensitive identities, groups and wildcard assignments from the merged policy', async () => {
    const fixtures = [
      [{ role: { config_admin: 'USER@EXAMPLE.COM' } }, { email: 'user@example.com' }],
      [{ role: { config_admin: ['group-id'] } }, { email: 'user@example.com', imsGroups: ['GROUP-ID'] }],
      [{ role: { config_admin: ['ims-user-id'] } }, { user_id: 'IMS-USER-ID' }],
      [{ role: { config_admin: ['preferred-id'] } }, { preferred_username: 'preferred-id' }],
      [{ role: { config_admin: ['*@example.com'] } }, { email: 'user@example.com' }],
      [{ role: { config_admin: ['*'] } }, { email: 'user@example.com' }],
    ];
    for (const [admin, profile] of fixtures) {
      mockHlx6(policy(admin), profile);
      // eslint-disable-next-line no-await-in-loop
      expect(await canEditSiteConfig('cap-hlx6-identities', 'site')).to.be.true;
    }
  });

  it('supports default roles without letting configured or content-only grants become config writes', async () => {
    mockHlx6(policy({ defaultRole: ['config_admin'] }));
    expect(await canEditSiteConfig('cap-hlx6-default', 'site')).to.be.true;
    mockHlx6(policy({}), { email: 'user@example.com', defaultRole: 'config_admin' });
    expect(await canEditSiteConfig('cap-hlx6-profile-default', 'site')).to.be.true;
    mockHlx6({}, { email: 'user@example.com', defaultRole: 'config_admin' });
    expect(await siteChecks('cap-hlx6-redacted-default')).to.deep.equal([true, false, false, false, false]);
    mockHlx6(policy({ defaultRole: 'config_admin', role: { author: ['user@example.com'] } }));
    expect(await canEditSiteConfig('cap-hlx6-mapped-author', 'site')).to.be.false;
    mockHlx6(policy({
      defaultRole: 'config_admin',
      acl: { content: { paths: ['/**'], role: { config_admin: ['user@example.com'] } } },
    }));
    expect(await canEditSiteConfig('cap-hlx6-content-grants', 'site')).to.be.false;
  });

  it('rechecks after role changes instead of caching an earlier write grant', async () => {
    mockHlx6(policy({ role: { config_admin: ['user@example.com'] } }));
    expect(await canEditSiteConfig('cap-hlx6-role-change', 'site')).to.be.true;
    mockHlx6({ code: {}, content: {} });
    expect(await canEditSiteConfig('cap-hlx6-role-change', 'site')).to.be.false;
  });

  it('fails closed and logs unexpected config or identity failures', async () => {
    const warn = sinon.stub(console, 'warn');
    try {
      for (const [body, status] of [['{}', 401], ['', 403], ['', 404], ['', 500], ['not json', 200], ['null', 200]]) {
        mockHlx6(body, undefined, status);
        // eslint-disable-next-line no-await-in-loop
        expect(await siteChecks('cap-hlx6-failure')).to.deep.equal(Array(5).fill(false));
      }
      mockHlx6(policy({ role: { config_admin: ['*'] } }), null);
      expect(await canEditSiteConfig('cap-hlx6-no-profile', 'site')).to.be.false;
      mockHlx6(policy({ role: { config_admin: ['*'] } }), {});
      expect(await canEditSiteConfig('cap-hlx6-no-identity', 'site')).to.be.false;
      mockHlx6(policy({ role: { config_admin: ['user@example.com'] } }), { email: 'user@example.com', imsGroups: 'invalid' });
      expect(await canEditSiteConfig('cap-hlx6-invalid-groups', 'site')).to.be.false;
      mockHlx6(policy({ role: ['config_admin'] }));
      expect(await canEditSiteConfig('cap-hlx6-invalid-roles', 'site')).to.be.false;
      for (const roles of ['ops', ['config_admin', {}]]) {
        mockHlx6(policy({ role: { config_admin: ['user@example.com'] } }), { email: 'user@example.com', roles });
        // eslint-disable-next-line no-await-in-loop
        expect(await canEditSiteConfig('cap-hlx6-invalid-profile-roles', 'site')).to.be.false;
      }
      expect(warn.called).to.be.true;
    } finally {
      warn.restore();
    }
  });

  it('does not let a failed identity lookup remove confirmed read access', async () => {
    mockHlx6(policy({ role: { config_admin: ['user@example.com'] } }));
    const mock = window.fetch;
    window.fetch = (url) => (String(url).includes('/profile?') ? Promise.reject(new Error('offline')) : mock(url));
    expect(await siteChecks('cap-hlx6-profile-error')).to.deep.equal([true, false, true, false, false]);
  });

  it('handles a failed probe, skips requests without an org, and requires a site for site checks', async () => {
    const fetch = sinon.stub().rejects(new Error('offline'));
    window.fetch = fetch;
    expect(await canEditSiteConfig('cap-probe-error', 'site')).to.be.false;
    fetch.resetHistory();
    expect(await checks('', 'site')).to.deep.equal(Array(7).fill(false));
    expect(await canReadSiteConfig('org')).to.be.false;
    expect(fetch.called).to.be.false;
  });
});

describe('aemAction', () => {
  let savedFetch;
  beforeEach(() => {
    savedFetch = window.fetch;
    window.localStorage.removeItem('nx-ims');
  });
  afterEach(() => {
    window.fetch = savedFetch;
    window.localStorage.removeItem('nx-ims');
  });

  it('Returns a human-readable error message when the AEM preview fetch fails', async () => {
    window.fetch = () => Promise.resolve(new Response('forbidden', { status: 403 }));

    const result = await aemAction('/org/site/doc', 'preview');
    expect(result.error).to.exist;
    expect(result.error.type).to.equal('error');
    expect(result.error.message).to.equal('Not authorized to preview');
  });

  it('Returns a publish-worded error message when the live/publish fetch fails', async () => {
    window.fetch = (url) => {
      if (url.includes('/preview/')) {
        return Promise.resolve(new Response(
          JSON.stringify({ preview: { url: 'https://x.hlx.page/' }, webPath: '/' }),
          { status: 200 },
        ));
      }
      return Promise.resolve(new Response('forbidden', { status: 403 }));
    };

    const result = await aemAction('/org/site/doc', 'publish', { skipSchedule: true });
    expect(result.error).to.exist;
    expect(result.error.action).to.equal('publish');
    expect(result.error.message).to.equal('Not authorized to publish');
  });

  it('Returns cancelled when publish is blocked by onScheduled returning false', async () => {
    const scheduleJson = { scheduled: true, scheduledPublish: new Date().toISOString() };
    window.fetch = (url) => {
      if (url.includes('/preview/')) {
        return Promise.resolve(new Response(
          JSON.stringify({ preview: { url: 'https://x.hlx.page/' }, webPath: '/' }),
          { status: 200 },
        ));
      }
      return Promise.resolve(new Response(JSON.stringify(scheduleJson), { status: 200 }));
    };

    const result = await aemAction('/org/site/doc', 'publish', { onScheduled: async () => false });
    expect(result.cancelled).to.be.true;
  });
});

describe('isValidHref', () => {
  it('Accepts a root-relative path', () => {
    expect(isValidHref('/foo/bar')).to.be.true;
  });

  it('Accepts an https URL', () => {
    expect(isValidHref('https://example.com/foo')).to.be.true;
  });

  it('Rejects an http URL', () => {
    expect(isValidHref('http://example.com/foo')).to.be.false;
  });

  it('Rejects a javascript: URL', () => {
    expect(isValidHref(`${'javascript'}:alert(1)`)).to.be.false;
  });

  it('Rejects a data: URL', () => {
    expect(isValidHref('data:text/html,<script>alert(1)</script>')).to.be.false;
  });

  it('Rejects a protocol-relative URL', () => {
    expect(isValidHref('//evil.example.com')).to.be.false;
  });

  it('Rejects a bare host with no scheme or leading slash', () => {
    expect(isValidHref('evil.example.com')).to.be.false;
  });

  it('Rejects an empty string', () => {
    expect(isValidHref('')).to.be.false;
  });

  it('Rejects non-string input', () => {
    expect(isValidHref(undefined)).to.be.false;
    expect(isValidHref(null)).to.be.false;
    expect(isValidHref({})).to.be.false;
  });
});

describe('saveToDa — malformed path guard', () => {
  let savedFetch;
  let savedLocalStorage;

  beforeEach(() => {
    savedFetch = window.fetch;
    savedLocalStorage = window.localStorage.getItem('nx-ims');
    window.localStorage.removeItem('nx-ims');
  });

  afterEach(() => {
    window.fetch = savedFetch;
    if (savedLocalStorage) {
      window.localStorage.setItem('nx-ims', savedLocalStorage);
    } else {
      window.localStorage.removeItem('nx-ims');
    }
  });

  it('Returns undefined without calling fetch when path is a full URL', async () => {
    let fetchCalled = false;
    window.fetch = () => {
      fetchCalled = true;
      return Promise.resolve(new Response('ok', { status: 200 }));
    };

    const result = await saveToDa({ path: 'https://da.live' });
    expect(result).to.equal(undefined);
    expect(fetchCalled).to.be.false;
  });

  it('Returns undefined without calling fetch when path does not start with /', async () => {
    let fetchCalled = false;
    window.fetch = () => {
      fetchCalled = true;
      return Promise.resolve(new Response('ok', { status: 200 }));
    };

    const result = await saveToDa({ path: 'org/repo/page' });
    expect(result).to.equal(undefined);
    expect(fetchCalled).to.be.false;
  });

  it('Returns undefined without calling fetch when path is falsy', async () => {
    let fetchCalled = false;
    window.fetch = () => {
      fetchCalled = true;
      return Promise.resolve(new Response('ok', { status: 200 }));
    };

    const result = await saveToDa({ path: null });
    expect(result).to.equal(undefined);
    expect(fetchCalled).to.be.false;
  });

  it('Proceeds normally when path is a valid relative path', async () => {
    let fetchCalled = false;
    window.fetch = () => {
      fetchCalled = true;
      return Promise.resolve(new Response('ok', { status: 200 }));
    };

    await saveToDa({ path: '/org/repo/page' });
    expect(fetchCalled).to.be.true;
  });
});

describe('openProfileMenu', () => {
  let header;

  afterEach(() => header?.remove());

  function mountProfile({ withOrg = true } = {}) {
    header = document.createElement('header');
    const nav = document.createElement('div');
    nav.className = 'test-nx-nav';
    const navRoot = nav.attachShadow({ mode: 'open' });
    const profile = document.createElement('nx-profile-test');
    profile.setAttribute('data-profile', '');
    const profileRoot = profile.attachShadow({ mode: 'open' });
    const menu = document.createElement('div');
    menu.id = 'nx-menu-profile';
    menu.setAttribute('popover', '');
    const details = document.createElement('button');
    details.className = 'nx-menu-btn nx-menu-btn-details';
    menu.append(details);
    if (withOrg) {
      const org = document.createElement('button');
      org.className = 'nx-menu-btn nx-menu-btn-org';
      menu.append(org);
    }
    profileRoot.append(menu);
    navRoot.append(profile);
    header.append(nav);
    document.body.append(header);
    return menu;
  }

  const opts = { navSelector: '.test-nx-nav', profileSelector: '[data-profile]' };

  it('opens the profile popover inside nested shadow roots', () => {
    const menu = mountProfile();
    expect(openProfileMenu(opts)).to.be.true;
    expect(menu.matches(':popover-open')).to.be.true;
    menu.hidePopover();
  });

  it('moves focus to the organization button inside the menu', () => {
    const menu = mountProfile();
    openProfileMenu(opts);
    expect(menu.getRootNode().activeElement)
      .to.equal(menu.querySelector('.nx-menu-btn-org'));
    menu.hidePopover();
  });

  it('falls back to the first focusable control when there is no org button', () => {
    const menu = mountProfile({ withOrg: false });
    openProfileMenu(opts);
    expect(menu.getRootNode().activeElement)
      .to.equal(menu.querySelector('.nx-menu-btn-details'));
    menu.hidePopover();
  });

  it('returns false when no profile menu exists', () => {
    expect(openProfileMenu({ navSelector: '.does-not-exist' })).to.be.false;
  });
});
