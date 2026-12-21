/* eslint-disable no-underscore-dangle */
import { expect } from '@esm-bundle/chai';
import { sendKeys } from '@web/test-runner-commands';
import { baseSchema, DOMParser as PMDOMParser, EditorState, EditorView } from 'da-y-wrapper';
import { setNx, getNx, getNx2, getNx2Api } from '../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

const nextFrame = () => new Promise((r) => { setTimeout(r, 0); });

let buildDocumentPath;
let canvasVersionAdapter;
let getExtensionsBridge;
let canvasBus;
let popoverShow;

before(async () => {
  await import('../../../../../blocks/shared/version/ew-canvas-versions.js');
  ({ buildDocumentPath, canvasVersionAdapter } = await import('../../../../../blocks/canvas/ew-canvas-versions/canvas-version-adapter.js'));
  ({ getExtensionsBridge } = await import('../../../../../blocks/canvas/editor-utils/extensions-bridge.js'));
  ({ canvasBus } = await import('../../../../../blocks/canvas/utils/canvas-bus.js'));
  const popover = customElements.get('nx-popover').prototype;
  popoverShow = popover.show;
  popover.show = () => {};
});

after(() => { customElements.get('nx-popover').prototype.show = popoverShow; });

async function createInstance(props = {}) {
  const inst = document.createElement('ew-canvas-versions');
  inst.adapter = canvasVersionAdapter;
  document.body.appendChild(inst);
  await inst.updateComplete;
  Object.assign(inst, props);
  await inst.updateComplete;
  await nextFrame();
  return inst;
}

const ver = (overrides = {}) => ({ isVersion: true, date: 'Jan 1', time: '10:00', users: [], ...overrides });

const auditGroup = (audits = [{ date: 'Jan 1', time: '09:00', users: [] }]) => ({ date: 'Jan 1', audits });

describe('version image previews', () => {
  let inst;
  afterEach(() => { inst?.remove(); });

  it('resolves media images in a version preview without changing restore content', async () => {
    const dom = document.createElement('div');
    dom.innerHTML = '<p><img src="./media_123.png"></p>';
    inst = document.createElement('ew-canvas-compare');
    Object.assign(inst, { dom, path: '/org/repo/doc.html', label: 'Published' });
    document.body.appendChild(inst);
    await inst.updateComplete;
    expect(inst.shadowRoot.querySelector('.ew-cc-body img').getAttribute('src'))
      .to.equal('https://main--repo--org.stage-preview.da.live/media_123.png');
    expect(dom.querySelector('img').getAttribute('src')).to.equal('./media_123.png');
  });

  it('updates image URLs when switching versions and leaves absolute URLs alone', async () => {
    const dom = document.createElement('div');
    dom.innerHTML = '<p><img src="./media_first.png"><img src="https://example.com/image.png"></p>';
    inst = document.createElement('ew-canvas-compare');
    Object.assign(inst, { dom, path: '/org/repo/doc.html', label: 'First' });
    document.body.appendChild(inst);
    await inst.updateComplete;
    expect(inst.shadowRoot.querySelectorAll('.ew-cc-body img')[1].getAttribute('src'))
      .to.equal('https://example.com/image.png');
    const nextDom = document.createElement('div');
    nextDom.innerHTML = '<p><img src="./media_second.png"></p>';
    inst.dom = nextDom;
    await inst.updateComplete;
    expect(inst.shadowRoot.querySelector('.ew-cc-body img').getAttribute('src'))
      .to.equal('https://main--repo--org.stage-preview.da.live/media_second.png');
    inst.path = '/org/other/doc.html';
    await inst.updateComplete;
    expect(inst.shadowRoot.querySelector('.ew-cc-body img').getAttribute('src'))
      .to.equal('https://main--other--org.stage-preview.da.live/media_second.png');
  });

  it('resolves images in both comparison panes without changing diff content', async () => {
    const diffDom = document.createElement('div');
    diffDom.innerHTML = '<p><del><img src="./media_old.png"></del><ins><img src="./media_new.png"></ins></p>';
    inst = document.createElement('ew-canvas-compare');
    Object.assign(inst, { diffDom, path: '/org/repo/doc.html', label: 'Published', split: true });
    document.body.appendChild(inst);
    await inst.updateComplete;
    const images = inst.shadowRoot.querySelectorAll('.ew-cc-pane img');
    expect([...images].map((img) => img.getAttribute('src'))).to.deep.equal([
      'https://main--repo--org.stage-preview.da.live/media_old.png',
      'https://main--repo--org.stage-preview.da.live/media_new.png',
    ]);
    expect([...diffDom.querySelectorAll('img')].map((img) => img.getAttribute('src')))
      .to.deep.equal(['./media_old.png', './media_new.png']);
  });

  it('scrolls both comparison panes together with matching content aligned', async () => {
    const diffDom = document.createElement('div');
    diffDom.innerHTML = `<p><del>${'Older, much longer text. '.repeat(60)}</del><ins>Short.</ins></p><table><tr><td>Same</td></tr></table>${'<p>Filler</p>'.repeat(30)}`;
    inst = document.createElement('ew-canvas-compare');
    Object.assign(inst, { diffDom, path: '/org/repo/doc.html', label: 'Published', split: true });
    document.body.appendChild(inst);
    await inst.updateComplete;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(await (await fetch('/blocks/shared/version/ew-canvas-compare.css')).text());
    inst.shadowRoot.adoptedStyleSheets = [sheet];
    Object.assign(inst.shadowRoot.querySelector('nx-popover').style, { width: '760px', height: '320px' });

    const split = inst.shadowRoot.querySelector('.ew-cc-split');
    const tables = [...split.querySelectorAll('table')];
    const tableTops = () => tables.map((table) => table.getBoundingClientRect().top);
    expect(tables).to.have.length(2);
    expect(Math.abs(tableTops()[0] - tableTops()[1])).to.be.lessThan(2);
    expect(split.scrollHeight).to.be.greaterThan(split.clientHeight);
    const before = tableTops();
    split.scrollTop = 100;
    expect(tableTops().map((top, i) => before[i] - top)).to.deep.equal([100, 100]);
  });
});

// ─── _filteredVersions ───────────────────────────────────────────────────────

