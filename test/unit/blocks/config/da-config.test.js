import { expect } from '@esm-bundle/chai';

const { setNx } = await import('../../../../scripts/utils.js');
setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { loadConfigs, listSites, saveConfig, setupLibrary } = await import('../../../../blocks/config/api.js');
const { applyValues } = await import('../../../../blocks/config/sheets.js');
const { SHELL } = await import('../../../../blocks/config/messages.js');
await import('../../../../blocks/config/da-config/da-config.js');

const ORG_CONFIG = { ':names': ['data'], ':version': 3, ':type': 'multi-sheet', data: { total: 0, limit: 0, data: [] } };

// A config whose only sheet is `name`, as da-admin returns multi-sheet configs.
const multi = (name, rows) => ({
  [name]: { total: rows.length, limit: rows.length, offset: 0, data: rows },
  ':names': [name],
  ':version': 3,
  ':type': 'multi-sheet',
});

const kv = (rows) => ({
  total: rows.length, limit: rows.length, offset: 0, data: rows, ':sheetname': 'data', ':type': 'sheet',
});

const status = (code) => () => new Response('', { status: code });

const toResponse = (value) => (value instanceof Response
  ? value
  : new Response(JSON.stringify(value), { status: 200 }));

// configFor receives (org, site|null); sitesFor receives org. PUTs are recorded in `puts`
// as { org, site, body } and answered by putFor.
function mockFetch({
  configFor = () => ORG_CONFIG,
  sitesFor = () => [],
  putFor = () => new Response('', { status: 200 }),
  sourceFor = () => status(404)(),
  actions = () => 'read,write',
  sourceActions = () => 'read,write',
} = {}) {
  const puts = [];
  window.fetch = async (url, opts = {}) => {
    const href = String(url);
    if (href.includes('/ping/')) return new Response('', { status: 200 });
    if (href.includes('/list/')) {
      const listing = href.split('/list/')[1];
      return toResponse(await sitesFor(listing.split('/')[0], href));
    }
    const src = href.match(/\/source\/([^/]+)\/([^/]+)(\/[^?]*)/);
    if (src) {
      const [, org, site, path] = src;
      if (opts.method === 'POST') {
        const text = await opts.body.get('data').text();
        let body = text;
        try { body = JSON.parse(text); } catch { /* an HTML document */ }
        puts.push({ org, site, path, body });
        return putFor();
      }
      const response = toResponse(await sourceFor(org, site, path));
      response.headers.set('x-da-actions', sourceActions(org, site, path));
      return response;
    }
    const match = href.match(/\/config\/([^/]+)\/(?:([^/?]+)\/)?/);
    const [org, site] = [match?.[1] ?? null, match?.[2] ?? null];
    if (opts.method === 'PUT') {
      puts.push({ org, site, body: JSON.parse(opts.body.get('config')) });
      return putFor();
    }
    const response = toResponse(await configFor(org, site));
    response.headers.set('x-da-actions', actions(org, site));
    return response;
  };
  return puts;
}

// Polls every 10ms for up to 500ms.
const WAIT_STEPS = 50;
const WAIT_STEP_MS = 10;

async function waitUntil(predicate, el) {
  for (let i = 0; i < WAIT_STEPS && !predicate(); i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, WAIT_STEP_MS); });
  }
  await el.updateComplete;
}

describe('config api', () => {
  let savedFetch;
  beforeEach(() => { savedFetch = window.fetch; });
  afterEach(() => { window.fetch = savedFetch; });

  describe('loadConfigs', () => {
    it('returns both configs when they exist', async () => {
      mockFetch({ configFor: (org, site) => ({ ...ORG_CONFIG, who: site ?? org }) });
      const result = await loadConfigs('lc1', 'site1');
      expect([result.status, result.org.who, result.site.who]).to.deep.equal(['ok', 'lc1', 'site1']);
    });

    it('skips the site config at org scope', async () => {
      const asked = [];
      mockFetch({
        configFor: (org, site) => {
          asked.push(site);
          return ORG_CONFIG;
        },
      });
      expect((await loadConfigs('lc2')).site).to.equal(null);
      expect(asked).to.deep.equal([null]);
    });

    it('treats a 404 as an empty config', async () => {
      mockFetch({ configFor: (org, site) => (site ? status(404)() : ORG_CONFIG) });
      const result = await loadConfigs('lc3', 'site3');
      expect([result.status, result.site]).to.deep.equal(['ok', null]);
    });

    it('reports no-access on 401/403 from either level', async () => {
      mockFetch({ configFor: (org, site) => (site ? status(403)() : ORG_CONFIG) });
      expect((await loadConfigs('lc4', 'site4')).status).to.equal('no-access');
      mockFetch({ configFor: status(401) });
      expect((await loadConfigs('lc5')).status).to.equal('no-access');
    });

    it('reports other failures as errors with the http status', async () => {
      mockFetch({ configFor: status(500) });
      const { status: s, httpStatus } = await loadConfigs('lc6');
      expect([s, httpStatus]).to.deep.equal(['error', 500]);
    });

    it('keeps readable site data when org defaults are denied or fail', async () => {
      for (const code of [403, 500]) {
        mockFetch({ configFor: (org, site) => (site ? ORG_CONFIG : status(code)()) });
        // eslint-disable-next-line no-await-in-loop
        const result = await loadConfigs('partial', 'alpha');
        expect([result.status, result.org, result.site]).to.deep.equal(['ok', null, ORG_CONFIG]);
        expect(result.scopes.org).to.equal(code === 403 ? 'no-access' : 'error');
      }
    });
  });

  describe('listSites', () => {
    it('keeps folders from the org listing', async () => {
      mockFetch({ sitesFor: () => [{ name: 'zeta' }, { name: 'a', ext: 'json' }] });
      expect(await listSites('ls1')).to.deep.equal(['zeta']);
    });

    it('returns no sites when the listing fails', async () => {
      mockFetch({ sitesFor: status(500) });
      expect(await listSites('ls2')).to.deep.equal([]);
    });
  });

  describe('setupLibrary', () => {
    const TEMPLATES = { title: 'Templates', paths: ['/docs/library/templates.json', '/library/templates.json'] };
    const paths = (puts) => puts.map((p) => p.path ?? 'config');

    it('creates the primary file when none exists, then registers it', async () => {
      const puts = mockFetch({ configFor: () => status(404)() });
      const result = await setupLibrary('sl1', 'site1', TEMPLATES);
      expect([result.ok, result.path]).to.deep.equal([true, '/docs/library/templates.json']);
      expect(paths(puts)).to.deep.equal(['/docs/library/templates.json', 'config']);
      expect(puts[0].body).to.include({ ':sheetname': 'data', ':type': 'sheet' });
      expect(puts[1].body.library.data).to.deep.equal([{ title: 'Templates', path: '/docs/library/templates.json' }]);
    });

    it('registers the primary file when it exists, without rewriting it', async () => {
      const puts = mockFetch({ sourceFor: (o, s, path) => (path.startsWith('/docs/') ? kv([]) : status(404)()) });
      const result = await setupLibrary('sl2', 'site2', TEMPLATES);
      expect(result.path).to.equal('/docs/library/templates.json');
      expect(paths(puts)).to.deep.equal(['config']);
    });

    it('falls back to the second path when only that exists', async () => {
      const puts = mockFetch({ sourceFor: (o, s, path) => (path === '/library/templates.json' ? kv([]) : status(404)()) });
      const result = await setupLibrary('sl3', 'site3', TEMPLATES);
      expect(result.path).to.equal('/library/templates.json');
      expect(puts[0].body.library.data).to.deep.equal([{ title: 'Templates', path: '/library/templates.json' }]);
    });

    it('keeps an existing single-path file, like an EDS placeholders sheet', async () => {
      const existing = kv([{ Key: 'read-more', Text: 'Read more' }]);
      const puts = mockFetch({ sourceFor: () => existing });
      await setupLibrary('sl4', 'site4', { title: 'Placeholders', paths: ['/placeholders.json'] });
      expect(paths(puts)).to.deep.equal(['config']);
    });

    it('stops without writing when a file cannot be read', async () => {
      const puts = mockFetch({ sourceFor: status(500) });
      expect(await setupLibrary('sl5', 'site5', TEMPLATES)).to.deep.equal({ ok: false, status: 500 });
      expect(puts).to.have.length(0);
    });

    it('registers the displayed source even when a higher-priority file is now available', async () => {
      const reads = [];
      const puts = mockFetch({
        sourceFor: (o, s, path) => {
          reads.push(path);
          return kv([]);
        },
      });
      const existingPath = '/library/templates.json';
      const result = await setupLibrary('slpin', 'site1', { ...TEMPLATES, existingPath });
      expect([result.ok, result.path]).to.deep.equal([true, existingPath]);
      expect(reads).to.deep.equal([existingPath]);
      expect(paths(puts)).to.deep.equal(['config']);
      expect(puts[0].body.library.data).to.deep.equal([{ title: 'Templates', path: existingPath }]);
    });

    it('does not recreate or register a displayed source that disappeared', async () => {
      const puts = mockFetch({});
      const result = await setupLibrary('slgone', 'site1', { ...TEMPLATES, existingPath: '/library/templates.json' });
      expect(result).to.deep.equal({ ok: false, status: 404 });
      expect(puts.length).to.equal(0);
    });
  });

  describe('saveConfig', () => {
    const setK = (json) => applyValues(json, { k: 'v' }, 'data');

    it('re-reads the config, applies the change and saves it', async () => {
      const puts = mockFetch({ configFor: () => kv([{ key: 'old', value: '1' }]) });
      const result = await saveConfig('sc1', 'site1', setK);
      expect(result.ok).to.equal(true);
      expect(puts).to.have.length(1);
      expect([puts[0].org, puts[0].site]).to.deep.equal(['sc1', 'site1']);
      expect(puts[0].body.data).to.deep.equal([{ key: 'old', value: '1' }, { key: 'k', value: 'v' }]);
      expect(result.config).to.deep.equal(puts[0].body);
    });

    it('creates a config when none exists yet', async () => {
      const puts = mockFetch({ configFor: status(404) });
      expect((await saveConfig('sc2', null, setK)).ok).to.equal(true);
      expect(puts[0].body.data).to.deep.equal([{ key: 'k', value: 'v' }]);
    });

    it('skips the save when nothing changed', async () => {
      const puts = mockFetch({ configFor: () => kv([{ key: 'k', value: 'v' }]) });
      expect((await saveConfig('sc3', null, setK)).ok).to.equal(true);
      expect(puts).to.have.length(0);
    });

    it('reports read and save failures with their status', async () => {
      mockFetch({ configFor: status(403) });
      expect(await saveConfig('sc4', null, setK)).to.deep.equal({ ok: false, status: 403 });
      mockFetch({ putFor: status(500) });
      expect(await saveConfig('sc5', null, setK)).to.include({ ok: false, status: 500 });
    });

    it('reports a change that throws as a failed save instead of rejecting', async () => {
      const puts = mockFetch({ configFor: () => kv([]) });
      const broken = () => { throw new Error('bad sheet'); };
      expect(await saveConfig('sc9', null, broken)).to.deep.equal({ ok: false, status: 0, error: 'bad sheet' });
      expect(puts).to.have.length(0);
    });

    it('reports network errors as status 0', async () => {
      mockFetch({ putFor: () => { throw new Error('offline'); } });
      expect(await saveConfig('sc6', null, setK)).to.deep.equal({ ok: false, status: 0, error: 'offline' });
      mockFetch({ configFor: () => { throw new Error('offline'); } });
      expect(await loadConfigs('sc7')).to.deep.include({ status: 'error', httpStatus: 0 });
    });

    it('writes nothing and reports a 409 conflict when the change conflicts', async () => {
      const puts = mockFetch({ configFor: () => kv([{ key: 'k', value: 'theirs' }]) });
      const conflicting = (json) => ({ config: json, changed: false, conflict: true });
      expect(await saveConfig('sc8', null, conflicting)).to.deep.equal({ ok: false, status: 409, conflict: true });
      expect(puts).to.have.length(0);
    });
  });
});

