import { expect } from '@esm-bundle/chai';

const { setNx } = await import('../../../../scripts/utils.js');
setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { loadOrgConfig, mutatePermissions } = await import('../../../../blocks/permissions/da-permissions/da-permissions.js');

const CONFIG_BODY = {
  ':names': ['permissions'],
  ':version': 3,
  permissions: {
    total: 1,
    limit: 1,
    data: [{ path: 'CONFIG', groups: 'admin@example.com', actions: 'write' }],
  },
};

const NO_SHEET_BODY = {
  ':names': ['data'],
  data: { total: 0, limit: 0, data: [] },
};

const toResponse = (value) => (value instanceof Response
  ? value
  : new Response(JSON.stringify(value), { status: 200 }));

function mockFetch({ configFor, sitesFor = () => [], putFor = null, actions = 'read,write' }) {
  const putCalls = [];
  const pending = [];
  window.fetch = async (url, opts = {}) => {
    const href = String(url);
    // isHlx6's upgrade-status probe — answer plain (no upgrade header) so
    // `source.list` falls through to the legacy list endpoint below.
    if (href.includes('/ping/')) return new Response('', { status: 200 });
    if (opts.method === 'PUT') {
      putCalls.push({ url: href, opts });
      if (putFor) return putFor();
      return new Promise((resolve) => { pending.push(resolve); });
    }
    if (href.includes('/list/')) {
      const org = href.split('/list/')[1].split('/')[0];
      return toResponse(await sitesFor(org));
    }
    const match = href.match(/\/config\/([^/]+)/);
    const response = toResponse(await configFor(match ? match[1] : null));
    if (!response.headers.has('x-da-actions')) response.headers.set('x-da-actions', `/x=${actions}`);
    return response;
  };
  return {
    putCalls,
    resolvePut(status = 200) {
      const resolve = pending.shift();
      resolve(new Response('', { status }));
    },
  };
}

// Polls until `predicate` holds; with `el`, also flushes its render each round and once after.
async function waitUntil(predicate, el = null) {
  for (let i = 0; i < 50 && !predicate(); i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    // eslint-disable-next-line no-await-in-loop
    await el?.updateComplete;
  }
  await el?.updateComplete;
}

async function mount(org, site = null) {
  const el = document.createElement('da-permissions');
  el.org = org;
  el.site = site;
  document.body.append(el);
  await el.updateComplete;
  await waitUntil(() => el._status !== 'loading', el);
  return el;
}

let savedFetch;

beforeEach(() => {
  savedFetch = window.fetch;
  window.daTestToasts = [];
});

afterEach(() => {
  window.fetch = savedFetch;
  document.querySelectorAll('da-permissions').forEach((el) => el.remove());
});

const SITE_ONE_CHAR_BODY = {
  ':names': ['permissions'],
  permissions: {
    total: 1,
    limit: 1,
    data: [{ path: '/mysite/ + **', groups: 'a@x.com', actions: 'write' }],
  },
};

const SITE_S_CONFIG_BODY = {
  ':names': ['permissions'],
  ':version': 3,
  permissions: {
    total: 1,
    limit: 1,
    data: [{ path: '/s/ + **', groups: 'a@x.com', actions: 'write' }],
  },
};