describe('_filteredVersions', () => {
  const ME = 'me@example.com';
  const OTHER = 'other@example.com';
  let inst;
  before(async () => { inst = await createInstance(); });
  after(() => { inst.remove(); });

  it('returns all entries when filter is "all"', () => {
    inst._versions = [ver({ users: [{ email: OTHER }] })];
    inst._filter = 'all';
    inst._imsEmail = ME;
    expect(inst._filteredVersions).to.have.lengthOf(1);
  });

  it('returns all entries when imsEmail is null (IMS unavailable)', () => {
    inst._versions = [ver({ users: [{ email: OTHER }] })];
    inst._filter = 'me';
    inst._imsEmail = null;
    expect(inst._filteredVersions).to.have.lengthOf(1);
  });

  it('keeps version entries whose users include the current email', () => {
    inst._versions = [
      ver({ users: [{ email: ME }] }),
      ver({ users: [{ email: OTHER }] }),
    ];
    inst._filter = 'me';
    inst._imsEmail = ME;
    const result = inst._filteredVersions;
    expect(result).to.have.lengthOf(1);
    expect(result[0].users[0].email).to.equal(ME);
  });

  it('keeps audit groups where any audit entry belongs to the current user', () => {
    inst._versions = [
      auditGroup([{ users: [{ email: ME }] }]),
      auditGroup([{ users: [{ email: OTHER }] }]),
    ];
    inst._filter = 'me';
    inst._imsEmail = ME;
    expect(inst._filteredVersions).to.have.lengthOf(1);
  });
});

// ─── Component behaviour ─────────────────────────────────────────────────────

describe('ew-canvas-versions', () => {
  let inst;
  afterEach(() => {
    inst?.remove(); inst = null;
  });

  it('appends .html to the path component when building the document path', () => {
    expect(buildDocumentPath({ org: 'myorg', site: 'mysite', path: 'docs/page' })).to.equal('/myorg/mysite/docs/page.html');
  });

  it('returns empty string when any hash state field is missing', () => {
    expect(buildDocumentPath({ org: 'myorg', site: 'mysite' })).to.equal('');
    expect(buildDocumentPath(null)).to.equal('');
  });

  it('shows placeholder when no path is set', async () => {
    inst = await createInstance();
    expect(inst.shadowRoot.querySelector('.placeholder')).to.exist;
    expect(inst.shadowRoot.querySelector('.toolbar')).to.not.exist;
  });

  it('does not request a comparison when opening or reopening the panel', async () => {
    const requests = [];
    const unsubscribe = canvasBus.comparisonRequest.subscribe((request) => requests.push(request));
    try {
      inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
      expect(inst.shadowRoot.querySelector('.versionlist')).to.exist;
      expect(requests).to.be.empty;

      inst.remove();
      document.body.appendChild(inst);
      await inst.updateComplete;
      await nextFrame();
      expect(requests).to.be.empty;
    } finally {
      unsubscribe();
    }
  });

  it('opens restore dialog showing the entry label', async () => {
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
    await inst.updateComplete;
    inst.handleRestoreClick(ver({ label: 'Sprint 42' }));
    await inst.updateComplete;
    const dialog = inst.shadowRoot.querySelector('nx-dialog.ew-cv-restore');
    expect(dialog).to.exist;
    expect(dialog.textContent).to.include('Sprint 42');
  });

  it('falls back to entry date in restore dialog when label is absent', async () => {
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
    await inst.updateComplete;
    inst.handleRestoreClick(ver({ date: 'Jan 5', label: undefined }));
    await inst.updateComplete;
    const dialog = inst.shadowRoot.querySelector('nx-dialog.ew-cv-restore');
    expect(dialog.textContent).to.include('Jan 5');
  });

  it('removes restore dialog when handleRestoreCancel is called', async () => {
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
    await inst.updateComplete;
    inst.handleRestoreClick(ver());
    await inst.updateComplete;
    inst.handleRestoreCancel();
    await inst.updateComplete;
    expect(inst.shadowRoot.querySelector('nx-dialog.ew-cv-restore')).to.not.exist;
    expect(inst._restoreEntry).to.be.null;
  });

  it('clicking "Only me" updates aria-pressed and _filter', async () => {
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
    await inst.updateComplete;
    const [allBtn, meBtn] = inst.shadowRoot.querySelectorAll('.seg-btn');
    meBtn.click();
    await inst.updateComplete;
    expect(inst._filter).to.equal('me');
    expect(meBtn.getAttribute('aria-pressed')).to.equal('true');
    expect(allBtn.getAttribute('aria-pressed')).to.equal('false');
  });

  it('handleCloseCompare calls cleanup and clears _compareCtx', async () => {
    inst = await createInstance();
    let cleaned = false;
    inst._compareCtx = {
      previewDom: document.createElement('div'),
      diffDom: null,
      cleanup: () => { cleaned = true; },
      label: 'v1',
      entry: {},
    };
    inst.handleCloseCompare();
    expect(inst._compareCtx).to.be.null;
    expect(cleaned).to.be.true;
  });
});

describe('version comparison labels', () => {
  let inst;
  let versions;
  let savedGet;

  beforeEach(async () => {
    ({ versions } = await getNx2Api());
    savedGet = versions.get;
    versions.get = async () => new Response('<body><main><div><p>Saved content</p></div></main></body>');
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
    inst._buildDiff = async () => ({ dom: document.createElement('div'), cleanup: () => {} });
  });

  afterEach(() => {
    inst?.handleCloseCompare();
    inst?.remove();
    versions.get = savedGet;
  });

  async function comparison() {
    await inst.updateComplete;
    const compare = inst.shadowRoot.querySelector('ew-canvas-compare');
    await compare.updateComplete;
    return compare;
  }

  it('distinguishes identically named versions published on the same day', async () => {
    for (const time of ['10:00', '11:00']) {
      await inst.handleCompare(new Event('click'), ver({ label: 'Published', time }));
      const compare = await comparison();
      const label = `Published (Jan 1, ${time})`;
      expect([...compare.shadowRoot.querySelectorAll('.ew-cc-chip')].map((chip) => chip.textContent))
        .to.deep.equal([label, 'Current']);
      expect(compare.shadowRoot.querySelector('nx-popover').getAttribute('aria-label'))
        .to.equal(`Compare with ${label}`);
    }
  });

  it('keeps the dated label when switching from preview to comparison', async () => {
    await inst.handlePreview(new Event('click'), ver({ label: 'Sprint 42' }));
    let compare = await comparison();
    expect(compare.shadowRoot.querySelector('.ew-cc-chip').textContent)
      .to.equal('Sprint 42 (Jan 1, 10:00)');

    await inst.handleToggleCompareSplit();
    compare = await comparison();
    expect([...compare.shadowRoot.querySelectorAll('.ew-cc-chip')].map((chip) => chip.textContent))
      .to.deep.equal(['Sprint 42 (Jan 1, 10:00)', 'Current']);
  });

  it('uses the date and time without an empty title for unnamed versions', async () => {
    await inst.handleCompare(new Event('click'), ver({ label: '' }));
    const compare = await comparison();
    expect([...compare.shadowRoot.querySelectorAll('.ew-cc-chip')].map((chip) => chip.textContent))
      .to.deep.equal(['Jan 1, 10:00', 'Current']);
  });
});