describe('da-config', () => {
  let el;
  let savedFetch;
  let savedUrl;

  beforeEach(() => {
    savedFetch = window.fetch;
    savedUrl = window.location.href;
    window.history.replaceState(null, '', window.location.pathname);
    localStorage.removeItem('da-config-sections');
    mockFetch({ sitesFor: () => [{ name: 'alpha' }, { name: 'beta' }] });
    el = document.createElement('da-config');
    document.body.append(el);
  });

  afterEach(() => {
    el.remove();
    window.fetch = savedFetch;
    window.history.replaceState(null, '', savedUrl);
  });

  const q = (sel) => el.shadowRoot.querySelector(sel);
  // Assert on booleans, not elements: when an expect() on a live element fails, chai hangs
  // while formatting it for the error message.
  const has = (sel) => !!q(sel);
  // Row buttons: text buttons by their text, icon buttons by their label (e.g. "Delete Cards").
  const buttonIn = (row, text) => [...row.querySelectorAll('button')]
    .find((b) => (b.getAttribute('aria-label') ?? b.textContent).trim().startsWith(text));
  // Deletes a row through the confirmation dialog, like the canvas outline.
  const confirmDialog = () => q('da-confirm-dialog');
  const deleteRow = async (row) => {
    buttonIn(row, 'Delete').click();
    await waitUntil(() => !!confirmDialog(), el);
    await confirmDialog().updateComplete;
    confirmDialog().shadowRoot.querySelector('.negative').click();
    await el.updateComplete;
  };
  const values = (sel) => q(sel).items.map((i) => i.value);
  // Flush the pending update first so a just-started reload is visible to the predicate.
  const ready = async () => {
    await el.updateComplete;
    await waitUntil(() => el._status === 'ok' && el._sites.length > 0, el);
  };

  it('opens site-only config read-only and blocks all mutation entry points', async () => {
    const puts = mockFetch({
      configFor: (org, site) => (site ? kv([{ key: 'aem.repositoryId', value: 'author-p1-e2.adobeaemcloud.com' }]) : status(403)()),
      sitesFor: () => [{ name: 'alpha' }],
      actions: () => 'read',
    });
    el.org = 'reader';
    el.site = 'alpha';
    el._sectionId = 'aem-assets';
    await ready();
    expect(el._status).to.equal('ok');
    expect(q('[id="config-aem.repositoryId"]').value).to.equal('author-p1-e2.adobeaemcloud.com');
    expect(q('[id="config-aem.repositoryId"]').disabled).to.equal(true);
    expect(el.shadowRoot.textContent).to.include(SHELL.orgUnavailable);
    el._onEdit('aem.repositoryId', 'changed');
    el._onRowAdd();
    await el._onRowRemove(0, 'test');
    await el._onImportOpen();
    await el._save();
    await el._onSetupLibrary();
    await el._write(() => { throw new Error('must not run'); }, SHELL.saveFailed);
    expect([el._edits, el._draft, el._deleting, el._importing, puts.length])
      .to.deep.equal([{}, null, null, false, 0]);
  });

  it('does not open or apply the folder picker when read-only', async () => {
    const mapping = { key: 'editor.path', value: '/pickerreader/alpha/docs/=/form#' };
    mockFetch({
      configFor: () => multi('data', [mapping]),
      sitesFor: () => [{ name: 'alpha' }],
      actions: () => 'read',
    });
    el.org = 'pickerreader';
    el._sectionId = 'editor-config';
    await ready();
    expect(el._locked).to.equal(true);
    el._onRowAdd();
    el._onRowEdit(0);
    el._openFolderPicker();
    expect([el._draft, el._picker]).to.deep.equal([null, null]);

    // Access can be lost while the picker is open.
    el._draft = { index: 0, row: { path: '/pickerreader/alpha/docs/', editor: '/form#' } };
    el._picker = { site: '', initialPath: '/pickerreader/alpha/docs', excludedPaths: [] };
    await el.updateComplete;
    expect([has('da-config-folder-picker'), has('nx-dialog.config-row-dialog')]).to.deep.equal([false, false]);
    el._onFolderSelected({ detail: { path: '/pickerreader/alpha/blog' } });
    expect([el._draft.row.path, el._rows]).to.deep.equal(['/pickerreader/alpha/docs/', null]);
  });

  it('allows site config writes without org reads and resets access on scope changes', async () => {
    mockFetch({
      configFor: (org, site) => (site ? ORG_CONFIG : status(403)()),
      sitesFor: () => [{ name: 'alpha' }, { name: 'beta' }],
      actions: (org, site) => (site === 'alpha' ? 'read,write' : 'read'),
    });
    el.org = 'sitewriter';
    el.site = 'alpha';
    el._sectionId = 'aem-assets';
    await ready();
    expect(el._locked).to.equal(false);
    el.site = 'beta';
    expect(el._locked).to.equal(true);
    await ready();
    expect(el._locked).to.equal(true);
    el._onEdit('aem.repositoryId', 'changed');
    expect(el._edits).to.deep.equal({});
  });

  it('uses file access rather than config write access for a discovered library list', async () => {
    const puts = mockFetch({
      configFor: (org, site) => (site ? ORG_CONFIG : status(403)()),
      sitesFor: () => [{ name: 'alpha' }],
      actions: () => 'read',
      sourceFor: () => kv([{ Key: 'hello', Text: 'Hello' }]),
    });
    el.org = 'filewriter';
    el.site = 'alpha';
    el._sectionId = 'placeholders';
    await ready();
    await waitUntil(() => el._file?.status === 'ok', el);
    expect(el._locked).to.equal(false);
    expect(q('.config-library-notice button').disabled).to.equal(true);
    el._onRowEdit(0);
    el._onDraftChange('Text', 'Hi');
    el._onDraftApply();
    await el._save();
    expect(puts.map((p) => p.path)).to.deep.equal(['/placeholders.json']);
    expect(puts[0].body.data[0].Text).to.equal('Hi');
  });

  it('does not grant file writes to a config writer without source write access', async () => {
    const puts = mockFetch({
      sitesFor: () => [{ name: 'alpha' }],
      sourceFor: () => kv([{ Key: 'hello', Text: 'Hello' }]),
      sourceActions: () => 'read',
    });
    el.org = 'filereader';
    el.site = 'alpha';
    el._sectionId = 'placeholders';
    await ready();
    await waitUntil(() => el._file?.status === 'ok', el);
    expect(el._locked).to.equal(true);
    // Registering an existing list only changes site config, not the file.
    expect(q('.config-library-notice button').disabled).to.equal(false);
    el._onRowEdit(0);
    await el._save();
    expect([el._draft, puts.length]).to.deep.equal([null, 0]);
  });

  it('waits for capability checks and ignores an earlier scope becoming writable', async () => {
    const pending = [];
    mockFetch({
      sitesFor: () => [{ name: 'alpha' }],
      configFor: (org) => {
        if (org !== 'slowwriter') return ORG_CONFIG;
        return new Promise((resolve) => { pending.push(() => resolve(ORG_CONFIG)); });
      },
      actions: (org) => (org === 'slowwriter' ? 'read,write' : 'read'),
    });
    el.org = 'slowwriter';
    el._sectionId = 'aem-assets';
    await waitUntil(() => pending.length >= 2, el);
    expect(el._locked).to.equal(true);
    expect(has('.config-settings')).to.equal(false);
    el.org = 'fastreader';
    await ready();
    pending.forEach((finish) => finish());
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    await el.updateComplete;
    expect([el.org, el._readOnly, el._locked]).to.deep.equal(['fastreader', true, true]);
  });

  it('keeps new library setup disabled when only config write is granted', async () => {
    const puts = mockFetch({
      sitesFor: () => [{ name: 'alpha' }],
      sourceActions: () => 'read',
    });
    el.org = 'setupreader';
    el.site = 'alpha';
    el._sectionId = 'templates';
    await ready();
    await waitUntil(() => el._file?.status === 'unregistered', el);
    expect(q('.config-setup button').disabled).to.equal(true);
    await el._onSetupLibrary();
    expect(puts).to.have.length(0);
  });

  it('asks for an org when there is none', async () => {
    await el.updateComplete;
    expect(has('.config-org-form')).to.equal(true);
    expect(has('nx-segmented-btn')).to.equal(false);
  });

  it('opens the org entered in the form', async () => {
    await el.updateComplete;
    q('.config-org-form input').value = ' acme ';
    q('.config-org-form').dispatchEvent(new Event('submit', { cancelable: true }));
    expect(window.location.hash).to.equal('#/acme');
  });

  it('offers only config-readable sites from the listing and org rules', async () => {
    mockFetch({
      sitesFor: () => [{ name: 'allowed' }, { name: 'denied' }],
      configFor: (org, site) => {
        if (site === 'denied' || site === 'ruledenied') return status(403)();
        if (site) return ORG_CONFIG;
        return multi('permissions', [
          { path: '/ruleallowed/CONFIG', actions: 'read' },
          { path: '/ruledenied/CONFIG', actions: 'read' },
        ]);
      },
    });
    el.org = 'pickerfilter';
    await ready();
    await waitUntil(() => el._siteNames.includes('ruleallowed'), el);
    expect(el._siteNames).to.deep.equal(['allowed', 'ruleallowed']);
    expect(q('.config-scope-picker nx-picker').items[0])
      .to.deep.equal({ value: '', label: 'Org Configs' });
  });

  it('labels an unlisted readable Helix 6 site and retains it when switching to org config', async () => {
    mockFetch({ configFor: (org, site) => (site ? ORG_CONFIG : status(403)()) });
    const { fetch } = window;
    window.fetch = async (url, opts) => {
      if (String(url).includes('/ping/pickerhelix/helix6')) {
        return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
      }
      if (String(url).includes('/pickerhelix/sites/helix6/config')) {
        return toResponse({});
      }
      return fetch(url, opts);
    };
    el.org = 'pickerhelix';
    el.site = 'helix6';
    el._sectionId = 'aem-assets';
    await el.updateComplete;
    await waitUntil(() => el._status === 'ok' && el._siteNames.includes('helix6'), el);
    const picker = q('.config-scope-picker nx-picker');
    expect(picker.items.find((item) => item.value === picker.value)?.label).to.equal('helix6');
    expect(el._readOnly).to.equal(true);

    el.site = null;
    await el.updateComplete;
    await waitUntil(() => el._status === 'no-access', el);
    expect(el._siteNames).to.deep.equal(['helix6']);
    expect(picker.value).to.equal('');
    expect(picker.items[0].label).to.equal('Org Configs');
  });

  it('discards site capability results after changing organizations', async () => {
    let finish;
    mockFetch({
      sitesFor: (org) => [{ name: org === 'pickerslow' ? 'oldsite' : 'newsite' }],
      configFor: (org, site) => {
        if (org === 'pickerslow' && site === 'oldsite') {
          return new Promise((resolve) => { finish = () => resolve(ORG_CONFIG); });
        }
        return ORG_CONFIG;
      },
    });
    el.org = 'pickerslow';
    await ready();
    await waitUntil(() => !!finish, el);
    expect(typeof finish).to.equal('function');
    el.org = 'pickerfast';
    await el.updateComplete;
    await waitUntil(() => el._siteNames.includes('newsite'), el);
    finish();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    await el.updateComplete;
    expect(el._siteNames).to.deep.equal(['newsite']);
  });

  ['read-only', 200, 403].forEach((outcome) => {
    it(`loads Helix editor config and handles ${outcome} save access`, async () => {
      const org = `helixeditor${outcome}`;
      const writable = outcome !== 'read-only';
      const writes = [];
      const initial = {
        data: [
          { key: 'aem.repositoryId', value: 'author-p1-e2.adobeaemcloud.com' },
          { key: 'unrelated', value: 'keep' },
        ],
      };
      if (outcome === 200) initial.custom = [{ key: 'retained', value: 'sheet' }];
      let workspace = initial;
      window.fetch = async (url, opts = {}) => {
        const href = String(url);
        if (href.includes('/ping/')) {
          return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
        }
        if (href.includes('/list/')) return toResponse([]);
        if (href.includes('/profile?')) {
          return toResponse({ profile: { email: 'user@example.com', roles: [writable ? 'config_admin' : 'config'] } });
        }
        if (href.includes('/config/editor/da.json')) {
          if (opts.method === 'POST') {
            writes.push({ body: JSON.parse(opts.body), contentType: opts.headers['content-type'] });
            if (outcome === 200) workspace = writes.at(-1).body;
            return status(outcome === 200 ? 200 : 403)();
          }
          return toResponse(workspace);
        }
        if (href.includes('/sites/site/config.json')) return toResponse({});
        if (new URL(href).pathname === `/config/${org}/`) return status(403)();
        throw new Error(`Unexpected request: ${opts.method ?? 'GET'} ${href}`);
      };
      el.org = org;
      el.site = 'site';
      el._sectionId = 'aem-assets';
      await el.updateComplete;
      await waitUntil(() => el._status === 'ok', el);
      expect(el._scopes.org).to.equal('no-access');
      expect(el._readOnly).to.equal(!writable);
      const field = q('[id="config-aem.repositoryId"]');
      expect(field.value).to.equal('author-p1-e2.adobeaemcloud.com');
      expect(field.disabled).to.equal(!writable);
      el._onEdit('aem.repositoryId', 'author-p3-e4.adobeaemcloud.com');
      await el.updateComplete;
      await el._save();
      await el.updateComplete;
      if (!writable) {
        expect(writes).to.have.lengthOf(0);
        expect(el._edit.dirty).to.equal(false);
        return;
      }
      expect(writes).to.deep.equal([{
        contentType: 'application/json',
        body: {
          ...initial,
          data: [
            { key: 'aem.repositoryId', value: 'author-p3-e4.adobeaemcloud.com' },
            { key: 'unrelated', value: 'keep' },
          ],
        },
      }]);
      expect(el._edit.dirty).to.equal(outcome !== 200);
      expect(el._readOnly).to.equal(outcome === 403);
      expect(field.value).to.equal('author-p3-e4.adobeaemcloud.com');
      if (outcome === 403) {
        expect(field.disabled).to.equal(true);
        await el._save();
        expect(writes).to.have.lengthOf(1);
      }
    });
  });

  it('changes scope through the picker, after confirming unsaved changes', async () => {
    el.org = 'nav1';
    el._sectionId = 'aem-assets';
    await ready();
    const picker = q('.config-scope-picker nx-picker');
    picker.dispatchEvent(new CustomEvent('change', { detail: { value: 'beta' } }));
    expect(window.location.hash).to.equal('#/nav1/beta');

    el._onEdit('aem.repositoryId', 'author-p1-e2.adobeaemcloud.com');
    await el.updateComplete;
    picker.dispatchEvent(new CustomEvent('change', { detail: { value: '' } }));
    await el.updateComplete;
    expect([window.location.hash, !!el._confirm]).to.deep.equal(['#/nav1/beta', true]);
    el._resolveConfirm(false);
    expect(picker.value).to.equal('');
  });

  it('bounds cold site checks across a large mixed DA and Helix organization', async () => {
    const sites = Array.from({ length: 48 }, (_, index) => `${index % 2 ? 'helix' : 'da'}${index}`);
    const releases = [];
    let active = 0;
    let peak = 0;
    let hold = true;
    const check = () => {
      active += 1;
      peak = Math.max(peak, active);
      return new Promise((resolve) => {
        const finish = () => {
          active -= 1;
          resolve(ORG_CONFIG);
        };
        if (hold) releases.push(finish);
        else finish();
      });
    };
    mockFetch({
      sitesFor: () => sites.map((name) => ({ name })),
      configFor: (org, site) => (site ? check() : ORG_CONFIG),
    });
    const { fetch } = window;
    window.fetch = async (url, opts) => {
      const href = String(url);
      if (/\/ping\/pickermixed\/helix/.test(href)) {
        return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
      }
      if (/\/pickermixed\/sites\/helix\d+\/config\.json/.test(href)) {
        return toResponse(await check());
      }
      return fetch(url, opts);
    };
    el.org = 'pickermixed';
    await ready();
    await waitUntil(() => releases.length >= 4, el);
    const initial = releases.length;
    hold = false;
    releases.forEach((finish) => finish());
    await waitUntil(() => el._siteNames.length === sites.length, el);
    expect(initial).to.be.at.most(4);
    expect(peak).to.be.at.most(4);
    expect(el._siteNames).to.deep.equal(sites.sort());
  });

  it('stops obsolete queued checks and shares their concurrency slots with the replacement org', async () => {
    const releases = [];
    let started = 0;
    let replacementStarted = 0;
    let active = 0;
    let peak = 0;
    mockFetch({
      sitesFor: (org) => (org === 'pickerqueue'
        ? Array.from({ length: 24 }, (_, i) => ({ name: `old${i}` })) : [{ name: 'newsite' }]),
      configFor: (org, site) => {
        if (!site) return ORG_CONFIG;
        if (org !== 'pickerqueue') {
          replacementStarted += 1;
          peak = Math.max(peak, active + 1);
          return ORG_CONFIG;
        }
        started += 1;
        active += 1;
        peak = Math.max(peak, active);
        return new Promise((resolve) => {
          releases.push(() => {
            active -= 1;
            resolve(ORG_CONFIG);
          });
        });
      },
    });
    el.org = 'pickerqueue';
    await ready();
    await waitUntil(() => releases.length >= 4, el);
    el.org = 'pickerreplacement';
    await el.updateComplete;
    await waitUntil(() => el._accessScope === 'pickerreplacement/' && el._sites.length > 0, el);
    const beforeRelease = replacementStarted;
    releases.forEach((finish) => finish());
    await waitUntil(() => el._siteNames.includes('newsite'), el);
    expect(started).to.equal(4);
    expect(beforeRelease).to.equal(0);
    expect(peak).to.be.at.most(4);
    expect(el._siteNames).to.deep.equal(['newsite']);
  });

  it('stops queued site checks when disconnected', async () => {
    const releases = [];
    mockFetch({
      sitesFor: () => Array.from({ length: 12 }, (_, i) => ({ name: `site${i}` })),
      configFor: (org, site) => (site
        ? new Promise((resolve) => { releases.push(() => resolve(ORG_CONFIG)); }) : ORG_CONFIG),
    });
    el.org = 'pickerdisconnect';
    await ready();
    await waitUntil(() => releases.length >= 4, el);
    el.remove();
    releases.forEach((finish) => finish());
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(releases).to.have.lengthOf(4);
  });

  it('does not start picker checks after a disconnected scope load finishes', async () => {
    let finish;
    let checks = 0;
    const config = new Promise((resolve) => { finish = () => resolve(ORG_CONFIG); });
    mockFetch({
      sitesFor: () => [{ name: 'site' }],
      configFor: (org, site) => {
        if (site) {
          checks += 1;
          return ORG_CONFIG;
        }
        return config;
      },
    });
    el.org = 'pickerlateload';
    await el.updateComplete;
    await waitUntil(() => el._sites.length > 0, el);
    el.remove();
    finish();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(checks).to.equal(0);
  });

  it('distinguishes retryable site failures from denial and does not add unconfirmed sites', async () => {
    let alpha = 200;
    let beta = 403;
    mockFetch({
      sitesFor: () => [{ name: 'alpha' }, { name: 'beta' }],
      configFor: (org, site) => (site ? status(site === 'alpha' ? alpha : beta)() : ORG_CONFIG),
    });
    el.org = 'pickerretry';
    await ready();
    await waitUntil(() => el._siteNames.includes('alpha'), el);
    alpha = 503;
    beta = 503;
    await el._loadSiteOptions();
    await el.updateComplete;
    expect(has('.config-site-access-error')).to.equal(true);
    expect(el._siteNames).to.deep.equal(['alpha']);
    expect(q('.config-scope-picker nx-picker').items.find((item) => item.value === 'alpha').description)
      .to.equal('Access check failed. Use Retry to recheck.');
    alpha = 403;
    beta = 200;
    q('.config-site-access-error button').click();
    await waitUntil(() => el._siteErrors.length === 0, el);
    expect(el._siteNames).to.deep.equal(['beta']);
    expect(has('.config-site-access-error')).to.equal(false);
    alpha = 200;
    await el._loadSiteOptions();
    await el.updateComplete;
    expect(el._siteNames).to.deep.equal(['alpha', 'beta']);
  });

  it('warns before leaving the page with unsaved changes', async () => {
    el.org = 'nav2';
    el._sectionId = 'aem-assets';
    await ready();
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).to.equal(false);
    el._onEdit('aem.repositoryId', 'author-p1-e2.adobeaemcloud.com');
    expect(leave()).to.equal(true);
  });

  it('shows only org tabs at org scope, and no secondary row for single-section tabs', async () => {
    el.org = 'dc1';
    await ready();
    expect(values('.config-tabs-primary')).to.deep.equal(['extensions', 'workspace', 'integrations']);
    expect(q('.config-tabs-primary').value).to.equal('extensions');
    expect(values('.config-tabs-secondary')).to.deep.equal(['plugins', 'prepare']);
    expect(new URL(window.location.href).searchParams.get('tab')).to.equal('plugins');

    q('.config-tabs-primary').dispatchEvent(new CustomEvent('change', { detail: { value: 'workspace' } }));
    await el.updateComplete;
    expect(values('.config-tabs-secondary')).to.deep.equal(['experience-workspace', 'sheet-editor', 'editor-config']);

    q('.config-tabs-primary').dispatchEvent(new CustomEvent('change', { detail: { value: 'integrations' } }));
    await el.updateComplete;
    // Compare to a boolean: a failing expect() on a live element hangs while chai formats it.
    expect(has('.config-tabs-secondary')).to.equal(false);
  });

  it('shows site tabs, and Editor Config among the Workspace sections, at site scope', async () => {
    el.org = 'dc2';
    el.site = 'alpha';
    await ready();
    expect(values('.config-tabs-primary')).to.deep.equal(['library', 'extensions', 'workspace', 'integrations']);
    expect(values('.config-tabs-secondary')).to.deep.equal(['blocks', 'templates', 'icons', 'placeholders']);
    el._sectionId = 'experience-workspace';
    await el.updateComplete;
    q('.config-tabs-primary').dispatchEvent(new CustomEvent('change', { detail: { value: 'workspace' } }));
    await el.updateComplete;
    expect(values('.config-tabs-secondary')).to.deep.equal(['experience-workspace', 'sheet-editor', 'editor-config']);
    expect(q('.config-panel').getAttribute('aria-label')).to.equal('Experience Workspace');
  });

  it('switches sections from both tab rows and records it in ?tab=', async () => {
    el.org = 'dc3';
    el.site = 'alpha';
    await ready();
    q('.config-tabs-primary').dispatchEvent(new CustomEvent('change', { detail: { value: 'integrations' } }));
    await el.updateComplete;
    expect(q('.config-tabs-secondary').value).to.equal('aem-assets');

    q('.config-tabs-secondary').dispatchEvent(new CustomEvent('change', { detail: { value: 'translation' } }));
    await el.updateComplete;
    expect(q('.config-panel').getAttribute('aria-label')).to.equal('Translation');
    expect(new URL(window.location.href).searchParams.get('tab')).to.equal('translation');
  });

  it('reopens the section last shown in a tab, and in the org/site after a reload', async () => {
    el.org = 'dc9';
    el.site = 'alpha';
    await ready();
    const pick = async (row, value) => {
      q(row).dispatchEvent(new CustomEvent('change', { detail: { value } }));
      await el.updateComplete;
    };
    await pick('.config-tabs-secondary', 'templates');
    await pick('.config-tabs-primary', 'extensions');
    expect(q('.config-tabs-secondary').value).to.equal('plugins');
    await pick('.config-tabs-primary', 'library');
    expect(q('.config-tabs-secondary').value).to.equal('templates');

    // A fresh page without ?tab= opens the section last shown for that org/site, if any.
    el.remove();
    window.history.replaceState(null, '', window.location.pathname);
    el = document.createElement('da-config');
    document.body.append(el);
    el.org = 'dc9';
    el.site = 'alpha';
    await ready();
    expect(el._selection.section.id).to.equal('templates');
    el.site = 'beta';
    await ready();
    expect(el._selection.section.id).to.equal('templates');
    el.remove();
    window.history.replaceState(null, '', window.location.pathname);
    el = document.createElement('da-config');
    document.body.append(el);
    el.org = 'dc9';
    el.site = 'gamma';
    await ready();
    expect(el._selection.section.id).to.equal('blocks');
  });

  it('keeps a shared section when moving to org scope, and falls back otherwise', async () => {
    el.org = 'dc4';
    el.site = 'alpha';
    await ready();
    el._sectionId = 'aem-assets';
    el.site = null;
    await ready();
    expect(q('.config-tabs-primary').value).to.equal('integrations');

    el.site = 'alpha';
    await ready();
    el._sectionId = 'icons';
    el.site = null;
    await ready();
    expect(q('.config-tabs-primary').value).to.equal('extensions');
  });

  it('opens Editor Config from its old structured-content id at org and site scope', async () => {
    el.org = 'dc5';
    el._sectionId = 'structured-content';
    await ready();
    expect(el._selection.section.id).to.equal('editor-config');
    el.site = 'alpha';
    await ready();
    expect(el._selection.section.id).to.equal('editor-config');
    expect(new URL(window.location.href).searchParams.get('tab')).to.equal('editor-config');
  });

  describe('Editor Config panel', () => {
    // Folder listings by site path ('' lists the sites), as /list/ returns them.
    const listing = (tree) => (org, href) => {
      const path = href.split('/list/')[1].split('/').slice(1).join('/').replace(/\/$/, '');
      return (tree[path] ?? []).map((name) => ({ name }));
    };
    const type = async (key, value) => {
      const input = q(`#config-${key}`);
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await el.updateComplete;
    };
    const picker = () => q('da-config-folder-picker');
    const pickerButton = () => picker().querySelector('nx-dialog .nx-form-btn-primary');
    const pickerSettled = () => picker() && !picker()._status.startsWith('loading');
    const browse = async () => {
      q('.config-browse-btn').click();
      await el.updateComplete;
      await waitUntil(pickerSettled, el);
      await picker().updateComplete;
    };
    // Opens a site or folder entry by its name.
    const enter = async (name) => {
      [...picker().querySelectorAll('.config-folder-entry')]
        .find((button) => button.getAttribute('aria-label').endsWith(` ${name}`)).click();
      await waitUntil(pickerSettled, picker());
    };
    const selectFolder = async () => {
      pickerButton().click();
      await el.updateComplete;
    };
    const apply = async () => {
      q('nx-dialog.config-row-dialog .nx-form-btn-primary').click();
      await el.updateComplete;
    };
    const rowFor = (path) => [...el.shadowRoot.querySelectorAll('.config-table tbody tr')]
      .find((row) => row.querySelector('.config-table-name-text').textContent.trim() === path);
    const cells = (row) => [...row.querySelectorAll('td:not(.config-table-actions)')]
      .map((cell) => cell.textContent.trim());
    const saveAll = async () => {
      q('.config-savebar .nx-form-btn-primary').click();
      await waitUntil(() => !el._busy, el);
    };
    const saved = (puts) => puts[0].body.data.data.filter(({ key }) => key === 'editor.path');

    it('adds mappings with a typed wildcard path or a browsed folder, saved as entered', async () => {
      const puts = mockFetch({ sitesFor: listing({ '': ['alpha', 'beta'], alpha: ['assets', 'docs'] }) });
      el.org = 'ecadd';
      el._sectionId = 'editor-config';
      await ready();
      expect(q('.config-add-btn').textContent.trim()).to.equal('Add mapping');

      q('.config-add-btn').click();
      await el.updateComplete;
      await type('path', '/ecadd/alpha/**/stories/**');
      await type('editor', 'https://example.com/editor?token=a=b');
      await type('icon', 'https://example.com/story.png');
      await type('label', 'Story');
      await apply();

      q('.config-add-btn').click();
      await el.updateComplete;
      await browse();
      expect(has('nx-dialog.config-row-dialog')).to.equal(false);
      expect([picker()._status, pickerButton().textContent.trim(), pickerButton().disabled])
        .to.deep.equal(['sites-ready', 'Select folder', true]);
      await enter('alpha');
      await enter('docs');
      await selectFolder();
      expect(has('da-config-folder-picker')).to.equal(false);
      expect(q('#config-path').value).to.equal('/ecadd/alpha/docs/');
      await type('editor', '/form#');
      await apply();

      expect([...el.shadowRoot.querySelectorAll('.config-table thead th')].slice(0, 4)
        .map((header) => header.textContent.trim())).to.deep.equal(['Path', 'Editor', 'Icon', 'Type']);
      expect(q('nx-search.config-search').getAttribute('placeholder')).to.equal('Search paths, editors or types');
      expect(cells(rowFor('/ecadd/alpha/**/stories/**')))
        .to.deep.equal(['example.com/editor?token=a=b', 'example.com/story.png', 'Story']);
      await saveAll();
      expect(saved(puts)).to.deep.equal([
        { key: 'editor.path', value: '/ecadd/alpha/**/stories/**=https://example.com/editor?token=a=b|https://example.com/story.png|Story' },
        { key: 'editor.path', value: '/ecadd/alpha/docs/=/form#' },
      ]);
    });

    it('searches loaded sites and immediate folders, resetting search on navigation', async () => {
      mockFetch({ sitesFor: listing({ '': ['alpha', 'beta'], alpha: ['assets', 'docs'] }) });
      el.org = 'search';
      el._sectionId = 'editor-config';
      await ready();
      q('.config-add-btn').click();
      await el.updateComplete;
      await browse();
      const search = () => picker().querySelector('.config-folder-search');
      const enterSearch = async (value) => {
        search().value = value;
        search().dispatchEvent(new Event('input', { bubbles: true }));
        await picker().updateComplete;
      };

      expect(search().getAttribute('placeholder')).to.equal('Search sites');
      await enterSearch('BETA');
      expect([...picker().querySelectorAll('.config-folder-site-entry')]
        .map((button) => button.getAttribute('aria-label'))).to.deep.equal(['Browse beta']);
      await enterSearch('not-a-site');
      expect(picker().querySelector('.config-folder-no-results').textContent.trim()).to.equal('No sites found.');

      await enterSearch('alpha');
      await enter('alpha');
      expect(search().value).to.equal('');
      expect(search().getAttribute('placeholder')).to.equal('Search folders');
      expect(pickerButton().disabled).to.equal(false);

      await enterSearch('doc');
      expect([...picker().querySelectorAll('.config-folder-entry')]
        .map((button) => button.getAttribute('aria-label'))).to.deep.equal(['Open docs']);
      await enterSearch('not-a-folder');
      expect(picker().querySelector('.config-folder-no-results').textContent.trim()).to.equal('No folders found.');

      await enterSearch('docs');
      await enter('docs');
      expect(search().value).to.equal('');
      picker().excludedPaths = ['/search/alpha/docs'];
      picker().requestUpdate();
      await picker().updateComplete;
      expect(pickerButton().disabled).to.equal(true);
      picker().excludedPaths = [];
      picker().requestUpdate();
      await picker().updateComplete;
      expect(pickerButton().disabled).to.equal(false);

      picker().querySelector('.config-folder-crumb').click();
      await waitUntil(() => pickerSettled() && !picker()._path, picker());
      expect(search().value).to.equal('');
      await enterSearch('alpha');
      picker().querySelector('.config-folder-back').click();
      await picker().updateComplete;
      expect(search().value).to.equal('');
      expect(search().getAttribute('placeholder')).to.equal('Search sites');
    });

    it('adds a mapping for a site root, but not twice', async () => {
      const puts = mockFetch({ sitesFor: listing({ '': ['alpha'] }) });
      el.org = 'pickerroot';
      el._sectionId = 'editor-config';
      await ready();
      const browseRoot = async () => {
        q('.config-add-btn').click();
        await el.updateComplete;
        await browse();
        await enter('alpha');
      };

      await browseRoot();
      expect(pickerButton().disabled).to.equal(false);
      await selectFolder();
      expect(q('#config-path').value).to.equal('/pickerroot/alpha/');
      await type('editor', '/form#');
      await apply();

      await browseRoot();
      expect(pickerButton().disabled).to.equal(true);
      expect(picker().querySelector('.config-folder-error').textContent).to.equal('This folder is already configured.');
      picker().querySelector('nx-dialog .nx-form-btn-secondary').click();
      await el.updateComplete;
      expect([has('da-config-folder-picker'), has('nx-dialog.config-row-dialog')]).to.deep.equal([false, true]);
      await type('path', '/pickerroot/alpha/');
      await type('editor', '/other#');
      await apply();
      expect(q('.config-row-dialog .nx-input-error-msg').textContent).to.equal('Another mapping already uses this path.');
      q('nx-dialog.config-row-dialog .nx-form-btn-secondary').click();
      await el.updateComplete;

      await saveAll();
      expect(saved(puts)).to.deep.equal([{ key: 'editor.path', value: '/pickerroot/alpha/=/form#' }]);
    });

    it('keeps the path of a document or wildcard mapping when only its editor, icon or type changes', async () => {
      const log = { key: 'editor.path', value: '/org/alpha/a/log=https://da.live/form#', note: 'kept' };
      const wild = { key: 'editor.path', value: '/org/*/forms/**=/form#' };
      const puts = mockFetch({
        configFor: () => multi('data', [log, wild]),
        sitesFor: listing({ '': ['alpha'], alpha: ['a'] }),
      });
      el.org = 'org';
      el._sectionId = 'editor-config';
      await ready();

      buttonIn(rowFor('/org/alpha/a/log'), 'Edit').click();
      await el.updateComplete;
      expect(q('#config-path').value).to.equal('/org/alpha/a/log');
      // Browsing opens the document's folder; cancelling leaves the path as it was.
      await browse();
      expect([picker()._status, picker()._site, picker()._path]).to.deep.equal(['folders-ready', 'alpha', 'a']);
      picker().querySelector('nx-dialog .nx-form-btn-secondary').click();
      await el.updateComplete;
      expect(q('#config-path').value).to.equal('/org/alpha/a/log');
      await type('label', 'Log');
      await apply();

      buttonIn(rowFor('/org/*/forms/**'), 'Edit').click();
      await el.updateComplete;
      await browse();
      expect([picker()._status, picker()._site, has('.config-folder-error')]).to.deep.equal(['sites-ready', '', false]);
      picker().querySelector('nx-dialog .nx-form-btn-secondary').click();
      await el.updateComplete;
      expect(q('#config-path').value).to.equal('/org/*/forms/**');
      await type('icon', 'https://example.com/form.svg');
      await apply();

      await saveAll();
      expect(saved(puts)).to.deep.equal([
        { key: 'editor.path', value: '/org/alpha/a/log=https://da.live/form#||Log', note: 'kept' },
        { key: 'editor.path', value: '/org/*/forms/**=/form#|https://example.com/form.svg|' },
      ]);
    });

    it('updates a site-root mapping without changing its path', async () => {
      const puts = mockFetch({ configFor: () => multi('data', [{ key: 'editor.path', value: '/org/alpha/=/form#' }]) });
      el.org = 'org';
      el._sectionId = 'editor-config';
      await ready();
      buttonIn(rowFor('/org/alpha/'), 'Edit').click();
      await el.updateComplete;
      await type('editor', '/custom#');
      await apply();
      await saveAll();
      expect(saved(puts)).to.deep.equal([{ key: 'editor.path', value: '/org/alpha/=/custom#' }]);
    });

    it('does not save a mapping if another editor was mapped to the same path before Save', async () => {
      let current = multi('data', []);
      const puts = mockFetch({ configFor: () => current });
      window.daTestToasts.length = 0;
      el.org = 'org';
      el._sectionId = 'editor-config';
      await ready();
      q('.config-add-btn').click();
      await el.updateComplete;
      await type('path', '/org/alpha/docs/');
      await type('editor', '/form#');
      await apply();

      current = multi('data', [{ key: 'editor.path', value: '/org/alpha/docs/=https://example.com/editor' }]);
      await saveAll();
      expect(puts).to.have.length(0);
      expect(window.daTestToasts.map((toast) => [toast.text, toast.variant]))
        .to.deep.equal([[SHELL.saveFailed({ status: 409, conflict: true }), 'error']]);
      expect([has('.config-savebar'), q('.config-table tbody th').textContent.trim()])
        .to.deep.equal([true, '/org/alpha/docs/']);
    });

    it('shows org mappings as inherited at site scope and browses only that site', async () => {
      const orgRule = { key: 'editor.path', value: '/ecsite/alpha/forms/=/form#' };
      const siteRule = { key: 'editor.path', value: '/ecsite/alpha/stories/**=/form#|https://example.com/story.png|Story' };
      const puts = mockFetch({
        configFor: (org, site) => multi('data', [site ? siteRule : orgRule]),
        sitesFor: listing({ '': ['alpha', 'beta'], alpha: ['docs'] }),
      });
      el.org = 'ecsite';
      el.site = 'alpha';
      el._sectionId = 'editor-config';
      await ready();
      expect(values('.config-tabs-secondary')).to.deep.equal(['experience-workspace', 'sheet-editor', 'editor-config']);
      expect(rowFor('/ecsite/alpha/forms/').classList.contains('is-inherited')).to.equal(true);
      expect(cells(rowFor('/ecsite/alpha/stories/**'))).to.deep.equal(['/form#', 'example.com/story.png', 'Story']);

      q('.config-add-btn').click();
      await el.updateComplete;
      await browse();
      expect([picker()._status, picker()._site, picker()._path, has('.config-folder-back')])
        .to.deep.equal(['folders-ready', 'alpha', '', false]);
      await enter('docs');
      await selectFolder();
      expect(q('#config-path').value).to.equal('/ecsite/alpha/docs/');
      await type('editor', '/form#');
      await apply();
      await saveAll();
      expect([puts[0].site, saved(puts)]).to.deep.equal(['alpha', [
        siteRule,
        { key: 'editor.path', value: '/ecsite/alpha/docs/=/form#' },
      ]]);
    });
  });

  it('adds the tab design to both segmented controls once', async () => {
    el.org = 'dc7';
    el.site = 'alpha';
    await ready();
    const rows = [...el.shadowRoot.querySelectorAll('nx-segmented-btn')];
    rows.forEach((row) => row.attachShadow({ mode: 'open' }));
    // Two updates: the first adds the sheet, the second proves it isn't added again.
    el.requestUpdate();
    await el.updateComplete;
    el.requestUpdate();
    await el.updateComplete;
    rows.forEach((row) => expect(row.shadowRoot.adoptedStyleSheets).to.have.length(1));
  });

  it('lists Org Configs, then listed sites merged with sites from the permissions rules', async () => {
    const withRules = {
      ':names': ['permissions'],
      permissions: { data: [{ path: '/gamma/+**', groups: 'a@b.com', actions: 'write' }] },
    };
    mockFetch({ configFor: () => withRules, sitesFor: () => [{ name: 'alpha' }] });
    el.org = 'dc5';
    await ready();
    const { items, value } = q('nx-picker');
    expect(value).to.equal('');
    expect(items).to.deep.equal([
      { value: '', label: 'Org Configs' },
      { divider: true },
      { value: 'alpha', label: 'alpha' },
      { value: 'gamma', label: 'gamma' },
    ]);
  });

  it('shows the no-access message', async () => {
    mockFetch({ configFor: status(403) });
    el.org = 'dc6';
    await waitUntil(() => el._status === 'no-access', el);
    expect(q('.config-alert[role="alert"]').textContent).to.include("don't have access");
    expect(has('nx-segmented-btn')).to.equal(false);
  });

  describe('AEM Assets panel', () => {
    const REPO = 'aem.repositoryId';
    const ORIGIN = 'aem.assets.prod.origin';
    const field = (key) => q(`[id="config-${key}"]`);
    const row = (key) => field(key).closest('.config-setting');
    const type = async (key, value) => {
      const input = field(key);
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await el.updateComplete;
    };
    const click = async (selector) => {
      q(selector).click();
      await el.updateComplete;
    };
    const open = async ({ org, site = null }) => {
      el.org = org;
      el.site = site;
      el._sectionId = 'aem-assets';
      await ready();
    };

    it('renders every AEM Assets field with no save bar until something changes', async () => {
      await open({ org: 'aa1' });
      expect(el.shadowRoot.querySelectorAll('.config-setting')).to.have.length(11);
      expect(field(REPO).value).to.equal('');
      expect(has('.config-savebar')).to.equal(false);
    });

    it('saves edits in one write and clears the save bar', async () => {
      const puts = mockFetch({ sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'aa2' });
      await type(REPO, ' author-p1-e2.adobeaemcloud.com ');
      expect(q('.config-savebar-count').textContent).to.equal('1 unsaved change');

      await click('.config-savebar .nx-form-btn-primary');
      await waitUntil(() => !el._busy, el);
      expect(puts).to.have.length(1);
      expect(puts[0].body.data.data).to.deep.equal([{ key: REPO, value: 'author-p1-e2.adobeaemcloud.com' }]);
      expect(has('.config-savebar')).to.equal(false);
      expect(field(REPO).value).to.equal('author-p1-e2.adobeaemcloud.com');
    });

    it('reads and saves Edit linked images as images in the flags sheet, next to the data keys', async () => {
      const LINK = 'aem.assets.image.linkAsImage';
      const MODS = 'aem.asset.image.modifiers';
      const org = {
        data: { data: [{ key: REPO, value: 'author-p1-e2.adobeaemcloud.com' }] },
        flags: { data: [{ key: 'ew.enabled', value: 'true' }, { key: LINK, value: 'false' }] },
        ':names': ['data', 'flags'],
        ':version': 3,
        ':type': 'multi-sheet',
      };
      const puts = mockFetch({ configFor: () => org, sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'aa11' });
      expect(field(LINK).value).to.equal('false');
      field(LINK).dispatchEvent(new CustomEvent('change', { detail: { value: 'true' } }));
      await el.updateComplete;
      await type(MODS, 'quality=85&width=1200');
      await click('.config-savebar .nx-form-btn-primary');
      await waitUntil(() => !el._busy, el);
      expect(puts).to.have.length(1);
      expect(puts[0].body.data.data).to.deep.equal([
        { key: REPO, value: 'author-p1-e2.adobeaemcloud.com' }, { key: MODS, value: 'quality=85&width=1200' },
      ]);
      expect(puts[0].body.flags.data).to.deep.equal([{ key: 'ew.enabled', value: 'true' }, { key: LINK, value: 'true' }]);
    });

    it('names the network error when a save cannot reach the server', async () => {
      mockFetch({ sitesFor: () => [{ name: 'alpha' }], putFor: () => { throw new Error('Failed to fetch'); } });
      window.daTestToasts.length = 0;
      await open({ org: 'aa8' });
      await type(REPO, 'author-p1-e2.adobeaemcloud.com');
      await click('.config-savebar .nx-form-btn-primary');
      await waitUntil(() => !el._busy && window.daTestToasts.length > 0, el);
      expect(window.daTestToasts.map((t) => t.text)).to.deep.equal(['Could not save changes (Failed to fetch).']);
    });

    it('keeps the edits and reports a failed save', async () => {
      mockFetch({ sitesFor: () => [{ name: 'alpha' }], putFor: status(500) });
      window.daTestToasts.length = 0;
      await open({ org: 'aa9' });
      await type(REPO, 'author-p1-e2.adobeaemcloud.com');
      await click('.config-savebar .nx-form-btn-primary');
      await waitUntil(() => !el._busy && window.daTestToasts.length > 0, el);
      expect(window.daTestToasts.map((t) => [t.text, t.variant])).to.deep.equal([['Could not save changes (500).', 'error']]);
      expect([has('.config-savebar'), el._readOnly]).to.deep.equal([true, false]);
    });

    it('unlocks editing and reports it when a write throws', async () => {
      mockFetch({ sitesFor: () => [{ name: 'alpha' }] });
      window.daTestToasts.length = 0;
      await open({ org: 'aa10' });
      const result = await el._write(() => { throw new Error('boom'); }, SHELL.saveFailed);
      expect([result, el._busy, el._readOnly]).to.deep.equal([null, false, false]);
      await waitUntil(() => window.daTestToasts.length > 0, el);
      expect(window.daTestToasts.map((t) => t.text)).to.deep.equal(['Could not save changes (boom).']);
    });

    it('blocks saving invalid values and discards edits', async () => {
      await open({ org: 'aa3' });
      await type(ORIGIN, 'https://assets.example.com');
      expect(!!row(ORIGIN).querySelector('.nx-input-error-msg')).to.equal(true);
      expect(q('.config-savebar .nx-form-btn-primary').disabled).to.equal(true);

      await click('.config-savebar .nx-form-btn-secondary');
      expect(has('.config-savebar')).to.equal(false);
      expect(field(ORIGIN).value).to.equal('');
    });

    it('shows inherited and overridden org values at site scope, and resets to the org default', async () => {
      const org = kv([{ key: REPO, value: 'author-p1-e1.adobeaemcloud.com' }, { key: ORIGIN, value: 'org.example.com' }]);
      const site = kv([{ key: ORIGIN, value: 'site.example.com' }]);
      const puts = mockFetch({ configFor: (o, s) => (s ? site : org), sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'aa4', site: 'alpha' });

      expect(row(REPO).textContent).to.include('Inherited from org');
      expect(field(REPO).placeholder).to.equal('author-p1-e1.adobeaemcloud.com');
      expect(row(ORIGIN).querySelector('nx-pills.config-pill-override').items[0].label).to.equal('Overrides org');
      expect([has(`[id="config-${REPO}"][required]`), row(REPO).querySelector('.config-required').textContent]).to.deep.equal([true, '*']);

      row(ORIGIN).querySelector('.nx-action-btn-quiet').click();
      await el.updateComplete;
      await click('.config-savebar .nx-form-btn-primary');
      await waitUntil(() => !el._busy, el);
      expect(puts[0].site).to.equal('alpha');
      expect(puts[0].body.data).to.deep.equal([]);
      expect(row(ORIGIN).textContent).to.include('Inherited from org');
    });

    it('lets a site turn off an on/off value the org turned on', async () => {
      const DM = 'aem.asset.dm.delivery';
      const org = kv([{ key: DM, value: 'on' }]);
      const puts = mockFetch({ configFor: (o, s) => (s ? status(404)() : org), sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'aa7', site: 'alpha' });
      const picker = field(DM);
      expect(picker.items.map((i) => i.label)).to.deep.equal(['Inherit from org', 'On', 'Off']);
      expect(row(DM).textContent).to.include('Inherited from org: On');

      picker.dispatchEvent(new CustomEvent('change', { detail: { value: 'off' } }));
      await el.updateComplete;
      await click('.config-savebar .nx-form-btn-primary');
      await waitUntil(() => !el._busy, el);
      expect(puts[0].body.data).to.deep.equal([{ key: DM, value: 'off' }]);
      expect(!!row(DM).querySelector('nx-pills.config-pill-override')).to.equal(true);
    });

    it('asks before leaving a tab with unsaved changes', async () => {
      await open({ org: 'aa5' });
      await type(REPO, 'author-p1-e2.adobeaemcloud.com');
      const primary = q('.config-tabs-primary');
      primary.value = 'workspace';
      primary.dispatchEvent(new CustomEvent('change', { detail: { value: 'workspace' } }));
      await el.updateComplete;
      expect(has('nx-dialog')).to.equal(true);

      await click('nx-dialog .nx-form-btn-secondary');
      expect(primary.value).to.equal('integrations');
      expect(field(REPO).value).to.equal('author-p1-e2.adobeaemcloud.com');

      primary.dispatchEvent(new CustomEvent('change', { detail: { value: 'workspace' } }));
      await el.updateComplete;
      await click('nx-dialog .nx-form-btn-primary');
      expect(q('.config-panel').getAttribute('aria-label')).to.equal('Experience Workspace');
      expect(el._edits).to.deep.equal({});
    });

    it('switches to read-only when the save is denied', async () => {
      mockFetch({ putFor: status(403), sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'aa6' });
      await type(REPO, 'author-p1-e2.adobeaemcloud.com');
      await click('.config-savebar .nx-form-btn-primary');
      await waitUntil(() => el._readOnly, el);
      expect(el.shadowRoot.textContent).to.include('read-only access');
      expect(field(ORIGIN).disabled).to.equal(true);
    });
  });
  describe('Experience Workspace panel', () => {
    const open = async ({ org, site = null }) => {
      el.org = org;
      el.site = site;
      el._sectionId = 'experience-workspace';
      await ready();
    };

    it('links to the setup app until ew.enabled has been set', async () => {
      await open({ org: 'ew1', site: 'alpha' });
      const link = q('.config-setup a');
      expect(link.href).to.match(/\/ew-setup\/ew-setup#\/ew1\/alpha$/);
      expect(link.target).to.equal('_blank');
      expect(has('.config-settings')).to.equal(false);
    });

    it('shows the flags once the org enabled it, and saves site changes to the flags sheet', async () => {
      const org = multi('flags', [{ key: 'ew.enabled', value: 'true' }]);
      const puts = mockFetch({ configFor: (o, s) => (s ? status(404)() : org), sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'ew2', site: 'alpha' });
      expect(has('.config-setup')).to.equal(false);
      expect(el.shadowRoot.querySelectorAll('.config-setting')).to.have.length(4);
      expect(q('[id="config-ew.enabled"]').closest('.config-setting').textContent).to.include('Inherited from org: On');

      const view = q('[id="config-ew.canvasDefaultView"]');
      view.dispatchEvent(new CustomEvent('change', { detail: { value: 'split' } }));
      await el.updateComplete;
      q('.config-savebar .nx-form-btn-primary').click();
      await waitUntil(() => !el._busy, el);
      expect(puts[0].site).to.equal('alpha');
      expect(puts[0].body[':names']).to.deep.equal(['flags']);
      expect(puts[0].body.flags.data).to.deep.equal([{ key: 'ew.canvasDefaultView', value: 'split' }]);
    });

    it('keeps flags the editor does not show when it saves the flags sheet', async () => {
      const hidden = [
        { key: 'ew.coworker', value: 'cma' },
        { key: 'ew.coworkerManifest', value: 'm1' },
        { key: 'ew.wysiwygBranch', value: '/o/s=dev' },
      ];
      const site = multi('flags', [{ key: 'ew.enabled', value: 'true' }, ...hidden]);
      const puts = mockFetch({ configFor: (o, s) => (s ? site : multi('flags', [])), sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'ew8', site: 'alpha' });
      q('[id="config-ew.canvasDefaultView"]').dispatchEvent(new CustomEvent('change', { detail: { value: 'split' } }));
      await el.updateComplete;
      q('.config-savebar .nx-form-btn-primary').click();
      await waitUntil(() => !el._busy, el);
      expect(puts[0].body.flags.data).to.deep.equal([
        { key: 'ew.enabled', value: 'true' }, ...hidden, { key: 'ew.canvasDefaultView', value: 'split' },
      ]);
    });

    it('always shows the org-wide fields at org scope', async () => {
      mockFetch({ configFor: () => multi('flags', []), sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'ew3' });
      expect(has('.config-setup')).to.equal(false);
      expect(el.shadowRoot.querySelectorAll('.config-setting')).to.have.length(4);
      expect(el.shadowRoot.textContent).to.not.include('Run the setup app');
    });

    it('keeps the site fields editable after ew.enabled was turned off, with the org info box', async () => {
      mockFetch({ configFor: () => multi('flags', [{ key: 'ew.enabled', value: 'false' }]), sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'ew5', site: 'alpha' });
      expect(has('.config-setup')).to.equal(false);
      expect(q('[id="config-ew.enabled"]').value).to.equal('false');
      const links = [...el.shadowRoot.querySelectorAll('.config-info a')].map((a) => a.textContent.trim());
      expect(links).to.deep.equal(['Docs']);
    });

    it('shows the Overrides org pill for site flags that differ from the org', async () => {
      const org = multi('flags', [{ key: 'ew.enabled', value: 'true' }, { key: 'ew.canvasDefaultView', value: 'layout' }]);
      const site = multi('flags', [{ key: 'ew.canvasDefaultView', value: 'split' }]);
      mockFetch({ configFor: (o, s) => (s ? site : org), sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'ew6', site: 'alpha' });
      const viewRow = q('[id="config-ew.canvasDefaultView"]').closest('.config-setting');
      expect(!!viewRow.querySelector('nx-pills.config-pill-override')).to.equal(true);
      expect(viewRow.textContent).to.include('Org default: Layout');
      const enabledRow = q('[id="config-ew.enabled"]').closest('.config-setting');
      expect(!!enabledRow.querySelector('nx-pills.config-pill-override')).to.equal(false);
      expect(enabledRow.textContent).to.include('Inherited from org: On');
    });

    it('re-checks setup when the window regains focus', async () => {
      let enabled = false;
      mockFetch({
        configFor: () => multi('flags', enabled ? [{ key: 'ew.enabled', value: 'true' }] : []),
        sitesFor: () => [{ name: 'alpha' }],
      });
      await open({ org: 'ew7', site: 'alpha' });
      expect(has('.config-setup')).to.equal(true);
      enabled = true;
      window.dispatchEvent(new Event('focus'));
      await ready();
      expect(has('.config-setup')).to.equal(false);
      expect(el.shadowRoot.querySelectorAll('.config-setting')).to.have.length(4);
    });

    it('checks again after setup by reloading the config', async () => {
      let enabled = false;
      mockFetch({
        configFor: () => multi('flags', enabled ? [{ key: 'ew.enabled', value: 'true' }] : []),
        sitesFor: () => [{ name: 'alpha' }],
      });
      await open({ org: 'ew4', site: 'alpha' });
      enabled = true;
      q('.config-setup .nx-form-btn-secondary').click();
      await ready();
      expect(has('.config-setup')).to.equal(false);
    });
  });

  describe('Prepare panel', () => {
    const ROLLOUT = { title: 'Rollout', path: 'https://da.live/nx/public/plugins/rollout.html' };
    const open = async ({ org, site = null }) => {
      el.org = org;
      el.site = site;
      el._sectionId = 'prepare';
      await ready();
    };
    const dialogInput = (key) => q(`nx-dialog [id="config-${key}"]`);
    const type = async (key, value) => {
      const input = dialogInput(key);
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await el.updateComplete;
    };
    const click = async (selector) => {
      q(selector).click();
      await el.updateComplete;
    };

    it('adds a row through the dialog and saves the prepare sheet', async () => {
      const puts = mockFetch({ configFor: () => status(404)(), sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'pr1' });
      expect(el.shadowRoot.textContent).to.include('No menu items yet');
      await click('.config-panel > div .nx-form-btn-secondary');
      await click('nx-dialog .nx-form-btn-primary');
      expect(has('nx-dialog .nx-input-error-msg')).to.equal(true);

      await type('title', 'Rollout');
      await type('path', ROLLOUT.path);
      await click('nx-dialog .nx-form-btn-primary');
      expect(has('nx-dialog')).to.equal(false);
      expect(q('.config-table tbody th').textContent).to.include('Rollout');
      expect(q('.config-savebar-count').textContent).to.equal('Unsaved changes');

      await click('.config-savebar .nx-form-btn-primary');
      await waitUntil(() => !el._busy, el);
      expect(puts[0].body[':names']).to.deep.equal(['prepare']);
      expect(puts[0].body.prepare.data).to.deep.equal([ROLLOUT]);
      expect(has('.config-savebar')).to.equal(false);
    });

    it('shows inherited org rows at site scope and overrides one with a site row', async () => {
      const org = multi('prepare', [ROLLOUT, { title: 'Send to Adobe Target' }]);
      const puts = mockFetch({ configFor: (o, s) => (s ? status(404)() : org), sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'pr2', site: 'alpha' });
      const rows = [...el.shadowRoot.querySelectorAll('.config-table tbody tr')];
      expect(rows).to.have.length(2);
      expect(rows[0].querySelector('nx-pills').items[0].label).to.equal('Inherited from org');

      buttonIn(rows[0], 'Override').click();
      await el.updateComplete;
      expect(dialogInput('title').value).to.equal('Rollout');
      await type('ref', 'uat');
      await click('nx-dialog .nx-form-btn-primary');
      const first = q('.config-table tbody tr');
      expect(!!first.querySelector('nx-pills.config-pill-override')).to.equal(true);

      await click('.config-savebar .nx-form-btn-primary');
      await waitUntil(() => !el._busy, el);
      expect(puts[0].site).to.equal('alpha');
      expect(puts[0].body.prepare.data).to.deep.equal([{ ...ROLLOUT, ref: 'uat' }]);
    });

    it('filters rows as you type, and clears the search on another section', async () => {
      const SEND = { title: 'Send to Adobe Target' };
      mockFetch({ configFor: () => multi('prepare', [ROLLOUT, SEND]), sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'pr8' });
      const names = () => [...el.shadowRoot.querySelectorAll('.config-table tbody th')].map((t) => t.textContent.trim());
      const search = q('nx-search.config-search');
      expect(search.getAttribute('placeholder')).to.equal('Search menu items');
      search.value = 'target';
      search.dispatchEvent(new InputEvent('input'));
      await el.updateComplete;
      expect(names()).to.deep.equal(['Send to Adobe Target']);
      q('.config-tabs-secondary').dispatchEvent(new CustomEvent('change', { detail: { value: 'plugins' } }));
      await el.updateComplete;
      expect(el._query).to.equal('');
    });

    it('clears the search when an edited row no longer matches it', async () => {
      const SEND = { title: 'Send to Adobe Target', path: 'https://da.live/nx/public/plugins/send.html' };
      mockFetch({ configFor: () => multi('prepare', [ROLLOUT, SEND]), sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'pr10' });
      const names = () => [...el.shadowRoot.querySelectorAll('.config-table tbody th')].map((t) => t.textContent.trim());
      const search = q('nx-search.config-search');
      const find = async (text) => {
        search.value = text;
        search.dispatchEvent(new InputEvent('input'));
        await el.updateComplete;
      };
      const rename = async (title) => {
        buttonIn(q('.config-table tbody tr'), 'Edit').click();
        await el.updateComplete;
        await type('title', title);
        await click('nx-dialog .nx-form-btn-primary');
      };
      await find('target');
      await rename('Send to Target');
      expect([el._query, names()]).to.deep.equal(['target', ['Send to Target']]);
      await rename('Publish');
      expect([el._query, names()]).to.deep.equal(['', ['Rollout', 'Publish']]);
    });

    it('asks before deleting a row, and keeps it on Cancel', async () => {
      mockFetch({ configFor: () => multi('prepare', [ROLLOUT]), sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'pr9' });
      const row = q('.config-table tbody tr');
      expect([buttonIn(row, 'Edit').getAttribute('aria-label'), buttonIn(row, 'Delete').getAttribute('aria-label')])
        .to.deep.equal(['Edit Rollout', 'Delete Rollout']);
      buttonIn(row, 'Delete').click();
      await waitUntil(() => !!confirmDialog(), el);
      expect(confirmDialog().title).to.equal('Delete menu item');
      expect(confirmDialog().textContent.replace(/\s+/g, ' ').trim())
        .to.equal('Are you sure you want to delete the Rollout menu item?');
      confirmDialog().dispatchEvent(new Event('close'));
      await el.updateComplete;
      expect([has('da-confirm-dialog'), el.shadowRoot.querySelectorAll('.config-table tbody tr').length])
        .to.deep.equal([false, 1]);
    });

    it('edits and removes own rows, and discards pending changes', async () => {
      mockFetch({ configFor: () => multi('prepare', [ROLLOUT]), sitesFor: () => [{ name: 'alpha' }] });
      await open({ org: 'pr3' });
      buttonIn(q('.config-table tbody tr'), 'Edit').click();
      await el.updateComplete;
      await type('title', 'Rollout 2');
      await click('nx-dialog .nx-form-btn-primary');
      expect(q('.config-table tbody th').textContent).to.include('Rollout 2');

      await deleteRow(q('.config-table tbody tr'));
      await el.updateComplete;
      expect(has('.config-table tbody tr')).to.equal(false);

      await click('.config-savebar .nx-form-btn-secondary');
      expect(q('.config-table tbody th').textContent).to.include('Rollout');
      expect(has('.config-savebar')).to.equal(false);
    });

    // `server` is what the next read returns; tests change it after opening, as if someone else
    // saved the list in between.
    describe('when someone else saved the list while it was open', () => {
      const TARGET = { title: 'Send to Adobe Target', path: 'https://da.live/nx/public/plugins/target.html' };
      const PUBLISH = { title: 'Publish', path: 'https://da.live/nx/public/plugins/publish.html' };
      const CONFLICT = 'Someone else changed this list. Reload to see their changes.';
      let server;
      const serve = () => mockFetch({ configFor: () => server, sitesFor: () => [{ name: 'alpha' }] });
      const save = async () => {
        await click('.config-savebar .nx-form-btn-primary');
        await waitUntil(() => !el._busy, el);
      };
      const titles = () => [...el.shadowRoot.querySelectorAll('.config-table tbody th')].map((t) => t.textContent.trim());

      it('keeps their new row and adds this one', async () => {
        server = multi('prepare', [ROLLOUT]);
        const puts = serve();
        await open({ org: 'pr11' });
        await click('.config-row-buttons .config-add-btn');
        await type('title', PUBLISH.title);
        await type('path', PUBLISH.path);
        await click('nx-dialog .nx-form-btn-primary');
        server = multi('prepare', [ROLLOUT, TARGET]);
        await save();
        expect(puts.map((p) => p.body.prepare.data)).to.deep.equal([[ROLLOUT, TARGET, PUBLISH]]);
        expect([titles(), has('.config-savebar')]).to.deep.equal([['Rollout', 'Send to Adobe Target', 'Publish'], false]);
      });

      it('keeps their edit to another row when deleting one here', async () => {
        server = multi('prepare', [ROLLOUT, TARGET]);
        const puts = serve();
        await open({ org: 'pr12' });
        await deleteRow(q('.config-table tbody tr'));
        await el.updateComplete;
        const renamedTarget = { ...TARGET, path: 'https://da.live/nx/public/plugins/target2.html' };
        server = multi('prepare', [ROLLOUT, renamedTarget]);
        await save();
        expect(puts.map((p) => p.body.prepare.data)).to.deep.equal([[renamedTarget]]);
      });

      it('saves nothing, keeps the edits and explains, when they changed the same row', async () => {
        server = multi('prepare', [ROLLOUT]);
        const puts = serve();
        window.daTestToasts.length = 0;
        await open({ org: 'pr13' });
        buttonIn(q('.config-table tbody tr'), 'Edit').click();
        await el.updateComplete;
        await type('path', 'https://da.live/nx/public/plugins/mine.html');
        await click('nx-dialog .nx-form-btn-primary');
        server = multi('prepare', [{ ...ROLLOUT, path: 'https://da.live/nx/public/plugins/theirs.html' }]);
        await save();
        expect(puts).to.have.length(0);
        expect(window.daTestToasts.map((t) => [t.text, t.variant])).to.deep.equal([[CONFLICT, 'error']]);
        expect([has('.config-savebar'), el._rows[0].path, el._readOnly])
          .to.deep.equal([true, 'https://da.live/nx/public/plugins/mine.html', false]);
      });

      it('saves nothing when this side deleted a row they changed', async () => {
        server = multi('prepare', [ROLLOUT, TARGET]);
        const puts = serve();
        window.daTestToasts.length = 0;
        await open({ org: 'pr14' });
        await deleteRow(q('.config-table tbody tr'));
        await el.updateComplete;
        server = multi('prepare', [{ ...ROLLOUT, title: 'Rollout', experience: 'window' }, TARGET]);
        await save();
        expect([puts.length, window.daTestToasts.map((t) => t.text), has('.config-savebar')])
          .to.deep.equal([0, [CONFLICT], true]);
      });
    });
  });

  describe('Apps panel', () => {
    it('lists only the site apps, without org inheritance, and saves the apps sheet', async () => {
      const SEARCH = { title: 'Search', path: 'https://da.live/app/o/s/tools/search' };
      const puts = mockFetch({
        configFor: (o, s) => (s ? multi('apps', [SEARCH]) : multi('apps', [{ title: 'Org app', path: '/x' }])),
        sitesFor: () => [{ name: 'alpha' }],
      });
      el.org = 'ap1';
      el.site = 'alpha';
      el._sectionId = 'apps';
      await ready();
      const rows = [...el.shadowRoot.querySelectorAll('.config-table tbody tr')];
      expect(rows).to.have.length(1);
      expect(rows[0].textContent).to.include('Search');
      expect(el.shadowRoot.textContent).to.not.include('inherited');

      buttonIn(rows[0], 'Edit').click();
      await el.updateComplete;
      expect(q('nx-dialog [id="config-description"]').tagName).to.equal('TEXTAREA');
      q('nx-dialog .nx-form-btn-secondary').click();
      await el.updateComplete;

      await deleteRow(rows[0]);
      await el.updateComplete;
      q('.config-savebar .nx-form-btn-primary').click();
      await waitUntil(() => !el._busy, el);
      expect(puts[0].body.apps.data).to.deep.equal([]);
    });
  });

  describe('Plugins panel', () => {
    it('keeps the plugin draft open when the Opens in picker closes, until Add is clicked', async () => {
      mockFetch({ sitesFor: () => [{ name: 'alpha' }] });
      el.org = 'plpick';
      el._sectionId = 'plugins';
      await ready();
      buttonIn(q('.config-row-buttons'), 'Add plugin').click();
      await el.updateComplete;
      const type = (key, value) => {
        const input = q(`#config-${key}`);
        input.value = value;
        input.dispatchEvent(new Event('input'));
      };
      type('title', 'Hero PZN Version Creator');
      type('path', '/tools/pzn-builder/pzn-builder.html');
      await el.updateComplete;
      const picker = q('#config-experience');
      const popover = document.createElement('div');
      picker.attachShadow({ mode: 'open' }).append(popover);
      // The shared picker closes its nested popover before emitting the selection change.
      popover.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }));
      await el.updateComplete;
      expect(has('nx-dialog.config-row-dialog')).to.equal(true);
      expect(q('#config-title').value).to.equal('Hero PZN Version Creator');
      expect(q('#config-path').value).to.equal('/tools/pzn-builder/pzn-builder.html');
      picker.dispatchEvent(new CustomEvent('change', { detail: { value: 'fullsize-dialog' }, bubbles: true, composed: true }));
      await el.updateComplete;
      expect(has('nx-dialog.config-row-dialog')).to.equal(true);
      expect(el._draft.row.experience).to.equal('fullsize-dialog');
      expect(has('.config-savebar')).to.equal(false);
      q('nx-dialog .nx-form-btn-primary').click();
      await el.updateComplete;
      expect(has('nx-dialog.config-row-dialog')).to.equal(false);
      expect(q('.config-table tbody').textContent).to.include('Hero PZN Version Creator');
      expect(q('.config-table tbody').textContent).to.include('Full-size dialog');
      expect(has('.config-savebar')).to.equal(true);
    });

    it('still cancels the plugin draft on the dialog own close event or Cancel button', async () => {
      mockFetch({ sitesFor: () => [{ name: 'alpha' }] });
      el.org = 'plcancel';
      el._sectionId = 'plugins';
      await ready();
      buttonIn(q('.config-row-buttons'), 'Add plugin').click();
      await el.updateComplete;
      q('nx-dialog').close();
      await el.updateComplete;
      expect(has('nx-dialog')).to.equal(false);
      expect(el._draft).to.equal(null);
      buttonIn(q('.config-row-buttons'), 'Add plugin').click();
      await el.updateComplete;
      q('nx-dialog .nx-form-btn-secondary').click();
      await el.updateComplete;
      expect(has('nx-dialog')).to.equal(false);
      expect(el._draft).to.equal(null);
      expect(has('.config-savebar')).to.equal(false);
    });

    it('edits plugin rows and saves them without touching the library entries', async () => {
      const BLOCKS = { title: 'Blocks', path: 'https://x.com/blocks.json' };
      const TOOL = { title: 'Tool', path: '/tools/tool.html' };
      const puts = mockFetch({ configFor: () => multi('library', [BLOCKS, TOOL]), sitesFor: () => [{ name: 'alpha' }] });
      el.org = 'pl1';
      el._sectionId = 'plugins';
      await ready();
      const rows = [...el.shadowRoot.querySelectorAll('.config-table tbody tr')];
      expect(rows.map((r) => r.querySelector('th').textContent.trim())).to.deep.equal(['Tool']);

      await deleteRow(rows[0]);
      await el.updateComplete;
      q('.config-savebar .nx-form-btn-primary').click();
      await waitUntil(() => !el._busy, el);
      expect(puts[0].body.library.data).to.deep.equal([BLOCKS]);
    });
  });

  describe('Library panels', () => {
    const libraryConfig = (rows) => multi('library', rows);
    const openSection = async (sectionId, org) => {
      el.org = org;
      el.site = 'alpha';
      el._sectionId = sectionId;
      await ready();
      await waitUntil(() => el._file && el._file.status !== 'loading', el);
    };

    it('does not announce read-only access while file permissions are loading', async () => {
      let finish;
      mockFetch({
        sitesFor: () => [{ name: 'alpha' }],
        sourceFor: () => new Promise((resolve) => {
          finish = () => resolve(kv([]));
        }),
      });
      el.org = 'pendingfile';
      el.site = 'alpha';
      el._sectionId = 'icons';
      await ready();
      await waitUntil(() => !!finish, el);
      expect(el._file.status).to.equal('loading');
      const notice = el.shadowRoot.textContent;
      // Discovery and the permission check both read the file.
      const { fetch } = window;
      window.fetch = async (url, opts) => (String(url).includes('/source/')
        ? new Response(JSON.stringify(kv([])), { headers: { 'x-da-actions': 'read,write' } })
        : fetch(url, opts));
      finish();
      await waitUntil(() => el._file?.status === 'ok', el);
      expect(notice).to.include('Loading icons');
      expect(notice).not.to.include(SHELL.readOnly);
    });

    it('explains why a config reader cannot set up a missing library', async () => {
      mockFetch({
        sitesFor: () => [{ name: 'alpha' }],
        actions: () => 'read',
      });
      await openSection('templates', 'setupexplanation');
      expect(q('.config-setup button').disabled).to.equal(true);
      expect(q('.config-setup').textContent).to.include('site configuration write access');
      expect(el.shadowRoot.textContent).not.to.include(SHELL.readOnly);
    });

    it('keeps the newly shown list when an earlier save finishes after navigating away', async () => {
      const BLOCKS = kv([{ name: 'Cards', path: '/library/blocks/cards' }]);
      const TEMPLATES = kv([{ key: 'Article', value: '/library/templates/article' }]);
      let finishSave;
      mockFetch({
        configFor: (o, s) => (s ? libraryConfig([
          { title: 'Blocks', path: '/library/blocks.json' },
          { title: 'Templates', path: '/library/templates.json' },
        ]) : ORG_CONFIG),
        sitesFor: () => [{ name: 'alpha' }],
        sourceFor: (o, s, path) => (path === '/library/blocks.json' ? BLOCKS : TEMPLATES),
        putFor: () => new Promise((resolve) => { finishSave = () => resolve(new Response('', { status: 200 })); }),
      });
      await openSection('blocks', 'lb9');
      await deleteRow(q('.config-table tbody tr'));
      await el.updateComplete;
      q('.config-savebar .nx-form-btn-primary').click();
      await waitUntil(() => !!finishSave, el);

      // Navigate while the Blocks save is still in flight, and start editing Templates.
      el._sectionId = 'templates';
      el._clearEdits();
      await waitUntil(() => el._file?.path === '/library/templates.json' && el._file.status === 'ok', el);
      el._rows = [];
      finishSave();
      await waitUntil(() => !el._busy, el);

      expect([el._file.path, el._file.json]).to.deep.equal(['/library/templates.json', TEMPLATES]);
      expect(el._rows).to.deep.equal([]);
    });

    it('sets up an unregistered library and then lists its items', async () => {
      let registered = false;
      const puts = mockFetch({
        configFor: (o, s) => (s && registered ? libraryConfig([{ title: 'Templates', path: '/docs/library/templates.json' }]) : ORG_CONFIG),
        sitesFor: () => [{ name: 'alpha' }],
        sourceFor: () => (puts.length ? kv([]) : status(404)()),
        putFor: () => {
          if (puts.length === 2) registered = true;
          return new Response('', { status: 200 });
        },
      });
      await openSection('templates', 'lb1');
      expect(has('.config-setup')).to.equal(true);
      q('.config-setup .nx-form-btn-primary').click();
      await waitUntil(() => el._file?.status === 'ok', el);
      expect(puts.map((p) => p.path ?? 'config')).to.deep.equal(['/docs/library/templates.json', 'config']);
      expect(el.shadowRoot.textContent).to.include('No templates yet');
      expect(el.shadowRoot.textContent).to.include('previewed and published');
    });

    it('loads and saves existing placeholders without registering the library or losing other sheets', async () => {
      const original = { Key: 'read-more', Text: 'Read more' };
      const file = {
        default: { data: [original] },
        fr: { data: [{ Key: 'read-more', Text: 'Lire la suite' }] },
        ':names': ['default', 'fr'],
        ':type': 'multi-sheet',
      };
      const puts = mockFetch({
        sitesFor: () => [{ name: 'alpha' }],
        sourceFor: () => file,
      });
      await openSection('placeholders', 'lbph');
      expect(has('.config-setup')).to.equal(false);
      expect(q('.config-table tbody').textContent).to.include('Read more');
      expect(puts.length).to.equal(0);
      expect(q('.config-library-notice button').disabled).to.equal(false);
      el._onRowEdit(0);
      el._onDraftChange('Text', 'Continue reading');
      el._onDraftApply();
      await el.updateComplete;
      expect(q('.config-library-notice button').disabled).to.equal(true);
      q('.config-savebar .nx-form-btn-primary').click();
      await waitUntil(() => !el._busy, el);
      expect(puts.map((p) => p.path ?? 'config')).to.deep.equal(['/placeholders.json']);
      expect(puts[0].body.default.data).to.deep.equal([{ ...original, Text: 'Continue reading' }]);
      expect(puts[0].body.fr).to.deep.equal(file.fr);
      expect(q('.config-library-notice button').disabled).to.equal(false);
    });

    it('keeps the registration action beside the notice on desktop and within it on narrow screens', async () => {
      mockFetch({
        sitesFor: () => [{ name: 'alpha' }],
        sourceFor: () => kv([{ Key: 'read-more', Text: 'Read more' }]),
      });
      await openSection('placeholders', 'lbwidth');
      const response = await savedFetch('/blocks/config/da-config/da-config.css');
      const style = new CSSStyleSheet();
      style.replaceSync(await response.text());
      el.shadowRoot.adoptedStyleSheets = [...el.shadowRoot.adoptedStyleSheets, style];
      el.style.width = '960px';
      const notice = q('.config-library-notice');
      const text = q('.config-library-notice-text');
      const button = notice.querySelector('button');
      let bounds = notice.getBoundingClientRect();
      let action = button.getBoundingClientRect();
      expect(action.left).to.be.at.least(text.getBoundingClientRect().right);
      expect(action.right).to.be.at.most(bounds.right);
      expect(bounds.bottom).to.be.at.most(q('.config-row-buttons').getBoundingClientRect().top);
      el.style.width = '320px';
      bounds = notice.getBoundingClientRect();
      action = button.getBoundingClientRect();
      expect(action.left).to.be.at.least(bounds.left);
      expect(action.right).to.be.at.most(bounds.right);
      expect(action.bottom).to.be.at.most(bounds.bottom);
    });

    [
      { id: 'blocks', row: { name: 'Cards', path: '/library/blocks/cards' }, name: 'Cards' },
      { id: 'templates', row: { key: 'Article', value: '/library/templates/article' }, name: 'Article' },
      { id: 'icons', row: { key: 'adobe', value: 'Adobe logo' }, name: 'adobe' },
    ].forEach(({ id, row, name }) => {
      it(`shows discovered ${id} and registers the displayed fallback file on request`, async () => {
        const title = id[0].toUpperCase() + id.slice(1);
        const primary = `/docs/library/${id}.json`;
        const fallback = `/library/${id}.json`;
        let primaryExists = false;
        let registered = false;
        const puts = mockFetch({
          configFor: (o, s) => (s && registered
            ? libraryConfig([{ title, path: fallback }]) : ORG_CONFIG),
          sitesFor: () => [{ name: 'alpha' }],
          sourceFor: (o, s, path) => {
            if (path === primary && !primaryExists) return status(404)();
            return kv([row]);
          },
          putFor: () => {
            registered = true;
            return new Response('', { status: 200 });
          },
        });
        await openSection(id, `lb${id.slice(0, 4)}`);
        expect(has('.config-setup')).to.equal(false);
        expect(q('.config-table tbody').textContent).to.include(name);
        const notice = q('.config-library-notice');
        expect(notice.textContent).to.include(fallback);
        expect(notice.querySelector('.nx-form-btn-primary').textContent.trim()).to.equal('Add to library');
        expect(has('.config-info button')).to.equal(false);
        expect(notice.nextElementSibling.classList.contains('config-row-buttons')).to.equal(true);
        expect(puts.length).to.equal(0);
        primaryExists = true;
        notice.querySelector('button').click();
        await waitUntil(() => el._file?.registered === fallback, el);
        expect(puts.map((p) => p.path ?? 'config')).to.deep.equal(['config']);
        expect(puts[0].body.library.data).to.deep.equal([{ title, path: fallback }]);
        expect(q('.config-table tbody').textContent).to.include(name);
        expect(has('.config-library-notice')).to.equal(false);
      });
    });

    it('registers discovered placeholders only when explicitly requested, without rewriting the file', async () => {
      let registered = false;
      const file = kv([{ Key: 'read-more', Text: 'Read more' }]);
      const puts = mockFetch({
        configFor: (o, s) => (s && registered
          ? libraryConfig([{ title: 'Placeholders', path: '/placeholders.json' }]) : ORG_CONFIG),
        sitesFor: () => [{ name: 'alpha' }],
        sourceFor: () => file,
        putFor: () => {
          registered = true;
          return new Response('', { status: 200 });
        },
      });
      await openSection('placeholders', 'lbreg');
      expect(puts.length).to.equal(0);
      q('.config-library-notice button').click();
      await waitUntil(() => el._file?.registered === '/placeholders.json', el);
      expect(puts.map((p) => p.path ?? 'config')).to.deep.equal(['config']);
      expect(puts[0].body.library.data).to.deep.equal([{ title: 'Placeholders', path: '/placeholders.json' }]);
      expect(q('.config-table tbody').textContent).to.include('Read more');
      expect(has('.config-library-notice')).to.equal(false);
    });

    it('edits the first sheet of the file and keeps the other sheets', async () => {
      const CARDS = { name: 'Cards', path: 'https://content.da.live/lb2/alpha/library/blocks/cards' };
      const file = { blocks: { data: [CARDS] }, options: { data: [{ key: 'x' }] }, ':names': ['blocks', 'options'], ':type': 'multi-sheet' };
      const puts = mockFetch({
        configFor: (o, s) => (s ? libraryConfig([{ title: 'Blocks', path: 'https://content.da.live/lb2/alpha/library/blocks.json' }]) : ORG_CONFIG),
        sitesFor: () => [{ name: 'alpha' }],
        sourceFor: () => file,
      });
      await openSection('blocks', 'lb2');
      expect(el.shadowRoot.textContent).to.not.include('previewed and published');
      const row = q('.config-table tbody tr');
      expect(row.textContent).to.include('Cards');
      await deleteRow(row);
      await el.updateComplete;
      q('.config-savebar .nx-form-btn-primary').click();
      await waitUntil(() => !el._busy, el);
      expect(puts[0].path).to.equal('/library/blocks.json');
      expect(puts[0].body.blocks.data).to.deep.equal([]);
      expect(puts[0].body.options.data).to.deep.equal([{ key: 'x' }]);
    });

    it('merges a library list file with rows someone else saved, or refuses on a conflict', async () => {
      const CARDS = { name: 'Cards', path: '/library/blocks/cards' };
      const HERO = { name: 'Hero', path: '/library/blocks/hero' };
      let current = kv([CARDS]);
      const puts = mockFetch({
        configFor: (o, s) => (s ? libraryConfig([{ title: 'Blocks', path: '/library/blocks.json' }]) : ORG_CONFIG),
        sitesFor: () => [{ name: 'alpha' }],
        sourceFor: () => current,
      });
      window.daTestToasts.length = 0;
      await openSection('blocks', 'lb10');
      await deleteRow(q('.config-table tbody tr'));
      await el.updateComplete;
      current = kv([CARDS, HERO]);
      q('.config-savebar .nx-form-btn-primary').click();
      await waitUntil(() => !el._busy, el);
      expect(puts.map((p) => [p.path, p.body.data])).to.deep.equal([['/library/blocks.json', [HERO]]]);
      expect(el._file.json.data).to.deep.equal([HERO]);

      // Now delete Hero here while someone else changes it.
      current = kv([HERO]);
      await deleteRow(q('.config-table tbody tr'));
      await el.updateComplete;
      current = kv([{ ...HERO, path: '/library/blocks/hero-v2' }]);
      q('.config-savebar .nx-form-btn-primary').click();
      await waitUntil(() => !el._busy, el);
      expect([puts.length, window.daTestToasts.map((t) => t.text).pop(), has('.config-savebar')])
        .to.deep.equal([1, 'Someone else changed this list. Reload to see their changes.', true]);
    });

    it('imports blocks from pages through the dialog and reloads the list', async () => {
      const PAGE = '<body><main><div><div class="hero"><div><div><h1>Hi</h1></div></div></div></div></main></body>';
      let saved = null;
      const puts = mockFetch({
        configFor: (o, s) => (s ? libraryConfig([{ title: 'Blocks', path: '/library/blocks.json' }]) : ORG_CONFIG),
        sitesFor: () => [{ name: 'alpha' }],
        sourceFor: (o, s, path) => {
          if (path === '/index.html') return new Response(PAGE);
          return saved ?? kv([]);
        },
        putFor: () => {
          const last = puts.at(-1);
          if (last.path === '/library/blocks.json') saved = last.body;
          return new Response('', { status: 200 });
        },
      });
      await openSection('blocks', 'lb5');
      buttonIn(q('.config-row-buttons'), 'Import blocks').click();
      await waitUntil(() => has('da-config-blocks-import'), el);
      const dialog = q('da-config-blocks-import');
      const inDialog = (sel) => dialog.querySelector(sel);
      const action = (text) => [...dialog.querySelectorAll('[slot="actions"]')].find((b) => b.textContent.trim().startsWith(text));

      inDialog('nx-segmented-btn').dispatchEvent(new CustomEvent('change', { detail: { value: 'pages' } }));
      await dialog.updateComplete;
      const pages = inDialog('textarea');
      pages.value = '/index';
      pages.dispatchEvent(new Event('input'));
      action('Find blocks').click();
      await waitUntil(() => dialog._step === 'select', dialog);
      expect([...dialog.querySelectorAll('.config-import-list li')].map((li) => li.textContent.trim())).to.deep.equal(['hero']);

      action('Import 1').click();
      await waitUntil(() => dialog._step === 'done', dialog);
      expect(puts.map((p) => p.path)).to.deep.equal(['/library/blocks/hero.html', '/library/blocks.json']);
      expect(puts[0].body).to.include('<h1>Hi</h1>');

      action('Done').click();
      await waitUntil(() => el._file?.status === 'ok' && !has('da-config-blocks-import'), el);
      expect(q('.config-table tbody tr').textContent).to.include('Hero');
    });

    it('disables the import while the list has unsaved changes', async () => {
      mockFetch({
        configFor: (o, s) => (s ? libraryConfig([{ title: 'Blocks', path: '/library/blocks.json' }]) : ORG_CONFIG),
        sitesFor: () => [{ name: 'alpha' }],
        sourceFor: () => kv([{ name: 'Hero', path: '/library/blocks/hero' }]),
      });
      await openSection('blocks', 'lb6');
      expect(buttonIn(q('.config-row-buttons'), 'Import blocks').disabled).to.equal(false);
      await deleteRow(q('.config-table tbody tr'));
      await el.updateComplete;
      expect(buttonIn(q('.config-row-buttons'), 'Import blocks').disabled).to.equal(true);
    });

    it('offers setup when only the org registers the library', async () => {
      mockFetch({
        configFor: (o, s) => (s ? ORG_CONFIG : libraryConfig([{ title: 'Blocks', path: '/docs/library/blocks.json' }])),
        sitesFor: () => [{ name: 'alpha' }],
      });
      await openSection('blocks', 'lb7');
      expect(has('.config-setup')).to.equal(true);
    });

    it('says when the registered file was not found', async () => {
      mockFetch({
        configFor: (o, s) => (s ? libraryConfig([{ title: 'Blocks', path: '/docs/library/blocks.json' }]) : ORG_CONFIG),
        sitesFor: () => [{ name: 'alpha' }],
      });
      await openSection('blocks', 'lb4');
      expect(el.shadowRoot.textContent).to.include("doesn't exist yet");
      expect(has('a.config-sheet-link')).to.equal(false);
    });

    it('explains sources that are not files of this site', async () => {
      mockFetch({
        configFor: (o, s) => (s ? libraryConfig([{ title: 'Icons', path: 'https://example.com/icons.json' }]) : ORG_CONFIG),
        sitesFor: () => [{ name: 'alpha' }],
      });
      await openSection('icons', 'lb3');
      expect(el.shadowRoot.textContent).to.include("isn't a file of this site");
      expect(has('.config-table')).to.equal(false);
    });
  });

  describe('Translation panel', () => {
    const TRANSLATE = {
      config: { data: [{ key: 'translation.service.name', value: 'Smartling' }, { key: 'translation.service.prod.origin', value: 'https://translate.da.live/smartling' }] },
      languages: { data: [{ name: 'English', code: 'en', location: '/en' }] },
      ':names': ['config', 'languages'],
      ':version': 3,
      ':type': 'multi-sheet',
    };
    const open = async (org, sourceFor) => {
      const puts = mockFetch({ sitesFor: () => [{ name: 'alpha' }], sourceFor });
      el.org = org;
      el.site = 'alpha';
      el._sectionId = 'translation';
      await ready();
      await waitUntil(() => el._file && el._file.status !== 'loading', el);
      return puts;
    };
    const showPart = async (value) => {
      q('.config-parts nx-picker').dispatchEvent(new CustomEvent('change', { detail: { value } }));
      await el.updateComplete;
    };

    it('reads the site translate sheet and saves settings into its config tab', async () => {
      const puts = await open('tr1', (o, s, path) => (path === '/.da/translate.json' ? TRANSLATE : status(404)()));
      const link = q('.config-panel-heading a.config-sheet-link');
      expect([link.textContent.trim(), link.getAttribute('href')]).to.deep.equal(['Open sheet', '/sheet#/tr1/alpha/.da/translate']);
      expect(q('[id="config-translation.service.name"]').value).to.equal('Smartling');
      el._onEdit('source.language', 'English');
      await el.updateComplete;
      q('.config-savebar .nx-form-btn-primary').click();
      await waitUntil(() => !el._busy, el);
      expect(puts[0].path).to.equal('/.da/translate.json');
      expect(puts[0].body.config.data.map((r) => r.key)).to.deep.equal([
        'translation.service.name', 'translation.service.prod.origin', 'source.language',
      ]);
      expect(puts[0].body.languages.data).to.deep.equal(TRANSLATE.languages.data);
    });

    it('shows and keeps a service the picker does not offer', async () => {
      const custom = {
        ...TRANSLATE,
        config: { data: [{ key: 'translation.service.name', value: 'Acme MT' }] },
      };
      const puts = await open('tr5', (o, s, path) => (path === '/.da/translate.json' ? custom : status(404)()));
      const picker = q('[id="config-translation.service.name"]');
      expect([picker.value, picker.items.at(-1)]).to.deep.equal(['Acme MT', { value: 'Acme MT', label: 'Acme MT' }]);
      el._onEdit('source.language', 'English');
      await el.updateComplete;
      q('.config-savebar .nx-form-btn-primary').click();
      await waitUntil(() => !el._busy, el);
      expect(puts[0].body.config.data[0]).to.deep.equal({ key: 'translation.service.name', value: 'Acme MT' });
    });

    it('switches parts and lists each tab', async () => {
      await open('tr2', () => TRANSLATE);
      await showPart('options');
      expect(q('.config-table tbody tr').textContent).to.include('translation.service.prod.origin');
      expect(el.shadowRoot.querySelectorAll('.config-table tbody tr').length).to.equal(1);
      await showPart('languages');
      expect(q('.config-table tbody tr').textContent).to.include('English');
      await showPart('dnt');
      expect(el.shadowRoot.textContent).to.include('No exclusions yet');
      expect(q('.config-parts nx-picker').items.every((item) => item.label)).to.equal(true);
    });

    it('starts empty when the sheet does not exist and creates it on save', async () => {
      const puts = await open('tr3', () => status(404)());
      expect(el.shadowRoot.textContent).to.include("doesn't exist yet");
      await showPart('dnt-content-rules');
      el._rows = [{ content: 'Acme' }];
      await el.updateComplete;
      q('.config-savebar .nx-form-btn-primary').click();
      await waitUntil(() => !el._busy, el);
      expect(puts[0].body['dnt-content-rules'].data).to.deep.equal([{ content: 'Acme' }]);
      expect(el._file.missing).to.equal(false);
    });

    it('asks before leaving a part with unsaved changes', async () => {
      await open('tr4', () => TRANSLATE);
      el._onEdit('source.language', 'English');
      await el.updateComplete;
      await showPart('languages');
      expect(el._ctx.part.id).to.equal('settings');
      expect(!!el._confirm).to.equal(true);
    });
  });
});