describe('da-permissions', () => {
  it('403 -> explains that read access is required', async () => {
    window.fetch = async () => new Response('', { status: 403 });
    const el = await mount('myorg');
    expect(el.shadowRoot.textContent).to.contain("You don't have read access to this org's permissions configuration.");
  });

  it('500 -> "Could not load permissions (500)."', async () => {
    window.fetch = async () => new Response('', { status: 500 });
    const el = await mount('myorg');
    expect(el.shadowRoot.textContent).to.contain('Could not load permissions (500).');
  });

  it('no permissions sheet -> the no-sheet copy, a link to /config#/myorg/, and no card "+" buttons', async () => {
    window.fetch = async () => new Response(JSON.stringify(NO_SHEET_BODY), { status: 200 });
    const el = await mount('myorg');
    expect(el.shadowRoot.textContent).to.contain('This org has no permissions sheet yet');
    const link = el.shadowRoot.querySelector('a[href="/config#/myorg/"]');
    expect(link).to.not.equal(null);
    expect(el.shadowRoot.querySelector('da-permissions-cards')).to.equal(null);
  });

  it('ok -> renders cards with slots from buildSlots, and the picker items include site names', async () => {
    mockFetch({ configFor: () => CONFIG_BODY, sitesFor: () => [{ name: 'site1' }, { name: 'site2' }] });
    const el = await mount('myorg');

    const cards = el.shadowRoot.querySelector('da-permissions-cards');
    expect(cards).to.not.equal(null);
    expect(cards.slots.some((s) => s.path === 'CONFIG')).to.be.true;
    expect(cards.scopeName).to.equal('myorg');
    expect(cards.canAdd).to.equal(false);

    const picker = el.shadowRoot.querySelector('nx-picker');
    const labels = picker.items.filter((i) => !i.divider).map((i) => i.label);
    expect(labels).to.include('site1');
    expect(labels).to.include('site2');
    expect(picker.items[0]).to.deep.equal({ value: '', label: 'Org Permissions' });
    expect(!!el.shadowRoot.querySelector('nx-breadcrumb')).to.equal(false);
  });

  it('renders permissions loaded with numeric direct and inherited comments', async () => {
    mockFetch({
      configFor: () => ({
        permissions: {
          data: [
            { path: 'CONFIG', groups: 'org@example.com', actions: 'read', comments: 0 },
            { path: '/s/CONFIG', groups: 'site@example.com', actions: 'read', comments: 12345 },
          ],
        },
      }),
    });
    const el = await mount('myorg', 's');
    const cards = el.shadowRoot.querySelector('da-permissions-cards');
    await cards.updateComplete;
    const row = cards.shadowRoot.querySelector('article[data-path="/s/CONFIG"] .level-row[data-level="read"]');
    expect(row.querySelector('.direct-pills').items.map(({ label }) => label)).to.deep.equal(['site@example.com']);
    expect(row.querySelector('.inherited-pills').items.map(({ label }) => label)).to.deep.equal(['org@example.com']);
    expect(row.querySelector('.direct-pills .permission-comment').getAttribute('aria-label'))
      .to.equal('Show comment for site@example.com');
    expect(row.querySelector('.inherited-pills .permission-comment').getAttribute('aria-label'))
      .to.equal('Show comment for org@example.com');
  });

  it('opens read-only immediately for an org reader while keeping filtering and site selection usable', async () => {
    const { putCalls } = mockFetch({
      configFor: () => CONFIG_BODY,
      sitesFor: () => [{ name: 'site1' }],
      actions: 'read',
    });
    const el = await mount('reader-org');
    let cards = el.shadowRoot.querySelector('da-permissions-cards');
    await cards.updateComplete;

    expect(el.shadowRoot.textContent).to.contain('You have read-only access to this configuration.');
    expect(cards.editable).to.be.false;
    expect(cards.shadowRoot.querySelector('.row-add')).to.be.null;
    expect(cards.shadowRoot.querySelector('.remove-scope')).to.be.null;
    const pills = cards.shadowRoot.querySelector('.direct-pills');
    expect(pills.items.every((item) => !item.removable)).to.be.true;
    expect(el.shadowRoot.querySelector('nx-picker').items.some((item) => item.value === 'site1')).to.be.true;

    const search = el.shadowRoot.querySelector('nx-search');
    search.value = 'admin@example.com';
    search.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    await el.updateComplete;
    cards = el.shadowRoot.querySelector('da-permissions-cards');
    expect(cards.slots).to.have.lengthOf(1);
    expect(putCalls).to.have.lengthOf(0);
  });

  it('keeps site-config writers read-only when the org policy is not writable', async () => {
    const body = structuredClone(CONFIG_BODY);
    body.permissions.data.push({ path: '/s/CONFIG', groups: 'sitewriter@example.com', actions: 'write' });
    const { putCalls } = mockFetch({ configFor: () => body, actions: 'read' });
    const el = await mount('site-writer-org', 's');
    const cards = el.shadowRoot.querySelector('da-permissions-cards');
    await cards.updateComplete;

    expect(cards.slots.find((slot) => slot.path === '/s/CONFIG').write).to.include('sitewriter@example.com');
    expect(cards.editable).to.be.false;
    expect(cards.canAdd).to.be.false;
    expect(cards.shadowRoot.querySelector('.add-path')).to.be.null;

    cards.dispatchEvent(new CustomEvent('permissions-add-open', { detail: { path: '/s/CONFIG', level: 'read' } }));
    cards.dispatchEvent(new CustomEvent('permissions-add-path'));
    cards.dispatchEvent(new CustomEvent('permissions-remove', { detail: { path: '/s/CONFIG', level: 'write', who: 'sitewriter@example.com' } }));
    cards.dispatchEvent(new CustomEvent('permissions-remove-scope', { detail: { path: '/s/blog/ + **' } }));
    cards.dispatchEvent(new CustomEvent('permissions-add', { detail: { path: '/s/CONFIG', level: 'read', value: 'new@example.com' } }));
    await el._confirmRemoveNow();
    el._onPathSubmit();
    let mutated = false;
    await el._mutate(() => { mutated = true; });
    await el.updateComplete;

    expect(mutated).to.be.false;
    expect(el._adding).to.be.null;
    expect(el._pathDialog).to.be.null;
    expect(el._confirmRemove).to.be.null;
    expect(putCalls).to.have.lengthOf(0);
  });

  it('waits for the write-access check before rendering editable controls', async () => {
    let resolveAccess;
    let signalAccess;
    const requested = new Promise((resolve) => { signalAccess = resolve; });
    const access = new Promise((resolve) => { resolveAccess = resolve; });
    let reads = 0;
    mockFetch({
      configFor: () => {
        reads += 1;
        if (reads === 1) return CONFIG_BODY;
        signalAccess();
        return access;
      },
    });
    const el = document.createElement('da-permissions');
    el.org = 'pending-access-org';
    document.body.append(el);
    await requested;
    await el.updateComplete;

    expect(el._status).to.equal('loading');
    expect(el._editable).to.be.false;
    expect(el.shadowRoot.querySelector('da-permissions-cards')).to.be.null;

    resolveAccess(CONFIG_BODY);
    await waitUntil(() => el._status !== 'loading', el);
    expect(el.shadowRoot.querySelector('da-permissions-cards').editable).to.be.true;
  });

  it('does not apply an old org write grant after navigating to a read-only org', async () => {
    let release;
    let signalRequested;
    const requested = new Promise((resolve) => { signalRequested = resolve; });
    const old = new Promise((resolve) => { release = resolve; });
    mockFetch({
      configFor: (org) => {
        if (org === 'slow-writer-org') {
          signalRequested();
          return old;
        }
        return new Response(JSON.stringify(CONFIG_BODY), { headers: { 'x-da-actions': '/x=read' } });
      },
    });
    const el = document.createElement('da-permissions');
    el.org = 'slow-writer-org';
    document.body.append(el);
    await requested;
    el.org = 'reader-org-after-navigation';
    await el.updateComplete;
    await waitUntil(() => el._status !== 'loading', el);
    expect(el._readOnly).to.be.true;

    release(CONFIG_BODY);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    await el.updateComplete;
    expect(el._readOnly).to.be.true;
    expect(el.shadowRoot.querySelector('da-permissions-cards').editable).to.be.false;
  });

  it('keeps confirmed readable rules read-only when the separate access check fails', async () => {
    let reads = 0;
    mockFetch({
      configFor: () => {
        reads += 1;
        return reads === 1 ? CONFIG_BODY : new Response('', { status: 500 });
      },
    });
    const el = await mount('failed-access-check-org');
    expect(el._status).to.equal('ok');
    expect(el.shadowRoot.querySelector('da-permissions-cards').editable).to.be.false;
    expect(el.shadowRoot.textContent).to.contain('You have read-only access to this configuration.');
  });

  it('site list keeps folders only', async () => {
    mockFetch({
      configFor: () => CONFIG_BODY,
      sitesFor: () => [{ name: 'site-a' }, { name: 'site-b' }, { name: 'notes.json', ext: 'json' }],
    });
    const el = await mount('myorg');
    expect(el._sites).to.deep.equal(['site-a', 'site-b']);
  });

  it('site list failure still loads the config with no sites', async () => {
    mockFetch({ configFor: () => CONFIG_BODY, sitesFor: () => new Response('', { status: 500 }) });
    const el = await mount('myorg');
    expect(el._status).to.equal('ok');
    expect(el._sites).to.deep.equal([]);
  });

  it('site list network failure still loads the config with no sites', async () => {
    mockFetch({
      configFor: () => CONFIG_BODY,
      sitesFor: () => { throw new TypeError('Failed to fetch'); },
    });
    const el = await mount('myorg');
    expect(el._status).to.equal('ok');
    expect(el._sites).to.deep.equal([]);
  });

  it('shows a spinner with a loading message while the org config is loading', async () => {
    let release;
    const pendingConfig = new Promise((resolve) => { release = () => resolve(CONFIG_BODY); });
    mockFetch({ configFor: () => pendingConfig });
    const el = document.createElement('da-permissions');
    el.org = 'myorg';
    el.site = null;
    document.body.append(el);
    await el.updateComplete;

    const loading = el.shadowRoot.querySelector('.permissions-loading[role="status"]');
    expect(!!loading?.querySelector('.nx-loading-spinner')).to.equal(true);
    expect(loading?.textContent.trim()).to.equal('Loading permissions for myorg…');
    expect(!!el.shadowRoot.querySelector('da-permissions-cards')).to.equal(false);

    release();
    await waitUntil(() => el._status !== 'loading', el);
    expect(!!el.shadowRoot.querySelector('.permissions-loading')).to.equal(false);
    expect(!!el.shadowRoot.querySelector('da-permissions-cards')).to.equal(true);
    el.remove();
  });

  it('always shows the info note, without a dismiss button', async () => {
    window.fetch = async () => new Response('', { status: 403 });
    const el = await mount('myorg');

    const note = el.shadowRoot.querySelector('.permissions-info-note');
    expect(!!note).to.equal(true);
    expect(note.querySelectorAll('button').length).to.equal(0);
    expect(note.textContent).to.include('the last save wins');
    const text = note.textContent.replace(/\s+/g, ' ');
    expect(text).to.include('Write = view, create, edit and delete · Read = view · None = no access · emails or IMS group IDs · Docs');
    expect(note.querySelector('a')?.getAttribute('href')).to.equal('https://www.aem.live/docs/ew/administering/permissions');
  });

  it('org === null -> renders an org form; submitting "myorg" sets location.hash', async () => {
    const el = await mount(null);
    expect(el.shadowRoot.querySelector('.permissions-title')?.textContent.trim()).to.equal('Permissions');
    const form = el.shadowRoot.querySelector('.permissions-info-note form.permissions-org-form');
    expect(!!form).to.equal(true);
    expect(form.textContent).to.include('No organization in the URL. Enter one to manage its permissions.');
    const field = form.querySelector('input.nx-input[name="org"]');
    expect(field?.getAttribute('aria-label')).to.equal('Organization');
    expect(field?.getAttribute('placeholder')).to.equal('Organization');
    const submit = form.querySelector('button[type="submit"]');
    expect([submit?.textContent.trim(), submit?.className]).to.deep.equal(['Open', 'nx-form-btn-secondary']);

    window.location.hash = '';
    const input = el.shadowRoot.querySelector('input[name="org"]');
    input.value = 'myorg';
    form.requestSubmit();
    await el.updateComplete;
    expect(window.location.hash).to.equal('#/myorg');
  });

  it('add saves one PUT, renders the new pill, closes the input, clears _busy; "+" buttons disable while pending', async () => {
    const { putCalls, resolvePut } = mockFetch({ configFor: () => CONFIG_BODY });
    const el = await mount('myorg');
    const cards = el.shadowRoot.querySelector('da-permissions-cards');
    await cards.updateComplete;

    const addBtn = cards.shadowRoot.querySelector('article.scope-card[data-path="CONFIG"] .level-row[data-level="read"] .row-add');
    addBtn.click();
    await el.updateComplete;
    await cards.updateComplete;

    const input = cards.shadowRoot.querySelector('.row-add-input');
    expect(input).to.not.equal(null);
    input.value = 'reader@x.com';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitUntil(() => putCalls.length === 1);
    await el.updateComplete;
    await cards.updateComplete;

    expect(putCalls.length).to.equal(1);
    expect(cards.shadowRoot.querySelector('.row-add-input')).to.equal(null);
    expect(el._busy).to.equal(true);
    const addButtons = [...cards.shadowRoot.querySelectorAll('.row-add')];
    expect(addButtons.length).to.be.greaterThan(0);
    addButtons.forEach((btn) => expect(btn.disabled).to.equal(true));

    resolvePut(200);
    await waitUntil(() => el._busy === false);
    await el.updateComplete;
    await cards.updateComplete;

    expect(el._busy).to.equal(false);
    const readPills = cards.shadowRoot.querySelector('article.scope-card[data-path="CONFIG"] .level-row[data-level="read"] nx-pills');
    expect(readPills.items.some((i) => i.id === 'reader@x.com')).to.equal(true);
  });

  it('add input with comma list saves both', async () => {
    const { putCalls, resolvePut } = mockFetch({ configFor: () => CONFIG_BODY });
    const el = await mount('myorg');
    const cards = el.shadowRoot.querySelector('da-permissions-cards');
    await cards.updateComplete;

    const addBtn = cards.shadowRoot.querySelector('article.scope-card[data-path="CONFIG"] .level-row[data-level="write"] .row-add');
    addBtn.click();
    await el.updateComplete;
    await cards.updateComplete;

    const input = cards.shadowRoot.querySelector('.row-add-input');
    input.value = 'x@x.com, y@x.com';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitUntil(() => putCalls.length === 1);
    await el.updateComplete;

    resolvePut(200);
    await el.updateComplete;

    expect(putCalls.length).to.equal(1);
    const saved = JSON.parse(putCalls[0].opts.body.get('config'));
    const rule = saved.permissions.data.find((r) => r.path === 'CONFIG' && r.actions === 'write');
    expect(rule.groups.endsWith('x@x.com, y@x.com')).to.equal(true);
  });

  it('adding a member clears the filter so the new member is visible', async () => {
    const { putCalls } = mockFetch({ configFor: () => CONFIG_BODY });
    const el = await mount('myorg');
    const search = el.shadowRoot.querySelector('nx-search');
    search.value = 'admin';
    search.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    await el.updateComplete;
    const cards = el.shadowRoot.querySelector('da-permissions-cards');
    await cards.updateComplete;

    cards.shadowRoot.querySelector('.level-row[data-level="write"] .row-add').click();
    await el.updateComplete;
    await cards.updateComplete;
    const input = cards.shadowRoot.querySelector('.row-add-input');
    input.value = 'new@x.com';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitUntil(() => putCalls.length === 1);
    await el.updateComplete;

    expect(el._query).to.equal('');
    expect(el.shadowRoot.querySelector('nx-search').value).to.equal('');
  });

  it('a one-character filter does not filter yet', async () => {
    mockFetch({ configFor: () => SITE_ONE_CHAR_BODY });
    const el = await mount('myorg', 'mysite');
    const search = el.shadowRoot.querySelector('nx-search');
    const cards = () => el.shadowRoot.querySelector('da-permissions-cards');
    const allCount = cards().slots.length;

    search.value = 'z';
    search.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    await el.updateComplete;
    expect(cards().slots.length).to.equal(allCount);
    expect(cards().canAdd).to.equal(true);

    search.value = 'zz';
    search.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    await el.updateComplete;
    expect(cards()).to.equal(null);
    expect(el.shadowRoot.textContent).to.contain('No scopes match "zz"');
  });

  it('remove opens a confirm dialog with title "Remove member" and the scope/level text; Confirm PUTs, Cancel does not', async () => {
    const SITE_CONFIG_BODY = {
      ':names': ['permissions'],
      ':version': 3,
      permissions: {
        total: 1,
        limit: 1,
        data: [{ path: '/mysite/ + **', groups: 'a@x.com', actions: 'write' }],
      },
    };
    const { putCalls, resolvePut } = mockFetch({ configFor: () => SITE_CONFIG_BODY });
    const el = await mount('myorg', 'mysite');
    const cards = el.shadowRoot.querySelector('da-permissions-cards');
    await cards.updateComplete;

    const writePills = cards.shadowRoot.querySelector('article.scope-card[data-path="/mysite/ + **"] .level-row[data-level="write"] nx-pills');
    expect(writePills).to.not.equal(null);

    writePills.dispatchEvent(new CustomEvent('nx-pill-remove', { detail: { id: 'a@x.com' }, bubbles: true }));
    await el.updateComplete;

    let dialog = el.shadowRoot.querySelector('da-confirm-dialog');
    expect(dialog).to.not.equal(null);
    expect(dialog.getAttribute('title')).to.equal('Remove member');
    expect(dialog.action).to.deep.include({ style: 'negative', label: 'Remove' });
    expect(el.shadowRoot.textContent).to.contain('Remove a@x.com from All site content · Write?');

    await dialog.updateComplete;
    dialog.shadowRoot.querySelector('.nx-form-btn-secondary').click();
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('da-confirm-dialog')).to.equal(null);
    expect(putCalls.length).to.equal(0);

    writePills.dispatchEvent(new CustomEvent('nx-pill-remove', { detail: { id: 'a@x.com' }, bubbles: true }));
    await el.updateComplete;
    dialog = el.shadowRoot.querySelector('da-confirm-dialog');
    await dialog.updateComplete;
    dialog.shadowRoot.querySelector('.nx-form-btn-primary').click();
    await waitUntil(() => putCalls.length === 1);
    await el.updateComplete;

    expect(putCalls.length).to.equal(1);
    resolvePut(200);
    await el.updateComplete;
  });

  it('PUT 403 -> shows the read-only copy and removes the "+" buttons', async () => {
    const { putCalls, resolvePut } = mockFetch({ configFor: () => CONFIG_BODY });
    const el = await mount('myorg');
    const cards = el.shadowRoot.querySelector('da-permissions-cards');
    await cards.updateComplete;

    const addBtn = cards.shadowRoot.querySelector('article.scope-card[data-path="CONFIG"] .level-row[data-level="read"] .row-add');
    addBtn.click();
    await el.updateComplete;
    await cards.updateComplete;
    const input = cards.shadowRoot.querySelector('.row-add-input');
    input.value = 'reader@x.com';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitUntil(() => putCalls.length === 1);
    await el.updateComplete;

    resolvePut(403);
    await waitUntil(() => el._readOnly === true);
    await el.updateComplete;
    await cards.updateComplete;

    expect(el.shadowRoot.textContent).to.contain('You have read-only access to this configuration.');
    expect(cards.shadowRoot.querySelector('.row-add')).to.equal(null);
  });

  it('PUT 500 -> shows an error toast', async () => {
    const { putCalls, resolvePut } = mockFetch({ configFor: () => CONFIG_BODY });
    const el = await mount('myorg');
    const cards = el.shadowRoot.querySelector('da-permissions-cards');
    await cards.updateComplete;
    const addBtn = cards.shadowRoot.querySelector('article.scope-card[data-path="CONFIG"] .level-row[data-level="read"] .row-add');
    addBtn.click();
    await el.updateComplete;
    await cards.updateComplete;
    const input = cards.shadowRoot.querySelector('.row-add-input');
    input.value = 'reader@x.com';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitUntil(() => putCalls.length === 1);
    await el.updateComplete;

    resolvePut(500);
    await waitUntil(() => window.daTestToasts.length > 0);
    await el.updateComplete;

    expect(window.daTestToasts.some((t) => t.variant === 'error')).to.equal(true);
  });

  it('PUT network failure (rejected fetch) -> _busy returns to false and shows an error toast', async () => {
    mockFetch({
      configFor: () => CONFIG_BODY,
      putFor: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    const el = await mount('myorg');
    const cards = el.shadowRoot.querySelector('da-permissions-cards');
    await cards.updateComplete;
    const addBtn = cards.shadowRoot.querySelector('article.scope-card[data-path="CONFIG"] .level-row[data-level="read"] .row-add');
    addBtn.click();
    await el.updateComplete;
    await cards.updateComplete;
    const input = cards.shadowRoot.querySelector('.row-add-input');
    input.value = 'reader@x.com';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    await waitUntil(() => el._busy === false);
    await waitUntil(() => window.daTestToasts.length > 0);
    await el.updateComplete;
    await cards.updateComplete;

    expect(el._busy).to.equal(false);
    const addButtons = [...cards.shadowRoot.querySelectorAll('.row-add')];
    expect(addButtons.length).to.be.greaterThan(0);
    addButtons.forEach((btn) => expect(btn.disabled).to.equal(false));
    expect(window.daTestToasts.some((t) => t.variant === 'error')).to.equal(true);
  });

  it('filtering narrows which cards render, and clearing restores all of them', async () => {
    const SITE_CONFIG_BODY = {
      ':names': ['permissions'],
      ':version': 3,
      permissions: {
        total: 3,
        limit: 3,
        data: [
          { path: '/ + **', groups: 'orgwriter@example.com', actions: 'write' },
          { path: '/mysite/ + **', groups: 'sitewriter@example.com', actions: 'write' },
          { path: '/mysite/blog/ + **', groups: 'blogwriter@example.com', actions: 'write' },
        ],
      },
    };
    mockFetch({ configFor: () => SITE_CONFIG_BODY });
    const el = await mount('myorg', 'mysite');
    const search = el.shadowRoot.querySelector('nx-search');

    const configPath = '/mysite/CONFIG';
    const contentPath = '/mysite/ + **';
    const blogPath = '/mysite/blog/ + **';

    search.value = 'blog';
    search.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    await el.updateComplete;

    let cards = el.shadowRoot.querySelector('da-permissions-cards');
    expect(cards.slots.map((s) => s.path)).to.deep.equal([blogPath]);

    search.value = '  OrgWriter@example.com ';
    search.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    await el.updateComplete;

    cards = el.shadowRoot.querySelector('da-permissions-cards');
    expect(cards.slots.map((s) => s.path)).to.deep.equal([contentPath]);
    expect(cards.slots[0].inheritedWrite).to.deep.equal(['orgwriter@example.com']);
    expect(cards.slots[0].write).to.deep.equal([]);

    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    await el.updateComplete;

    cards = el.shadowRoot.querySelector('da-permissions-cards');
    expect(cards.slots.map((s) => s.path)).to.include.members([configPath, contentPath, blogPath]);
  });

  it('no match -> shows "No scopes match "zzz"" and no cards', async () => {
    mockFetch({ configFor: () => CONFIG_BODY });
    const el = await mount('myorg');
    const search = el.shadowRoot.querySelector('nx-search');

    search.value = '  zzz  ';
    search.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    await el.updateComplete;

    expect(el.shadowRoot.querySelector('da-permissions-cards')).to.equal(null);
    expect(el.shadowRoot.textContent).to.contain('No scopes match "zzz"');
  });

  it('changing site resets the filter query and the nx-search value', async () => {
    mockFetch({ configFor: () => CONFIG_BODY });
    const el = await mount('myorg');
    const search = el.shadowRoot.querySelector('nx-search');

    search.value = 'blog';
    search.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    await el.updateComplete;
    expect(el._query).to.equal('blog');

    el.site = 'mysite';
    await el.updateComplete;

    expect(el._query).to.equal('');
    expect(el.shadowRoot.querySelector('nx-search').value).to.equal('');
  });

  it('changing site resets a pending remove-confirmation dialog', async () => {
    mockFetch({ configFor: () => CONFIG_BODY });
    const el = await mount('myorg');

    el._confirmRemove = { path: 'CONFIG', level: 'write', who: 'admin@example.com' };
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('da-confirm-dialog span').textContent)
      .to.equal('Remove admin@example.com from Org configurations · Write?');

    el.site = 'mysite';
    await el.updateComplete;

    expect(el._confirmRemove).to.equal(null);
    expect(el.shadowRoot.querySelector('da-confirm-dialog')).to.equal(null);
  });

  it('adding only members that already exist (case-insensitive) shows a warning toast and makes no PUT', async () => {
    const { putCalls } = mockFetch({ configFor: () => CONFIG_BODY });
    const el = await mount('myorg');
    const cards = el.shadowRoot.querySelector('da-permissions-cards');
    await cards.updateComplete;

    const addBtn = cards.shadowRoot.querySelector('article.scope-card[data-path="CONFIG"] .level-row[data-level="write"] .row-add');
    addBtn.click();
    await el.updateComplete;
    await cards.updateComplete;

    const input = cards.shadowRoot.querySelector('.row-add-input');
    input.value = 'Admin@example.com';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitUntil(() => window.daTestToasts.length > 0);
    await el.updateComplete;

    expect(putCalls.length).to.equal(0);
    expect(window.daTestToasts.length).to.equal(1);
    expect(window.daTestToasts[0].variant).to.equal('warning');
    expect(window.daTestToasts[0].text).to.equal('Already has access: Admin@example.com');
  });

  it('save result ignored after org change', async () => {
    const OTHER_CONFIG_BODY = {
      ':names': ['permissions'],
      ':version': 3,
      permissions: {
        total: 1,
        limit: 1,
        data: [{ path: 'CONFIG', groups: 'other-admin@example.com', actions: 'write' }],
      },
    };
    const { putCalls, resolvePut } = mockFetch({ configFor: (org) => (org === 'other' ? OTHER_CONFIG_BODY : CONFIG_BODY) });
    const el = await mount('myorg');
    const cards = el.shadowRoot.querySelector('da-permissions-cards');
    await cards.updateComplete;

    const addBtn = cards.shadowRoot.querySelector('article.scope-card[data-path="CONFIG"] .level-row[data-level="read"] .row-add');
    addBtn.click();
    await el.updateComplete;
    await cards.updateComplete;
    const input = cards.shadowRoot.querySelector('.row-add-input');
    input.value = 'reader@x.com';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitUntil(() => putCalls.length === 1);
    await el.updateComplete;

    expect(putCalls.length).to.equal(1);

    el.org = 'other';
    await el.updateComplete;
    for (let i = 0; i < 50 && el._status === 'loading'; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setTimeout(resolve, 10); });
      // eslint-disable-next-line no-await-in-loop
      await el.updateComplete;
    }

    const toastCountBefore = window.daTestToasts.length;
    resolvePut(200);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    await el.updateComplete;

    expect(el._rules).to.deep.equal(OTHER_CONFIG_BODY.permissions.data);
    expect(window.daTestToasts.length).to.equal(toastCountBefore);
  });

  async function openPathDialog(el, kind = 'folder') {
    const cards = el.shadowRoot.querySelector('da-permissions-cards');
    expect(cards.canAdd).to.equal(true);
    cards.shadowRoot.querySelector('button.add-path').click();
    await el.updateComplete;
    const dialog = el.shadowRoot.querySelector('nx-dialog');
    if (kind !== 'folder') {
      dialog.querySelector('nx-segmented-btn').dispatchEvent(new CustomEvent('change', { detail: { value: kind } }));
      await el.updateComplete;
    }
    return dialog;
  }

  async function submitPath(el, value) {
    const dialog = el.shadowRoot.querySelector('nx-dialog');
    dialog.querySelector('input.path-input').value = value;
    dialog.querySelector('button.path-add-submit').click();
    await el.updateComplete;
  }

  async function addPath(el, value, kind = 'folder') {
    await openPathDialog(el, kind);
    await submitPath(el, value);
  }

  describe('folder permission', () => {
    const SITE_CONFIG_BODY = {
      ':names': ['permissions'],
      ':version': 3,
      permissions: {
        total: 1,
        limit: 1,
        data: [{ path: '/mysite/ + **', groups: 'a@x.com', actions: 'write' }],
      },
    };

    it('opens a dialog with a Folder/Page choice, Folder selected, and one path field', async () => {
      mockFetch({ configFor: () => SITE_CONFIG_BODY });
      const el = await mount('myorg', 'mysite');

      const dialog = await openPathDialog(el);
      expect(dialog?.getAttribute('title')).to.equal('Add permission');
      const kinds = dialog?.querySelector('nx-segmented-btn');
      expect(kinds?.items.map((item) => item.label)).to.deep.equal(['Folder', 'Page']);
      expect(kinds?.value).to.equal('folder');
      expect(dialog.querySelector('.path-kind-hint')?.textContent.trim())
        .to.equal('Covers the folder and everything in it.');
      const input = dialog?.querySelector('input.path-input.nx-input');
      expect(input?.getAttribute('placeholder')).to.equal('/blog/drafts');
      expect(input?.getAttribute('aria-describedby')).to.equal('permissions-path-hint');
      expect(dialog.querySelector('#permissions-path-hint')?.classList.contains('path-kind-hint')).to.equal(true);
      const actions = [...dialog.querySelectorAll('[slot="actions"]')].map((b) => [b.textContent.trim(), b.className]);
      expect(actions).to.deep.equal([
        ['Cancel', 'nx-form-btn-secondary'],
        ['Add', 'path-add-submit nx-form-btn-primary'],
      ]);
      expect(!!dialog.querySelector('da-folder-picker')).to.equal(false);
    });

    it('Cancel closes the dialog through nx-dialog, like Escape', async () => {
      mockFetch({ configFor: () => SITE_CONFIG_BODY });
      const el = await mount('myorg', 'mysite');

      const dialog = await openPathDialog(el);
      let closed = false;
      dialog.addEventListener('close', () => { closed = true; });
      dialog.querySelector('[slot="actions"].nx-form-btn-secondary').click();
      await el.updateComplete;
      expect(closed).to.equal(true);
      expect(el.shadowRoot.querySelector('nx-dialog')).to.equal(null);
    });

    it('submits the folder path with Enter (form submit)', async () => {
      mockFetch({ configFor: () => SITE_CONFIG_BODY });
      const el = await mount('myorg', 'mysite');

      const dialog = await openPathDialog(el);
      dialog.querySelector('input.path-input').value = '/blog/drafts/';
      dialog.querySelector('form.path-add-form').requestSubmit();
      await el.updateComplete;

      expect(!!el.shadowRoot.querySelector('nx-dialog')).to.equal(false);
      expect(el._pendingPath).to.equal('/mysite/blog/drafts/ + **');
    });

    it('shows a validation error and keeps the dialog open when the path does not start with /', async () => {
      mockFetch({ configFor: () => SITE_CONFIG_BODY });
      const el = await mount('myorg', 'mysite');

      await addPath(el, 'blog');
      const dialog = el.shadowRoot.querySelector('nx-dialog');
      expect(!!dialog).to.equal(true);
      expect(dialog.querySelector('.nx-input-error-msg')?.textContent.trim())
        .to.equal('Folder paths start with /, e.g. /blog.');
      expect(el._pendingPath).to.equal(null);

      await submitPath(el, '/blog');
      expect(!!el.shadowRoot.querySelector('nx-dialog')).to.equal(false);
      expect(el._pendingPath).to.equal('/mysite/blog/ + **');
    });

    it('folder-select: dialog closes, the row is pending, and the Read add input is open', async () => {
      mockFetch({ configFor: () => SITE_CONFIG_BODY });
      const el = await mount('myorg', 'mysite');

      await addPath(el, '/blog');

      expect(el.shadowRoot.querySelector('nx-dialog')).to.equal(null);
      expect(el._pendingPath).to.equal('/mysite/blog/ + **');

      const cards = el.shadowRoot.querySelector('da-permissions-cards');
      const blogPath = '/mysite/blog/ + **';
      expect(cards.slots.some((s) => s.path === blogPath && s.pending)).to.equal(true);
      expect(cards.adding).to.deep.equal({ path: blogPath, level: 'read' });
    });

    it('cancelling the add leaves the pending row without saving', async () => {
      const { putCalls } = mockFetch({ configFor: () => SITE_CONFIG_BODY });
      const el = await mount('myorg', 'mysite');

      await addPath(el, '/blog');

      const cards = el.shadowRoot.querySelector('da-permissions-cards');
      await cards.updateComplete;
      const blogPath = '/mysite/blog/ + **';
      const input = cards.shadowRoot.querySelector('.row-add-input');
      expect(input).to.not.equal(null);
      input.dispatchEvent(new FocusEvent('blur'));
      await el.updateComplete;
      await cards.updateComplete;

      expect(putCalls.length).to.equal(0);
      expect(el._pendingPath).to.equal('/mysite/blog/ + **');
      expect(cards.slots.some((s) => s.path === blogPath && s.pending)).to.equal(true);
      expect(cards.shadowRoot.querySelector('.row-add-input')).to.equal(null);
    });

    it('adding a member saves a rule with path "/s/blog/ + **", and the row is no longer pending', async () => {
      const { putCalls, resolvePut } = mockFetch({ configFor: () => SITE_S_CONFIG_BODY });
      const el = await mount('myorg', 's');

      await addPath(el, '/blog');

      const blogPath = '/s/blog/ + **';
      expect(el._pendingPath).to.equal(blogPath);

      const cards = el.shadowRoot.querySelector('da-permissions-cards');
      await cards.updateComplete;
      const input = cards.shadowRoot.querySelector('.row-add-input');
      input.value = 'reader@x.com';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await waitUntil(() => putCalls.length === 1);
      await el.updateComplete;

      expect(putCalls.length).to.equal(1);
      const saved = JSON.parse(putCalls[0].opts.body.get('config'));
      const rule = saved.permissions.data.find((r) => r.path === blogPath && r.actions === 'read');
      expect(rule).to.not.equal(undefined);
      expect(rule.groups).to.equal('reader@x.com');

      resolvePut(200);
      await waitUntil(() => el._pendingPath === null, el);

      expect(el._pendingPath).to.equal(null);
      const updatedCards = el.shadowRoot.querySelector('da-permissions-cards');
      expect(updatedCards.slots.some((s) => s.path === blogPath && s.pending)).to.equal(false);
    });

    it('navigating to another site clears the pending folder', async () => {
      mockFetch({
        configFor: () => SITE_CONFIG_BODY,
        sitesFor: () => [{ name: 'mysite' }, { name: 'othersite' }],
      });
      const el = await mount('myorg', 'mysite');

      await addPath(el, '/blog');

      expect(el._pendingPath).to.equal('/mysite/blog/ + **');

      el.site = 'othersite';
      await el.updateComplete;

      expect(el._pendingPath).to.equal(null);
    });
  });

  describe('page permission', () => {
    it('choosing Page switches the placeholder and hint, keeps the typed path and clears the error', async () => {
      mockFetch({ configFor: () => SITE_S_CONFIG_BODY });
      const el = await mount('myorg', 's');

      const dialog = await openPathDialog(el);
      await submitPath(el, 'about');
      expect(dialog.querySelector('#permissions-path-error.nx-input-error-msg')?.textContent.trim())
        .to.equal('Folder paths start with /, e.g. /blog.');
      expect(dialog.querySelector('input.path-input').getAttribute('aria-describedby'))
        .to.equal('permissions-path-error permissions-path-hint');

      const kinds = dialog.querySelector('nx-segmented-btn');
      kinds.dispatchEvent(new CustomEvent('change', { detail: { value: 'page' } }));
      await el.updateComplete;

      expect(kinds.value).to.equal('page');
      expect(dialog.getAttribute('title')).to.equal('Add permission');
      const input = dialog.querySelector('input.path-input');
      expect(input.getAttribute('placeholder')).to.equal('/about');
      expect(input.value).to.equal('about');
      expect(dialog.querySelector('.path-kind-hint')?.textContent.trim())
        .to.equal('Covers the page and its images.');
      expect(dialog.querySelector('.nx-input-error-msg')).to.equal(null);
      expect(input.getAttribute('aria-describedby')).to.equal('permissions-path-hint');
      expect(el.shadowRoot.activeElement).to.equal(input);
    });

    it('shows a validation error and keeps the dialog open for a trailing slash', async () => {
      mockFetch({ configFor: () => SITE_S_CONFIG_BODY });
      const el = await mount('myorg', 's');

      await addPath(el, '/blog/', 'page');
      const dialog = el.shadowRoot.querySelector('nx-dialog');
      expect(dialog.querySelector('.nx-input-error-msg')?.textContent.trim())
        .to.equal('Page paths cannot end with /. Choose Folder to add a folder.');
      expect(el._pendingPath).to.equal(null);
    });

    it('page-select: dialog closes, the page row is pending, and the Read add input is open', async () => {
      mockFetch({ configFor: () => SITE_S_CONFIG_BODY });
      const el = await mount('myorg', 's');

      await addPath(el, '/Blog/Promotions', 'page');

      expect(el.shadowRoot.querySelector('nx-dialog')).to.equal(null);
      expect(el._pendingPath).to.equal('/s/blog/promotions.html');
      const cards = el.shadowRoot.querySelector('da-permissions-cards');
      expect(cards.slots.some((s) => s.path === '/s/blog/promotions.html' && s.kind === 'page' && s.pending)).to.equal(true);
      expect(cards.adding).to.deep.equal({ path: '/s/blog/promotions.html', level: 'read' });
    });

    it('adding a member saves only the page rule', async () => {
      const { putCalls, resolvePut } = mockFetch({ configFor: () => SITE_S_CONFIG_BODY });
      const el = await mount('myorg', 's');

      await addPath(el, '/promotions', 'page');
      const cards = el.shadowRoot.querySelector('da-permissions-cards');
      await cards.updateComplete;
      const input = cards.shadowRoot.querySelector('.row-add-input');
      input.value = 'legal@x.com';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await waitUntil(() => putCalls.length === 1);

      expect(putCalls.length).to.equal(1);
      const saved = JSON.parse(putCalls[0].opts.body.get('config'));
      expect(saved.permissions.data).to.deep.equal([
        { path: '/s/ + **', groups: 'a@x.com', actions: 'write' },
        { path: '/s/promotions.html', groups: 'legal@x.com', actions: 'read' },
      ]);

      resolvePut(200);
      await waitUntil(() => el._pendingPath === null, el);
      expect(el._pendingPath).to.equal(null);
    });

    it('Add page for a page that has a rule without .html opens that rule', async () => {
      const body = structuredClone(SITE_S_CONFIG_BODY);
      body.permissions.data.push({ path: '/s/promotions', groups: 'legal@x.com', actions: 'write' });
      mockFetch({ configFor: () => body });
      const el = await mount('myorg', 's');

      await addPath(el, '/promotions', 'page');

      const cards = el.shadowRoot.querySelector('da-permissions-cards');
      expect(cards.adding).to.deep.equal({ path: '/s/promotions', level: 'read' });
      expect(cards.slots.some((s) => s.path === '/s/promotions.html')).to.equal(false);
    });

    it('Add page prefers an existing .html rule over the same page without .html', async () => {
      const body = structuredClone(SITE_S_CONFIG_BODY);
      body.permissions.data.push(
        { path: '/s/foo', groups: 'legal@x.com', actions: 'write' },
        { path: '/s/foo.html', groups: 'u@x.com', actions: '' },
      );
      mockFetch({ configFor: () => body });
      const el = await mount('myorg', 's');

      await addPath(el, '/foo', 'page');

      const cards = el.shadowRoot.querySelector('da-permissions-cards');
      expect(cards.adding).to.deep.equal({ path: '/s/foo.html', level: 'read' });
    });

    it('Add page for a dotted page doesn\'t open a rule for a file of the same name', async () => {
      const body = structuredClone(SITE_S_CONFIG_BODY);
      body.permissions.data.push({ path: '/s/about.us', groups: 'seo@x.com', actions: 'read' });
      mockFetch({ configFor: () => body });
      const el = await mount('myorg', 's');

      await addPath(el, '/about.us.html', 'page');

      const cards = el.shadowRoot.querySelector('da-permissions-cards');
      expect(cards.adding).to.deep.equal({ path: '/s/about.us.html', level: 'read' });
    });

    it('removing the last member of a page deletes the page rule and leaves the media folder rule', async () => {
      const body = structuredClone(SITE_S_CONFIG_BODY);
      body.permissions.data.push(
        { path: '/s/promotions.html', groups: 'legal@x.com', actions: 'write' },
        { path: '/s/.promotions/+**', groups: 'legal@x.com', actions: 'write' },
      );
      const { putCalls } = mockFetch({ configFor: () => body, putFor: () => new Response('', { status: 200 }) });
      const el = await mount('myorg', 's');

      el._onRemoveRequest({ detail: { path: '/s/promotions.html', level: 'write', who: 'legal@x.com' } });
      await el.updateComplete;
      expect(el.shadowRoot.querySelector('da-confirm-dialog span').textContent)
        .to.equal('Remove legal@x.com from promotions.html · Write?');
      await el._confirmRemoveNow();

      expect(putCalls.length).to.equal(1);
      const saved = JSON.parse(putCalls[0].opts.body.get('config'));
      expect(saved.permissions.data).to.deep.equal([
        { path: '/s/ + **', groups: 'a@x.com', actions: 'write' },
        { path: '/s/.promotions/+**', groups: 'legal@x.com', actions: 'write' },
      ]);
    });
  });

  describe('remove all permissions', () => {
    async function removeButton(el, path) {
      const cards = el.shadowRoot.querySelector('da-permissions-cards');
      await cards.updateComplete;
      return cards.shadowRoot.querySelector(`article.scope-card[data-path="${path}"] button.remove-scope`);
    }

    it('removes every rule of a folder after confirming, and nothing on cancel', async () => {
      const body = structuredClone(SITE_S_CONFIG_BODY);
      body.permissions.data.push(
        { path: '/s/blog/+**', groups: 'b@x.com, c@x.com', actions: 'write' },
        { path: '/s/blog/ + **', groups: 'd@x.com', actions: 'read' },
        { path: '/s/blog/drafts/+**', groups: 'e@x.com', actions: 'write' },
      );
      const { putCalls } = mockFetch({ configFor: () => body, putFor: () => new Response('', { status: 200 }) });
      const el = await mount('myorg', 's');

      (await removeButton(el, '/s/blog/ + **')).click();
      await el.updateComplete;
      let dialog = el.shadowRoot.querySelector('da-confirm-dialog');
      expect(dialog.getAttribute('title')).to.equal('Remove permissions');
      expect(dialog.querySelector('span').textContent).to.equal('Remove all permissions for blog/?');
      await dialog.updateComplete;
      dialog.shadowRoot.querySelector('.nx-form-btn-secondary').click();
      await el.updateComplete;
      expect(el.shadowRoot.querySelector('da-confirm-dialog')).to.equal(null);
      expect(putCalls.length).to.equal(0);

      (await removeButton(el, '/s/blog/ + **')).click();
      await el.updateComplete;
      dialog = el.shadowRoot.querySelector('da-confirm-dialog');
      await dialog.updateComplete;
      dialog.shadowRoot.querySelector('.nx-form-btn-primary').click();
      await waitUntil(() => putCalls.length === 1);

      const saved = JSON.parse(putCalls[0].opts.body.get('config'));
      expect(saved.permissions.data).to.deep.equal([
        { path: '/s/ + **', groups: 'a@x.com', actions: 'write' },
        { path: '/s/blog/drafts/+**', groups: 'e@x.com', actions: 'write' },
      ]);
    });

    it('removing all permissions of a page leaves its media folder rule', async () => {
      const body = structuredClone(SITE_S_CONFIG_BODY);
      body.permissions.data.push(
        { path: '/s/promotions.html', groups: 'legal@x.com', actions: 'write' },
        { path: '/s/.promotions/+**', groups: 'legal@x.com, img@x.com', actions: 'write' },
      );
      const { putCalls } = mockFetch({ configFor: () => body, putFor: () => new Response('', { status: 200 }) });
      const el = await mount('myorg', 's');

      el._onRemoveRequest({ detail: { path: '/s/promotions.html' } });
      await el.updateComplete;
      expect(el.shadowRoot.querySelector('da-confirm-dialog span').textContent).to.equal('Remove all permissions for promotions.html?');
      await el._confirmRemoveNow();

      expect(putCalls.length).to.equal(1);
      const saved = JSON.parse(putCalls[0].opts.body.get('config'));
      expect(saved.permissions.data).to.deep.equal([
        { path: '/s/ + **', groups: 'a@x.com', actions: 'write' },
        { path: '/s/.promotions/+**', groups: 'legal@x.com, img@x.com', actions: 'write' },
      ]);
    });

    it('removing a new card without members saves nothing and drops the card', async () => {
      const { putCalls } = mockFetch({ configFor: () => SITE_S_CONFIG_BODY });
      const el = await mount('myorg', 's');
      await addPath(el, '/blog');

      (await removeButton(el, '/s/blog/ + **')).click();
      await el._confirmRemoveNow();
      await el.updateComplete;

      expect(putCalls.length).to.equal(0);
      const cards = el.shadowRoot.querySelector('da-permissions-cards');
      expect(cards.slots.some((slot) => slot.path === '/s/blog/ + **')).to.equal(false);
    });
  });
});