describe('version comparison direction', () => {
  let inst;
  let view;
  let savedView;
  let versions;
  let savedGet;

  beforeEach(async () => {
    savedView = getExtensionsBridge().view;
    const currentDom = new DOMParser().parseFromString('<p>Introduction</p><h2>Added chapter</h2>', 'text/html').body;
    view = new EditorView(document.body, {
      state: EditorState.create({
        schema: baseSchema,
        doc: PMDOMParser.fromSchema(baseSchema).parse(currentDom),
      }),
    });
    getExtensionsBridge().view = view;
    ({ versions } = await getNx2Api());
    savedGet = versions.get;
    versions.get = async () => new Response('<body><main><div><p>Introduction</p><h2>Removed chapter</h2></div></main></body>');
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
  });

  afterEach(() => {
    inst?.handleCloseCompare();
    inst?.remove();
    view?.destroy();
    getExtensionsBridge().view = savedView;
    versions.get = savedGet;
  });

  it('compares earlier content on the left against current additions on the right without edits', async () => {
    const label = 'Last previewed';
    const originalDoc = view.state.doc;
    await inst.handleCompare(new Event('click'), ver({ label }));
    await inst.updateComplete;
    const compare = inst.shadowRoot.querySelector('ew-canvas-compare');
    await compare.updateComplete;
    const { previewDom } = inst._compareCtx;
    const originalVersion = previewDom.innerHTML;

    const panes = [...compare.shadowRoot.querySelectorAll('.ew-cc-pane')];
    const earlier = panes.filter((_, i) => i % 2 === 0);
    const current = panes.filter((_, i) => i % 2 === 1);
    expect(earlier.map((pane) => pane.textContent).join(' '))
      .to.include('Removed chapter').and.not.include('Added');
    expect(current.map((pane) => pane.textContent).join(' '))
      .to.include('Added chapter').and.not.include('Removed');
    expect(earlier.some((pane) => pane.querySelector('del'))).to.be.true;
    expect(current.some((pane) => pane.querySelector('ins'))).to.be.true;

    expect(view.state.doc === originalDoc).to.be.true;
    compare.shadowRoot.querySelector('.ew-cc-close-btn').click();
    await inst.updateComplete;
    expect(inst._compareCtx).to.be.null;
    expect(view.state.doc === originalDoc).to.be.true;
    expect(previewDom.innerHTML).to.equal(originalVersion);
  });
});

