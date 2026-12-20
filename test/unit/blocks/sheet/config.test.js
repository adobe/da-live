import { expect } from '@esm-bundle/chai';

const { setNx } = await import('../../../../scripts/utils.js');
setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { isRichTextOn } = await import('../../../../blocks/sheet/utils/config.js');

const KEY = 'editor.sheetRichText';

// Each test uses its own org because fetchDaConfigs caches the configs per org and site.
function mockFetch({
  org, orgValue, siteValue, configStatus = 200, siteStatus = 200, orgStatus = 200, orgBody, sheets,
}) {
  const rows = (value) => (value === undefined ? [] : [{ key: KEY, value }]);
  const config = (value) => JSON.stringify(sheets ?? { data: rows(value) });
  return async (url) => {
    const u = String(url);
    if (u.startsWith('https://admin.hlx.page/ping')) return new Response('', { status: 200 });
    if (configStatus !== 200) return new Response('', { status: configStatus });
    if (u.includes(`/config/${org}/site`)) {
      return new Response(siteStatus === 200 ? config(siteValue) : '', { status: siteStatus });
    }
    if (u.includes(`/config/${org}`)) {
      return new Response(orgStatus === 200 ? orgBody ?? config(orgValue) : '', { status: orgStatus });
    }
    return new Response('', { status: 404 });
  };
}

describe('isRichTextOn', () => {
  let savedFetch;
  let savedWarn;

  beforeEach(() => {
    savedFetch = window.fetch;
    savedWarn = console.warn;
    console.warn = () => {};
  });

  afterEach(() => {
    window.fetch = savedFetch;
    console.warn = savedWarn;
  });

  const flag = (org, values) => {
    window.fetch = mockFetch({ org, ...values });
    return isRichTextOn({ org, site: 'site', view: 'sheet' });
  };

  it('is on when the org sets it to `true`', async () => {
    expect(await flag('rt-org-on', { orgValue: 'true' })).to.equal(true);
  });

  it('is off when the site sets `false` over an org `true`', async () => {
    expect(await flag('rt-site-off', { orgValue: 'true', siteValue: 'false' })).to.equal(false);
  });

  it('is on when only the site sets it, in any case', async () => {
    expect(await flag('rt-site-on', { siteValue: 'TRUE' })).to.equal(true);
  });

  it('inherits the org value when the site value is empty', async () => {
    expect(await flag('rt-site-empty', { orgValue: 'true', siteValue: '' })).to.equal(true);
  });

  it('inherits the org value when the site value is blank', async () => {
    expect(await flag('rt-site-blank', { orgValue: 'true', siteValue: '  ' })).to.equal(true);
  });

  it('is off when the site sets boolean `false` over an org `true`', async () => {
    expect(await flag('rt-site-bool', { orgValue: 'true', siteValue: false })).to.equal(false);
  });

  it('is off for values other than `true`', async () => {
    expect(await flag('rt-other', { orgValue: 'yes' })).to.equal(false);
  });

  it('is off when the flag is not set', async () => {
    expect(await flag('rt-unset', {})).to.equal(false);
  });

  it('is off when the configs fail to load', async () => {
    expect(await flag('rt-fail', { configStatus: 500 })).to.equal(false);
  });

  it('is off when the site config fails to load, even with an org `true`', async () => {
    expect(await flag('rt-site-fail', { orgValue: 'true', siteStatus: 503 })).to.equal(false);
  });

  it('uses the org value when the site config is missing (404)', async () => {
    expect(await flag('rt-site-missing', { orgValue: 'true', siteStatus: 404 })).to.equal(true);
  });

  it('uses the site value when the org config cannot be read (403)', async () => {
    const warnings = [];
    console.warn = (...args) => warnings.push(args);
    expect(await flag('rt-site-on-org-403', { siteValue: 'true', orgStatus: 403 })).to.equal(true);
    expect(warnings).to.deep.equal([]);
  });

  it('uses the site value when the org config fails to parse', async () => {
    const rejections = [];
    const onRejection = (e) => rejections.push(e.reason);
    window.addEventListener('unhandledrejection', onRejection);
    const on = await flag('rt-site-on-org-bad', { siteValue: 'true', orgBody: '{' });
    // Unhandled rejections are reported after the current task
    await new Promise((resolve) => { setTimeout(resolve); });
    window.removeEventListener('unhandledrejection', onRejection);
    expect([on, rejections]).to.deep.equal([true, []]);
  });

  it('is off with a warning when the site does not set it and the org config cannot be read (403)', async () => {
    const warnings = [];
    console.warn = (...args) => warnings.push(args);
    expect(await flag('rt-site-unset-org-403', { orgStatus: 403 })).to.equal(false);
    expect(warnings.map(([message]) => message))
      .to.deep.equal(['Rich text in sheets is off: the config could not be read.']);
  });

  it('reads the flag from the data sheet the config editor writes to', async () => {
    const sheets = {
      ':type': 'multi-sheet',
      ':names': ['permissions', 'data'],
      permissions: { data: [{ path: '/+**', actions: 'write' }] },
      data: { data: [{ key: KEY, value: 'true' }] },
    };
    expect(await flag('rt-data-sheet', { sheets })).to.equal(true);
  });

  it('is off outside the sheet view', async () => {
    window.fetch = mockFetch({ org: 'rt-view', orgValue: 'true' });
    expect(await isRichTextOn({ org: 'rt-view', site: 'site', view: 'config' })).to.equal(false);
  });

  it('is off without an org', async () => {
    expect(await isRichTextOn({ view: 'sheet' })).to.equal(false);
  });

  it('is off without details', async () => {
    expect(await isRichTextOn()).to.equal(false);
  });
});