const ORG_CONFIG_BODY = {
  ':names': ['data', 'permissions'],
  ':version': 3,
  data: { total: 1, limit: 1, data: [{ key: 'foo', value: 'bar' }] },
  permissions: {
    total: 1,
    limit: 1,
    data: [{ path: 'CONFIG', groups: 'admins@example.com', actions: 'write' }],
  },
};

const ORG_NO_SHEET_BODY = {
  ':names': ['data'],
  data: { total: 1, limit: 1, data: [{ key: 'foo', value: 'bar' }] },
};

describe('da-permissions loadOrgConfig', () => {
  it('403 -> status no-access', async () => {
    window.fetch = async () => new Response('', { status: 403 });
    const result = await loadOrgConfig('myorg');
    expect(result.status).to.equal('no-access');
    expect(result.rules).to.deep.equal([]);
  });

  it('404 -> status no-access', async () => {
    window.fetch = async () => new Response('', { status: 404 });
    const result = await loadOrgConfig('myorg');
    expect(result.status).to.equal('no-access');
  });

  it('500 -> status error', async () => {
    window.fetch = async () => new Response('', { status: 500 });
    const result = await loadOrgConfig('myorg');
    expect(result.status).to.equal('error');
  });

  it('500 -> httpStatus 500', async () => {
    window.fetch = async () => new Response('', { status: 500 });
    const result = await loadOrgConfig('myorg');
    expect(result.httpStatus).to.equal(500);
  });

  it('200 without a permissions sheet -> status no-sheet', async () => {
    window.fetch = async () => new Response(JSON.stringify(ORG_NO_SHEET_BODY), { status: 200 });
    const result = await loadOrgConfig('myorg');
    expect(result.status).to.equal('no-sheet');
    expect(result.rules).to.deep.equal([]);
  });

  it('200 with a permissions sheet -> status ok, rules equal permissions.data', async () => {
    window.fetch = async () => new Response(JSON.stringify(ORG_CONFIG_BODY), { status: 200 });
    const result = await loadOrgConfig('myorg');
    expect(result.status).to.equal('ok');
    expect(result.rules).to.deep.equal(ORG_CONFIG_BODY.permissions.data);
  });

  it('200 with an unparsable body -> status error', async () => {
    window.fetch = async () => new Response('not json', { status: 200 });
    const result = await loadOrgConfig('myorg');
    expect(result.status).to.equal('error');
  });

  it('network failure (rejected fetch) -> status error, no throw, httpStatus 0', async () => {
    window.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    const result = await loadOrgConfig('myorg');
    expect(result).to.deep.equal({ status: 'error', rules: [], httpStatus: 0 });
  });
});