describe('version history refresh', () => {
  const path = '/refreshorg/refreshsite/page.html';
  const old = {
    url: '/versionsource/refreshorg/refreshsite/old.html',
    timestamp: 1000,
    label: 'Older version',
    users: [{ email: 'me@example.com' }],
  };
  const latest = {
    url: '/versionsource/refreshorg/refreshsite/latest.html',
    timestamp: 2000,
    label: 'Previewed',
    users: [{ email: 'other@example.com' }],
  };
  let inst;
  let savedFetch;
  let toasts;
  let hashChange;
  let initIms;

  before(async () => {
    ({ toasts } = await import(`${getNx2()}/blocks/shared/toast/toast.js`));
    ({ hashChange } = await import(`${getNx()}/utils/utils.js`));
    ({ initIms } = await import('../../../../../blocks/shared/utils.js'));
    await initIms();
    await getNx2Api();
  });

  beforeEach(() => { savedFetch = window.fetch; });

  afterEach(() => {
    inst?.getHeaderActions().remove();
    inst?.remove();
    inst = null;
    window.fetch = savedFetch;
    toasts.length = 0;
    hashChange._set({});
    getExtensionsBridge().view = null;
  });

  function mockList(respond) {
    window.fetch = (url, opts) => {
      if (url.includes('/ping/refreshorg/refreshsite')) {
        return Promise.resolve(new Response('', { status: 200 }));
      }
      if (url.includes('/versionlist/refreshorg/refreshsite/')) return respond(url);
      // Admin log (publish events) is best effort; keep it off the network.
      if (url.includes('/log/refreshorg/refreshsite/')) return Promise.resolve(new Response('', { status: 404 }));
      return savedFetch(url, opts);
    };
  }

  const response = (entries) => new Response(JSON.stringify(entries), { status: 200 });

  async function waitFor(check) {
    const deadline = Date.now() + 2000;
    while (!check()) {
      if (Date.now() > deadline) throw new Error('Version history did not finish updating.');
      await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
    await inst.updateComplete;
  }

  it('mounts Refresh in the tool-panel header and reuses it when switching views', async () => {
    await import('../../../../../blocks/shared/tool-panel/tool-panel.js');
    inst = await createInstance({ path, _versions: [ver(old)] });
    const panel = document.createElement('da-tool-panel');
    panel.pendingView = 'versions';
    panel.views = [
      { id: 'versions', label: 'Versions', firstParty: true, load: async () => inst },
      { id: 'other', label: 'Other', firstParty: true, load: async () => document.createElement('div') },
    ];
    document.body.append(panel);
    try {
      const button = inst.getHeaderActions();
      await waitFor(() => panel.shadowRoot.querySelector('.tool-panel-header-actions')?.contains(button));
      inst.path = path;
      await inst.updateComplete;
      expect(inst.shadowRoot.querySelector('.toolbar').contains(button)).to.be.false;
      await panel.showPanel('other');
      await panel.updateComplete;
      expect(button.isConnected).to.be.false;
      await panel.showPanel('versions');
      await panel.updateComplete;
      expect(panel.shadowRoot.querySelector('.tool-panel-header-actions').contains(button)).to.be.true;
      expect(inst.getHeaderActions()).to.equal(button);
      expect(button.classList.contains('nx-action-btn-icon')).to.be.true;
      expect(button.classList.contains('nx-btn-sm')).to.be.true;
    } finally {
      panel.remove();
    }
  });

  it('keeps header Refresh inactive until a document is selected', async () => {
    inst = await createInstance();
    const button = inst.getHeaderActions();
    expect(button.getAttribute('aria-disabled')).to.equal('true');
    button.click();
    expect(inst._refreshing).to.not.be.true;
    inst.path = path;
    await inst.updateComplete;
    expect(button.getAttribute('aria-disabled')).to.equal('false');
  });

  it('offers a labelled refresh action and keeps history visible while loading', async () => {
    let finish;
    let calls = 0;
    mockList(() => {
      calls += 1;
      return new Promise((resolve) => { finish = resolve; });
    });
    const entries = [ver(old)];
    inst = await createInstance({ path, _versions: entries });
    const list = inst.shadowRoot.querySelector('.versionlist');
    const button = inst.getHeaderActions();
    document.body.append(button);
    expect(inst.getHeaderActions()).to.equal(button);
    expect(button.querySelector('use').getAttribute('href')).to.equal('/img/icons/s2-icon-refresh-20-n.svg#icon');
    expect(inst.shadowRoot.querySelector('.refresh-btn')).to.not.exist;
    expect(button.getAttribute('aria-label')).to.equal('Refresh version history');
    button.focus();
    await sendKeys({ press: 'Enter' });
    await nextFrame();
    await inst.updateComplete;
    expect(button.getAttribute('aria-disabled')).to.equal('true');
    expect(document.activeElement).to.equal(button);
    expect(button.querySelector('.nx-loading-spinner')).to.exist;
    expect(inst.shadowRoot.querySelector('.versionlist')).to.equal(list);
    expect(inst._versions).to.equal(entries);
    button.click();
    await sendKeys({ press: 'Enter' });
    expect(calls).to.equal(1);
    finish(response([latest, old]));
    await waitFor(() => !inst._refreshing);
    expect(inst._versions.map((entry) => entry.label)).to.deep.equal(['Previewed', 'Older version']);
    expect(button.getAttribute('aria-disabled')).to.equal('false');
    expect(document.activeElement).to.equal(button);
    expect(inst.shadowRoot.querySelector('.ew-canvas-versions').getAttribute('aria-busy')).to.equal('false');
  });

  it('does not steal focus when the user moves during refresh', async () => {
    let finish;
    mockList(() => new Promise((resolve) => { finish = resolve; }));
    inst = await createInstance({ path, _versions: [ver(old)] });
    const button = inst.getHeaderActions();
    document.body.append(button);
    const filter = inst.shadowRoot.querySelector('.seg-btn');
    button.focus();
    button.click();
    await nextFrame();
    filter.focus();
    finish(response([latest, old]));
    await waitFor(() => !inst._refreshing);
    expect(inst.shadowRoot.activeElement).to.equal(filter);
  });

  it('accepts a version-created event while a manual refresh is pending', async () => {
    const pending = [];
    mockList(() => new Promise((resolve) => { pending.push(resolve); }));
    inst = await createInstance({ path, _versions: [ver(old)] });
    inst.getHeaderActions().click();
    await nextFrame();
    document.dispatchEvent(new CustomEvent('nx-version-created', { detail: { path } }));
    await nextFrame();
    expect(pending).to.have.lengthOf(2);
    pending[1](response([latest, old]));
    await waitFor(() => !inst._refreshing);
    pending[0](response([old]));
    await nextFrame();
    expect(inst._versions[0].label).to.equal('Previewed');
  });

  it('automatically reloads history on successful version creation for this document', async () => {
    let calls = 0;
    mockList(() => {
      calls += 1;
      return Promise.resolve(response([latest, old]));
    });
    inst = await createInstance({ path, _versions: [ver(old)] });
    document.dispatchEvent(new CustomEvent('nx-version-created', { detail: { path } }));
    await nextFrame();
    await inst.updateComplete;
    expect(calls).to.equal(1);
    expect(inst._versions[0].label).to.equal('Previewed');
  });

  it('reloads history after saving a named version through the form', async () => {
    let listCalls = 0;
    let createCalls = 0;
    const saved = { ...latest, label: 'Saved version' };
    mockList(() => {
      listCalls += 1;
      return Promise.resolve(response([saved, old]));
    });
    const listFetch = window.fetch;
    window.fetch = (url, opts) => {
      if (url.includes('/versionsource/refreshorg/refreshsite/page.html') && opts?.method === 'POST') {
        createCalls += 1;
        return Promise.resolve(new Response('', { status: 201 }));
      }
      return listFetch(url, opts);
    };
    getExtensionsBridge().view = { editable: true };
    inst = await createInstance({ path, _versions: [ver(old)] });
    inst.handleNew();
    await inst.updateComplete;
    inst.shadowRoot.querySelector('.nx-input').value = 'Saved version';
    inst.shadowRoot.querySelector('.ew-cv-new-row').requestSubmit();
    await waitFor(() => listCalls === 1 && !inst._refreshing);
    expect(createCalls).to.equal(1);
    expect(inst._newVersion).to.be.null;
    expect(inst.shadowRoot.querySelector('.ew-cv-new-row')).to.not.exist;
    expect(inst._versions[0].label).to.equal('Saved version');
  });

  it('keeps manual and automatic refresh available to read-only users', async () => {
    let calls = 0;
    mockList(() => {
      calls += 1;
      return Promise.resolve(response([latest, old]));
    });
    getExtensionsBridge().view = { editable: false };
    inst = await createInstance({ path, _versions: [ver(old)] });
    expect(inst.shadowRoot.querySelector('button[aria-label="Create version"]')).to.not.exist;
    inst.getHeaderActions().click();
    await waitFor(() => calls === 1 && !inst._refreshing);
    expect(inst._versions[0].label).to.equal('Previewed');
    document.dispatchEvent(new CustomEvent('nx-version-created', { detail: { path } }));
    await waitFor(() => calls === 2 && !inst._refreshing);
    expect(inst._versions[0].label).to.equal('Previewed');
    expect(inst.shadowRoot.querySelector('button[aria-label="Create version"]')).to.not.exist;
  });

  it('does not refresh for another document or after disconnection', async () => {
    let calls = 0;
    mockList(() => {
      calls += 1;
      return Promise.resolve(response([latest, old]));
    });
    getExtensionsBridge().view = { editable: false };
    inst = await createInstance({ path, _versions: [ver(old)] });
    document.dispatchEvent(new CustomEvent('nx-version-created', { detail: { path: '/refreshorg/refreshsite/other.html' } }));
    inst.remove();
    getExtensionsBridge().view = { editable: true };
    canvasBus.editorHtmlState.emit('<body></body>');
    document.dispatchEvent(new CustomEvent('nx-version-created', { detail: { path } }));
    await nextFrame();
    expect(calls).to.equal(0);
    expect(inst._canWrite).to.be.false;
  });

  it('fetches other authors versions while retaining the Only me filter', async () => {
    mockList(() => Promise.resolve(response([latest, old])));
    inst = await createInstance({ path, _versions: [ver(old)], _filter: 'me' });
    await initIms();
    inst._imsEmail = 'me@example.com';
    await inst._refreshVersions();
    expect(inst._versions).to.have.lengthOf(2);
    expect(inst._filter).to.equal('me');
    expect(inst._filteredVersions.map((entry) => entry.label)).to.deep.equal(['Older version']);
    inst._setFilter('all');
    await inst.updateComplete;
    expect(inst.shadowRoot.textContent).to.include('Previewed');
  });

  it('keeps version rows, expanded changes, focus, and document content intact', async () => {
    const audit = { timestamp: 500, date: 'Jan 1', time: '09:00', users: [] };
    mockList(() => Promise.resolve(response([latest, old, audit])));
    const view = {
      editable: true,
      state: { doc: 'shared content' },
      dispatch: () => {
        throw new Error('History refresh must not dispatch an editor transaction.');
      },
    };
    getExtensionsBridge().view = view;
    inst = await createInstance({ path, _versions: [ver(old), auditGroup([audit])] });
    const row = inst.shadowRoot.querySelector('.is-version');
    const details = inst.shadowRoot.querySelector('details');
    details.open = true;
    const trigger = row.querySelector('.version-row');
    trigger.focus();
    inst._compareTrigger = trigger;
    await inst._refreshVersions();
    expect([...inst.shadowRoot.querySelectorAll('.is-version')]).to.include(row);
    expect(inst.shadowRoot.querySelector('details')).to.equal(details);
    expect(details.open).to.be.true;
    expect(inst.shadowRoot.activeElement).to.equal(trigger);
    expect(inst._compareTrigger).to.equal(trigger);
    expect(getExtensionsBridge().view).to.equal(view);
    expect(view.state.doc).to.equal('shared content');
  });

  it('preserves an open comparison, restore dialog, and unsaved version name', async () => {
    mockList(() => Promise.resolve(response([latest, old])));
    getExtensionsBridge().view = { editable: true };
    inst = await createInstance({ path, _versions: [ver(old)] });
    inst.handleNew();
    const previewDom = document.createElement('div');
    previewDom.textContent = 'Earlier content';
    const comparison = { previewDom, label: 'Older version', entry: old };
    inst._compareCtx = comparison;
    inst._restoreEntry = old;
    await inst.updateComplete;
    const input = inst.shadowRoot.querySelector('.nx-input');
    input.value = 'Unsubmitted name';
    await inst._refreshVersions();
    expect(inst._compareCtx).to.equal(comparison);
    expect(inst._restoreEntry).to.equal(old);
    expect(inst.shadowRoot.querySelector('.nx-input')).to.equal(input);
    expect(input.value).to.equal('Unsubmitted name');
  });

  it('preserves existing rows without programmatic scroll correction when new versions arrive', async () => {
    const entries = Array.from({ length: 20 }, (_, index) => ({ ...old, url: `/versionsource/refreshorg/refreshsite/v${index}.html`, timestamp: 1000 - index }));
    mockList(() => Promise.resolve(response([latest, ...entries])));
    inst = await createInstance({ path, _versions: entries.map((entry) => ver(entry)) });
    const list = inst.shadowRoot.querySelector('.versionlist');
    const rows = [...list.children];
    Object.defineProperty(list, 'scrollTop', { set() { throw new Error('History refresh must leave scroll anchoring to the browser.'); } });
    await inst._refreshVersions();
    expect(inst.shadowRoot.querySelector('.versionlist')).to.equal(list);
    expect([...list.children]).to.include.members(rows);
    expect(list.children).to.have.lengthOf(rows.length + 1);
    expect(inst._versions[0].label).to.equal('Previewed');
  });

  it('retains last loaded history and reports a refresh failure', async () => {
    mockList(() => Promise.resolve(new Response('', { status: 500 })));
    const entries = [ver(old)];
    inst = await createInstance({ path, _versions: entries });
    await inst._refreshVersions();
    await nextFrame();
    expect(inst._versions).to.equal(entries);
    expect(inst.shadowRoot.textContent).to.include('Older version');
    expect(inst._refreshing).to.be.false;
    expect(toasts.at(-1)).to.deep.equal({ text: 'Could not load version history. Please try again.', variant: 'error' });
  });

  it('shows an initial load error rather than an empty history and allows retry', async () => {
    mockList(() => Promise.resolve(new Response('', { status: 403 })));
    inst = await createInstance({ path });
    await inst._load();
    await nextFrame();
    await inst.updateComplete;
    expect(inst._versions).to.be.undefined;
    expect(inst.shadowRoot.querySelector('[role="alert"]').textContent).to.include('Use Refresh');
    expect(inst.getHeaderActions().getAttribute('aria-disabled')).to.equal('false');
    mockList(() => Promise.resolve(response([latest, old])));
    await inst._refreshVersions();
    expect(inst._loadError).to.be.false;
    expect(inst._versions).to.have.lengthOf(2);
  });

  it('ignores an older request that finishes after a newer refresh', async () => {
    const pending = [];
    mockList(() => new Promise((resolve) => { pending.push(resolve); }));
    inst = await createInstance({ path, _versions: [ver(old)] });
    const first = inst._refreshVersions();
    await nextFrame();
    const second = inst._refreshVersions();
    await nextFrame();
    pending[1](response([latest, old]));
    await second;
    pending[0](response([old]));
    await first;
    expect(inst._versions[0].label).to.equal('Previewed');
  });

  it('does not apply a previous document response after navigation', async () => {
    let finish;
    mockList((url) => (url.endsWith('/page.html')
      ? new Promise((resolve) => { finish = resolve; })
      : Promise.resolve(response([]))));
    inst = await createInstance({ path, _versions: [ver(old)] });
    const refreshing = inst._refreshVersions();
    await nextFrame();
    hashChange._set({ org: 'refreshorg', site: 'refreshsite', path: 'other' });
    await nextFrame();
    finish(response([latest, old]));
    await refreshing;
    await waitFor(() => inst._versions !== undefined);
    expect(inst.path).to.equal('/refreshorg/refreshsite/other.html');
    expect(inst._versions).to.deep.equal([]);
  });

  it('discards pending results when the component disconnects', async () => {
    let finish;
    mockList(() => new Promise((resolve) => { finish = resolve; }));
    const entries = [ver(old)];
    inst = await createInstance({ path, _versions: entries });
    const refreshing = inst._refreshVersions();
    await nextFrame();
    inst.remove();
    finish(response([latest, old]));
    await refreshing;
    expect(inst._versions).to.equal(entries);
    expect(inst._refreshing).to.be.false;
  });
});

// ─── Create-version form ─────────────────────────────────────────────────────

describe('create-version form', () => {
  let inst;
  beforeEach(() => {
    getExtensionsBridge().view = { editable: true };
  });
  afterEach(() => {
    getExtensionsBridge().view = null;
    inst?.remove(); inst = null;
  });

  it('handleNew opens the form with a prefilled, focused, selected input', async () => {
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
    await inst.updateComplete;
    inst.handleNew();
    await inst.updateComplete;
    const input = inst.shadowRoot.querySelector('.nx-input');
    expect(input).to.exist;
    expect(input.value).to.equal(`Version ${inst._newVersion.date}`);
    expect(inst.shadowRoot.activeElement).to.equal(input);
    expect(input.selectionStart).to.equal(0);
    expect(input.selectionEnd).to.equal(input.value.length);
  });

  it('handleCancel closes the form back to the Current row', async () => {
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
    await inst.updateComplete;
    inst.handleNew();
    await inst.updateComplete;
    inst.handleCancel();
    await inst.updateComplete;
    expect(inst._newVersion).to.be.null;
    expect(inst.shadowRoot.querySelector('.nx-input')).to.not.exist;
    expect(inst.shadowRoot.querySelector('.versionname').textContent).to.equal('Current');
  });

  it('pressing Escape in the form cancels it', async () => {
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
    await inst.updateComplete;
    inst.handleNew();
    await inst.updateComplete;
    const form = inst.shadowRoot.querySelector('.ew-cv-new-row');
    form.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await inst.updateComplete;
    expect(inst._newVersion).to.be.null;
    expect(inst.shadowRoot.querySelector('.nx-input')).to.not.exist;
  });

  it('pressing a non-Escape key in the form leaves it open', async () => {
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
    await inst.updateComplete;
    inst.handleNew();
    await inst.updateComplete;
    const form = inst.shadowRoot.querySelector('.ew-cv-new-row');
    form.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await inst.updateComplete;
    expect(inst._newVersion).to.not.be.null;
    expect(inst.shadowRoot.querySelector('.nx-input')).to.exist;
  });

  it('while saving, disables the actions, makes the input read-only, and swaps Save for a labelled spinner', async () => {
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
    await inst.updateComplete;
    inst.handleNew();
    inst._savingVersion = true;
    await inst.updateComplete;
    const input = inst.shadowRoot.querySelector('.nx-input');
    const saveBtn = inst.shadowRoot.querySelector('.ew-cv-save-btn');
    const cancelBtn = inst.shadowRoot.querySelector('.ew-cv-new-actions .nx-action-btn-icon');
    expect(input.readOnly).to.be.true;
    expect(input.disabled).to.be.false;
    expect(cancelBtn.disabled).to.be.true;
    expect(saveBtn.disabled).to.be.true;
    expect(saveBtn.getAttribute('aria-label')).to.equal('Saving');
    expect(saveBtn.querySelector('.nx-loading-spinner')).to.exist;
  });
});

// ─── Create version permission gating ───────────────────────────────────────

describe('create version permission gating', () => {
  let inst;

  afterEach(() => {
    getExtensionsBridge().view = null;
    canvasBus.editorHtmlState.emit('');
    inst?.remove(); inst = null;
  });

  it('hides the create button and hint and ignores handleNew for read-only users', async () => {
    getExtensionsBridge().view = { editable: false };
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [ver()] });
    expect(inst.shadowRoot.querySelector('.versionlist') !== null).to.be.true;
    expect(inst.shadowRoot.querySelector('button[aria-label="Create version"]') === null).to.be.true;
    expect(inst.shadowRoot.querySelector('.da-hint') === null).to.be.true;
    inst.handleNew();
    await inst.updateComplete;
    expect(inst.shadowRoot.querySelector('li.is-new') === null).to.be.true;
  });

  it('shows the create button and hint and opens the form for writers', async () => {
    getExtensionsBridge().view = { editable: true };
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [ver()] });
    expect(inst.shadowRoot.querySelector('.da-hint') !== null).to.be.true;
    const btn = inst.shadowRoot.querySelector('button[aria-label="Create version"]');
    expect(btn).to.exist;
    btn.click();
    await inst.updateComplete;
    expect(inst.shadowRoot.querySelector('li.is-new') !== null).to.be.true;
  });

  it('shows the create button and hint once a writable view loads', async () => {
    getExtensionsBridge().view = null;
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [ver()] });
    expect(inst.shadowRoot.querySelector('button[aria-label="Create version"]') === null).to.be.true;
    getExtensionsBridge().view = { editable: true };
    canvasBus.editorHtmlState.emit('<body></body>');
    await inst.updateComplete;
    expect(inst.shadowRoot.querySelector('button[aria-label="Create version"]') !== null).to.be.true;
    expect(inst.shadowRoot.querySelector('.da-hint') !== null).to.be.true;
  });

  it('hides the create button when the view is torn down', async () => {
    getExtensionsBridge().view = { editable: true };
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [ver()] });
    expect(inst.shadowRoot.querySelector('button[aria-label="Create version"]') !== null).to.be.true;
    getExtensionsBridge().view = null;
    canvasBus.editorHtmlState.emit('');
    await inst.updateComplete;
    expect(inst.shadowRoot.querySelector('button[aria-label="Create version"]') === null).to.be.true;
  });
});

// ─── Restore menu permission gating ─────────────────────────────────────────

describe('version menu restore gating', () => {
  let inst;

  afterEach(() => {
    getExtensionsBridge().view = null;
    inst?.remove(); inst = null;
  });

  async function hasRestoreButton() {
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [ver()] });
    await inst.updateComplete;
    const items = inst.shadowRoot.querySelector('nx-menu')?.items ?? [];
    return items.some((i) => i.id === 'restore');
  }

  it('omits Restore when there is no editor view', async () => {
    expect(await hasRestoreButton()).to.be.false;
  });

  it('omits Restore when the editor view is read-only', async () => {
    getExtensionsBridge().view = { editable: false };
    expect(await hasRestoreButton()).to.be.false;
  });

  it('includes Restore when the editor view is writable', async () => {
    getExtensionsBridge().view = { editable: true };
    expect(await hasRestoreButton()).to.be.true;
  });
});

// ─── handleToggleCompareSplit — lazy diff build ─────────────────────────────

describe('handleToggleCompareSplit', () => {
  let inst;
  afterEach(() => {
    inst?.remove();
    inst = null;
  });

  it('builds the diff dom on first toggle and flips _compareSplit on', async () => {
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
    await inst.updateComplete;
    const previewDom = document.createElement('div');
    const noop = () => { };
    inst._compareCtx = {
      snapshot: previewDom, previewDom, diffDom: null, cleanup: noop, label: 'v1', entry: {},
    };
    inst._compareSplit = false;
    const fakeDiffDom = document.createElement('div');
    let buildCalls = 0;
    inst._buildDiff = async (body) => {
      buildCalls += 1;
      expect(body).to.equal(previewDom);
      return { dom: fakeDiffDom, cleanup: () => { } };
    };

    await inst.handleToggleCompareSplit();

    expect(buildCalls).to.equal(1);
    expect(inst._compareCtx.diffDom).to.equal(fakeDiffDom);
    expect(inst._compareSplit).to.be.true;
  });

  it('does not rebuild the diff on a later toggle once already built', async () => {
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
    await inst.updateComplete;
    const diffDom = document.createElement('div');
    const previewDom = document.createElement('div');
    const noop = () => { };
    inst._compareCtx = { previewDom, diffDom, cleanup: noop, label: 'v1', entry: {} };
    inst._compareSplit = true;
    let buildCalls = 0;
    inst._buildDiff = async () => {
      buildCalls += 1;
      return { dom: document.createElement('div'), cleanup: noop };
    };

    await inst.handleToggleCompareSplit();

    expect(buildCalls).to.equal(0);
    expect(inst._compareSplit).to.be.false;
    expect(inst._compareCtx.diffDom).to.equal(diffDom);
  });

  it('does nothing when there is no active compare context', async () => {
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
    await inst.updateComplete;
    inst._compareCtx = null;
    inst._compareSplit = false;

    await inst.handleToggleCompareSplit();

    expect(inst._compareSplit).to.be.false;
  });

  it('leaves diffDom unset and split off when the diff build fails', async () => {
    inst = await createInstance({ path: '/org/site/doc.html', _versions: [] });
    await inst.updateComplete;
    const previewDom = document.createElement('div');
    inst._compareCtx = { previewDom, diffDom: null, cleanup: () => { }, label: 'v1', entry: {} };
    inst._compareSplit = false;
    inst._buildDiff = async () => null;

    await inst.handleToggleCompareSplit();

    expect(inst._compareCtx.diffDom).to.be.null;
    expect(inst._compareSplit).to.be.false;
  });
});