describe('da-permissions mutatePermissions', () => {
  let getCalls;
  let putCalls;

  beforeEach(() => {
    getCalls = [];
    putCalls = [];
  });

  function stubFetch(getBody, putStatus = 200) {
    window.fetch = async (url, opts = {}) => {
      if (opts.method === 'PUT') {
        putCalls.push({ url: String(url), opts });
        return new Response('', { status: putStatus });
      }
      getCalls.push(String(url));
      return new Response(JSON.stringify(getBody), { status: 200 });
    };
  }

  it('sends exactly one GET then one PUT to /config/myorg/ (not /myorg/site)', async () => {
    stubFetch(ORG_CONFIG_BODY);
    const mutate = (config) => {
      const next = structuredClone(config);
      next.permissions.data.push({ path: '/ + **', groups: 'readers@example.com', actions: 'read' });
      return { config: next, changed: true };
    };
    const result = await mutatePermissions('myorg', mutate);

    expect(getCalls.length).to.equal(1);
    expect(putCalls.length).to.equal(1);
    expect(putCalls[0].url).to.contain('/config/myorg/');
    expect(putCalls[0].url).to.not.contain('/myorg/site');
    expect(result.ok).to.equal(true);

    const config = putCalls[0].opts.body.get('config');
    const parsed = JSON.parse(config);
    expect(parsed.permissions.data).to.have.length(2);
  });

  it('preserves other sheets: PUT body data/:names deep-equal the GET response', async () => {
    stubFetch(ORG_CONFIG_BODY);
    const mutate = (config) => {
      const next = structuredClone(config);
      next.permissions.data.push({ path: '/ + **', groups: 'readers@example.com', actions: 'read' });
      return { config: next, changed: true };
    };
    await mutatePermissions('myorg', mutate);

    const saved = JSON.parse(putCalls[0].opts.body.get('config'));
    expect(saved.data).to.deep.equal(ORG_CONFIG_BODY.data);
    expect(saved[':names']).to.deep.equal(ORG_CONFIG_BODY[':names']);
  });

  it('changed: false makes no PUT', async () => {
    stubFetch(ORG_CONFIG_BODY);
    const mutate = (config) => ({ config, changed: false });
    const result = await mutatePermissions('myorg', mutate);

    expect(getCalls.length).to.equal(1);
    expect(putCalls.length).to.equal(0);
    const { data: rules } = ORG_CONFIG_BODY.permissions;
    expect(result).to.deep.equal({ ok: true, status: 200, rules });
  });

  it('GET 403 -> { ok: false, status: 403 }, no PUT', async () => {
    window.fetch = async (url, opts = {}) => {
      if (opts.method === 'PUT') {
        putCalls.push({ url, opts });
        return new Response('', { status: 200 });
      }
      return new Response('', { status: 403 });
    };
    const mutate = (config) => ({ config, changed: true });
    const result = await mutatePermissions('myorg', mutate);
    expect(result).to.deep.equal({ ok: false, status: 403 });
    expect(putCalls.length).to.equal(0);
  });

  it('GET 200 without a permissions sheet -> { ok: false, status: 409, error: no-sheet }', async () => {
    stubFetch(ORG_NO_SHEET_BODY);
    const mutate = (config) => ({ config, changed: true });
    const result = await mutatePermissions('myorg', mutate);
    expect(result).to.deep.equal({ ok: false, status: 409, error: 'no-sheet' });
  });

  it('PUT 403 -> { ok: false, status: 403 }', async () => {
    stubFetch(ORG_CONFIG_BODY, 403);
    const mutate = (config) => {
      const next = structuredClone(config);
      next.permissions.data.push({ path: '/ + **', groups: 'readers@example.com', actions: 'read' });
      return { config: next, changed: true };
    };
    const result = await mutatePermissions('myorg', mutate);
    expect(result).to.deep.equal({ ok: false, status: 403 });
  });

  it('GET network failure (rejected fetch) -> { ok: false, status: 0, error: <message> }, no throw', async () => {
    window.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    const mutate = (config) => ({ config, changed: true });
    const result = await mutatePermissions('myorg', mutate);
    expect(result.ok).to.equal(false);
    expect(result.status).to.equal(0);
    expect(result.error).to.be.a('string');
  });

  it('PUT network failure (rejected fetch) -> { ok: false, status: 0, error: <message> }, no throw', async () => {
    window.fetch = async (url, opts = {}) => {
      if (opts.method === 'PUT') return Promise.reject(new TypeError('Failed to fetch'));
      return new Response(JSON.stringify(ORG_CONFIG_BODY), { status: 200 });
    };
    const mutate = (config) => {
      const next = structuredClone(config);
      next.permissions.data.push({ path: '/ + **', groups: 'readers@example.com', actions: 'read' });
      return { config: next, changed: true };
    };
    const result = await mutatePermissions('myorg', mutate);
    expect(result.ok).to.equal(false);
    expect(result.status).to.equal(0);
    expect(result.error).to.be.a('string');
  });
});