describe('ew-canvas-versions with another editor adapter', () => {
  const entry = { isVersion: true, label: 'v1', date: 'Jan 1', time: '10:00', users: [] };
  let versionsPanel;
  let pathCallback;
  let calls;

  // A fresh adapter per test, so an overridden method never leaks into the next one.
  function createAdapter(overrides = {}) {
    return {
      subscribePath(callback) { pathCallback = callback; return () => {}; },
      canWrite: () => true,
      subscribeCanWrite: () => () => {},
      async loadVersion(path, { label }) {
        calls.push(['load', path, label]);
        return { json: label };
      },
      previewDom({ json }) {
        const dom = document.createElement('div');
        dom.textContent = `preview ${json}`;
        return dom;
      },
      async buildDiff({ json }) {
        calls.push(['diff', json]);
        const dom = document.createElement('div');
        dom.innerHTML = `<div><del>current</del><ins>${json}</ins></div>`;
        return { dom, cleanup: () => {} };
      },
      getCompareArea: () => [],
      async restore({ json }) {
        calls.push(['restore', json]);
        return json !== 'broken';
      },
      ...overrides,
    };
  }

  async function openVersionsPanel(overrides) {
    versionsPanel = document.createElement('ew-canvas-versions');
    versionsPanel.adapter = createAdapter(overrides);
    document.body.append(versionsPanel);
    await versionsPanel.updateComplete;
    Object.assign(versionsPanel, { path: '/org/site/doc.json', _versions: [entry] });
    await versionsPanel.updateComplete;
  }

  function deferred() {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    return { promise, resolve };
  }

  beforeEach(() => { calls = []; });

  afterEach(() => versionsPanel?.remove());

  it('previews a version through the adapter', async () => {
    await openVersionsPanel();
    await versionsPanel.handlePreview(new Event('click'), entry);
    await versionsPanel.updateComplete;
    const compare = versionsPanel.shadowRoot.querySelector('ew-canvas-compare');
    await compare.updateComplete;
    expect(compare.shadowRoot.querySelector('.ew-cc-body').textContent).to.equal('preview v1');
    expect(calls).to.deep.equal([['load', '/org/site/doc.json', 'v1']]);
  });

  it('compares a version side by side through the adapter', async () => {
    await openVersionsPanel();
    await versionsPanel.handlePreview(new Event('click'), entry);
    await versionsPanel.handleToggleCompareSplit();
    await versionsPanel.updateComplete;
    const compare = versionsPanel.shadowRoot.querySelector('ew-canvas-compare');
    await compare.updateComplete;
    expect([...compare.shadowRoot.querySelectorAll('.ew-cc-pane')].map((pane) => pane.textContent))
      .to.deep.equal(['current', 'v1']);
    expect(calls.at(-1)).to.deep.equal(['diff', 'v1']);
  });

  it('restores the loaded version through the adapter', async () => {
    await openVersionsPanel();
    await versionsPanel.handlePreview(new Event('click'), entry);
    versionsPanel.handleRestoreFromCompare();
    await versionsPanel.handleRestoreConfirm();
    expect(calls.at(-1)).to.deep.equal(['restore', 'v1']);
    expect(versionsPanel._compareCtx).to.equal(null);
  });

  it('does not restore when the document changes while the version loads', async () => {
    const load = deferred();
    await openVersionsPanel({ loadVersion: () => load.promise });
    versionsPanel.handleRestoreClick(entry);
    const restoring = versionsPanel.handleRestoreConfirm();
    pathCallback('/org/site/other.json');
    load.resolve({ json: 'v1' });
    await restoring;
    expect(calls.some(([name]) => name === 'restore')).to.equal(false);
  });

  it('does not restore when the panel closes while the version loads', async () => {
    const load = deferred();
    await openVersionsPanel({ loadVersion: () => load.promise });
    versionsPanel.handleRestoreClick(entry);
    const restoring = versionsPanel.handleRestoreConfirm();
    versionsPanel.remove();
    load.resolve({ json: 'v1' });
    await restoring;
    expect(calls.some(([name]) => name === 'restore')).to.equal(false);
  });

  it('leaves the next document alone when it changes during restore', async () => {
    const { toasts } = await import(`${getNx2()}/blocks/shared/toast/toast.js`);
    toasts.length = 0;
    const restore = deferred();
    await openVersionsPanel({ restore: () => restore.promise });
    await versionsPanel.handlePreview(new Event('click'), entry);
    versionsPanel.handleRestoreFromCompare();
    const restoring = versionsPanel.handleRestoreConfirm();
    await nextFrame();
    pathCallback('/org/site/other.json');
    await versionsPanel.handlePreview(new Event('click'), entry);
    const nextCompare = versionsPanel._compareCtx;
    restore.resolve(false);
    await restoring;
    expect(versionsPanel._compareCtx).to.equal(nextCompare);
    await nextFrame();
    expect(toasts.length).to.equal(0);
  });

  it('does not open a version that finishes loading after the document changes', async () => {
    const load = deferred();
    await openVersionsPanel({ loadVersion: () => load.promise });
    const opening = versionsPanel.handlePreview(new Event('click'), entry);
    pathCallback('/org/site/other.json');
    load.resolve({ json: 'v1' });
    await opening;
    expect(versionsPanel._compareCtx).to.equal(null);
  });

  it('drops a side-by-side diff that finishes after the compare closes', async () => {
    const diff = deferred();
    let cleaned = false;
    await openVersionsPanel({ buildDiff: () => diff.promise });
    await versionsPanel.handlePreview(new Event('click'), entry);
    const toggling = versionsPanel.handleToggleCompareSplit();
    versionsPanel.handleCloseCompare();
    diff.resolve({ dom: document.createElement('div'), cleanup: () => { cleaned = true; } });
    await toggling;
    expect(versionsPanel._compareCtx).to.equal(null);
    expect(versionsPanel._compareSplit).to.not.equal(true);
    expect(cleaned).to.equal(true);
  });

  it('drops a side-by-side diff that finishes after the panel closes', async () => {
    const diff = deferred();
    let cleaned = false;
    await openVersionsPanel({ buildDiff: () => diff.promise });
    await versionsPanel.handlePreview(new Event('click'), entry);
    const opened = versionsPanel._compareCtx;
    const toggling = versionsPanel.handleToggleCompareSplit();
    versionsPanel.remove();
    diff.resolve({ dom: document.createElement('div'), cleanup: () => { cleaned = true; } });
    await toggling;
    expect(versionsPanel._compareCtx).to.equal(opened);
    expect(versionsPanel._compareSplit).to.not.equal(true);
    expect(cleaned).to.equal(true);
  });

  it('reports a failed restore and keeps the compare open', async () => {
    const { toasts } = await import(`${getNx2()}/blocks/shared/toast/toast.js`);
    toasts.length = 0;
    await openVersionsPanel();
    const broken = { ...entry, label: 'broken' };
    await versionsPanel.handlePreview(new Event('click'), broken);
    versionsPanel.handleRestoreFromCompare();
    await versionsPanel.handleRestoreConfirm();
    expect(calls.at(-1)).to.deep.equal(['restore', 'broken']);
    expect(versionsPanel._compareCtx).to.not.equal(null);
    await nextFrame();
    expect(toasts.at(-1)?.text).to.equal('Could not restore the selected version.');
    toasts.length = 0;
  });

  it('hides the shortcut hint when the editor has no shortcut', async () => {
    await openVersionsPanel();
    expect(versionsPanel.shadowRoot.querySelector('.da-hint')).to.equal(null);
  });

  it('follows the document the adapter reports', async () => {
    await openVersionsPanel();
    await versionsPanel.handlePreview(new Event('click'), entry);
    pathCallback('');
    await versionsPanel.updateComplete;
    expect(versionsPanel.path).to.equal('');
    expect(versionsPanel._compareCtx).to.equal(null);
  });
});

describe('canvas version adapter', () => {
  let trackingPluginKey;
  let makeView;
  const paragraph = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

  before(async () => {
    ({ trackingPluginKey } = await import('../../../../../blocks/canvas/editor-utils/prose-diff.js'));
    ({ makeView } = await import('../test-helpers.js'));
  });

  afterEach(() => { getExtensionsBridge().view = null; });

  it('replaces the document with the version, untracked by the diff', () => {
    const view = makeView({ type: 'doc', content: [paragraph('current')] });
    let dispatched;
    const { dispatch } = view;
    view.dispatch = (transaction) => {
      dispatched = transaction;
      dispatch(transaction);
    };
    getExtensionsBridge().view = view;
    const version = document.createElement('div');
    version.innerHTML = '<p>restored</p>';

    expect(canvasVersionAdapter.restore(version)).to.equal(true);

    expect(view.state.doc.textContent).to.equal('restored');
    expect(dispatched.getMeta(trackingPluginKey)).to.equal(true);
  });

  it('does not restore without an editor', () => {
    expect(canvasVersionAdapter.restore(document.createElement('div'))).to.equal(false);
  });

  it('does not compare without an editor', async () => {
    expect(await canvasVersionAdapter.buildDiff(document.createElement('div'))).to.equal(null);
  });

  describe('compare area', () => {
    let section;
    let chat;

    beforeEach(() => {
      section = document.createElement('div');
      section.innerHTML = '<ew-canvas-header></ew-canvas-header>';
      chat = document.createElement('aside');
      chat.className = 'panel';
      chat.dataset.position = 'before';
      document.body.append(section, chat);
    });

    afterEach(() => {
      section.remove();
      chat.remove();
    });

    it('covers the canvas section and the visible chat', () => {
      expect(canvasVersionAdapter.getCompareArea()).to.deep.equal([section, chat]);
    });

    it('leaves out a hidden chat', () => {
      chat.hidden = true;
      expect(canvasVersionAdapter.getCompareArea()).to.deep.equal([section, null]);
    });

    it('covers nothing without the canvas section', () => {
      section.remove();
      expect(canvasVersionAdapter.getCompareArea()).to.deep.equal([]);
    });
  });
});
