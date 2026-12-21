import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setViewport } from '@web/test-runner-commands';
import '../../setup-nx.js';
import { createEngine } from '../../../../deps/da-sc-sdk/dist/index.js';
import '../../../../blocks/form/editor.js';
import '../../../../blocks/form/views/view-switch.js';
import '../../../../blocks/form/views/view-picker.js';
import { VIEW, formEvents } from '../../../../blocks/form/events.js';

// ew-form-preview lazy-imports the (heavy) Prism bundle on its first paint. Stub it
// so the render smoke tests stay light and don't starve other test files that
// share the browser session. Safe to set at module load — preview only calls
// loadPrism() when it actually paints (on mount), not at import time.
window.Prism = window.Prism ?? { highlightElement() {} };

const demoSchema = {
  type: 'object',
  title: 'Demo',
  required: ['name'],
  properties: {
    name: { type: 'string', title: 'Name' },
    tags: { type: 'array', title: 'Tags', items: { type: 'string', title: 'Tag' } },
  },
};

const validDoc = (data = {}) => ({ metadata: { schemaName: 'demo' }, data });

// Track mounted elements so we can remove them after each test — leftover
// <ew-form-editor>s carry live engines and re-rendering previews that would otherwise
// slow down (and flake) later test files in the shared wtr page.
const mounted = [];

function makeForm() {
  const el = document.createElement('ew-form-editor');
  el._loadContext = async () => {};
  document.body.append(el);
  mounted.push(el);
  return el;
}

afterEach(() => {
  while (mounted.length) mounted.pop().remove();
  sinon.restore();
});

// Build an <ew-form-editor> in a "ready" render without touching the network.
// Setting `ctx` would trigger `_loadContext` (a real `source.*` fetch), so we
// stub it out and seed the reactive state the renderer reads directly.
async function mountReady(el = makeForm()) {
  const json = validDoc({ name: 'Ada' });
  const engine = createEngine({ schema: demoSchema, document: json });

  el._details = { owner: 'adobe', repo: 'demo', parent: '/adobe/demo', name: 'page', fullpath: '/adobe/demo/page.html' };
  el._editor = engine;
  el._state = engine.getState();
  el._context = { status: 'ready', schemaName: 'demo', schema: demoSchema, json };
  el._navigation = { pointer: '/data', origin: null, seq: 0 };
  el.ctx = { org: 'adobe', repo: 'demo', path: 'adobe/demo/page' };

  await el.updateComplete;
  return el;
}

describe('ew-form-editor', () => {
  it('renders nothing without a ctx', async () => {
    const el = makeForm();
    await el.updateComplete;
    expect(el.shadowRoot.childElementCount).to.equal(0);
  });

  it('records each opened HTML document in Recent when the form context changes', async () => {
    sinon.stub(window, 'fetch').resolves(new Response('', { status: 404 }));
    const writes = [];
    const setItem = sinon.stub(Storage.prototype, 'setItem');
    setItem.callsFake(function record(key, value) {
      if (key === 'da-recent-files') writes.push(JSON.parse(value)['/org/site'][0]);
      else setItem.wrappedMethod.call(this, key, value);
    });
    const el = document.createElement('ew-form-editor');
    const loadContext = sinon.spy(el, '_loadContext');
    mounted.push(el);
    document.body.append(el);
    for (const ctx of [
      {},
      { org: 'org', repo: 'site', path: 'org/site/docs/first' },
      { org: 'org', repo: 'site', path: '/org/site/docs/second.html' },
    ]) {
      el.ctx = ctx;
      await el.updateComplete;
      await loadContext.lastCall.returnValue;
    }
    expect(writes.map((entry) => entry.path)).to.deep.equal(['/org/site/docs/first.html', '/org/site/docs/second.html']);
  });

  describe('da-sc preview and live URLs', () => {
    let metas;
    let el;

    beforeEach(() => {
      // The admin ping of `hlx6site` reports a Helix 6 site; every other request is a 404.
      sinon.stub(window, 'fetch').callsFake(async (input) => {
        const url = String(input?.url ?? input);
        const headers = url.includes('/ping/org/hlx6site') ? { 'x-api-upgrade-available': 'true' } : {};
        return new Response('', { status: 404, headers });
      });
      metas = ['preview-url', 'live-url'].map((name) => {
        const meta = document.createElement('meta');
        meta.name = name;
        meta.content = `https://da-sc.example/${name}/\${aemPath}`;
        document.head.append(meta);
        return meta;
      });
      el = document.createElement('ew-form-editor');
      sinon.spy(el, '_loadContext');
      mounted.push(el);
      document.body.append(el);
    });

    // The form restores the tags when it leaves the page, so it leaves before they go.
    afterEach(() => {
      el.remove();
      metas.forEach((meta) => meta.remove());
    });

    const open = async (path) => {
      const [org, repo] = path.split('/');
      el.ctx = { org, repo, path };
      await el.updateComplete;
      await el._loadContext.lastCall.returnValue;
    };
    const present = () => metas.map((meta) => meta.isConnected);

    it('drops them while a Helix 6 document is open', async () => {
      await open('org/hlx6site/docs/one');
      expect(present()).to.deep.equal([false, false]);
    });

    it('restores them when a Helix 5 document opens', async () => {
      await open('org/hlx6site/docs/one');
      await open('org/site/docs/two');
      expect(present()).to.deep.equal([true, true]);
    });

    it('keeps them for a Helix 5 document whose path names .json', async () => {
      await open('org/site/docs/one.json');
      expect(present()).to.deep.equal([true, true]);
      expect(el._details.fullpath).to.equal('/org/site/docs/one.html');
    });

    it('restores them when the form leaves the page', async () => {
      await open('org/hlx6site/docs/one');
      el.remove();
      expect(present()).to.deep.equal([true, true]);
    });
  });

  it('renders only the fields in the default Content view', async () => {
    const el = await mountReady();
    expect(el.shadowRoot.querySelector('ew-form-fields')).to.exist;
    expect(el.shadowRoot.querySelector('ew-form-preview')).to.not.exist;
  });

  describe('views', () => {
    let control;
    let picker;

    async function mountSwitch() {
      control = document.createElement('ew-form-view-switch');
      picker = document.createElement('ew-form-view-picker');
      document.body.append(control, picker);
      await control.updateComplete;
      await picker.updateComplete;
      return [...control.querySelectorAll('button')];
    }

    afterEach(() => {
      control?.remove();
      picker?.remove();
    });

    const nxPicker = () => picker.querySelector('nx-picker');
    const pick = (value, selected) => nxPicker().dispatchEvent(new CustomEvent('change', { detail: { value, selected } }));

    afterEach(() => window.localStorage.removeItem('ew-form-views:adobe/demo'));

    const labels = () => [...control.querySelectorAll('.form-view-switch button')]
      .map((button) => button.textContent.trim());
    const settle = async (form) => {
      await form.updateComplete;
      await control.updateComplete;
      await picker.updateComplete;
    };

    it('offers JSON Preview from the Views picker, unpinned by default', async () => {
      await mountReady();
      await mountSwitch();
      expect(labels()).to.deep.equal([]);
      expect(control.querySelector('.form-view-title').textContent).to.equal('Editor');
      expect(nxPicker().hasAttribute('multiple')).to.equal(true);
      expect(nxPicker().labelOverride).to.equal('Views');
      expect(nxPicker().getAttribute('placement')).to.equal('below-end');
      expect(nxPicker().items).to.deep.equal([{ value: 'json', label: 'JSON Preview' }]);
      expect(nxPicker().values).to.deep.equal([]);
    });

    it('pins a view from the Views picker, opens it and remembers the pin per site', async () => {
      const form = await mountReady();
      await mountSwitch();
      pick('json', true);
      await settle(form);
      expect(labels()).to.deep.equal(['Editor', 'JSON Preview']);
      expect(nxPicker().values).to.deep.equal(['json']);
      expect(form._view).to.equal(VIEW.JSON);
      expect(JSON.parse(window.localStorage.getItem('ew-form-views:adobe/demo')).pinned)
        .to.deep.equal(['json']);

      pick('json', false);
      await settle(form);
      expect(labels()).to.deep.equal([]);
      expect(form._view).to.equal(VIEW.CONTENT);
    });

    it('switches from the header without remounting the fields or saving', async () => {
      const form = await mountReady();
      const fields = form.shadowRoot.querySelector('ew-form-fields');
      const engine = form._editor;
      const notify = sinon.spy();
      form._persistence = { notify, detach() {} };
      formEvents.viewRequest.emit({ pin: 'json' });
      const [content, json] = await mountSwitch();
      expect(json.textContent.trim()).to.equal('JSON Preview');
      expect(json.querySelector('svg')).to.exist;
      expect(content.querySelector('svg')).to.not.exist;
      expect(content.getAttribute('aria-pressed')).to.equal('true');
      expect(json.getAttribute('aria-pressed')).to.equal('false');

      json.click();
      await settle(form);
      expect(json.getAttribute('aria-pressed')).to.equal('true');
      const preview = form.shadowRoot.querySelector('.ew-form-json-pane ew-form-preview');
      expect(preview.state).to.equal(form._state);
      content.click();
      await form.updateComplete;
      expect(form.shadowRoot.querySelector('ew-form-preview')).to.not.exist;
      expect(form.shadowRoot.querySelector('ew-form-fields')).to.equal(fields);
      expect(form._editor).to.equal(engine);
      expect(notify.called).to.equal(false);
    });

    const product = {
      name: 'product', title: 'Product', sources: ['https://product.example.com/'], experience: 'view', schemas: [], layout: 'split', group: 'Previews',
    };
    const wknd = { ...product, name: 'wknd', title: 'WKND', sources: ['https://wknd.example.com/'] };
    const report = {
      ...product, name: 'report', title: 'Report', layout: 'full', group: '', schemas: ['menu'],
    };

    async function mountWithViews(exts) {
      const form = makeForm();
      // The extensions are seeded below, so skip the site's real load.
      form._extensionsKey = 'adobe/demo';
      const ready = await mountReady(form);
      ready._extensions = exts;
      ready._connect = sinon.stub().resolves(() => {});
      await ready.updateComplete;
      return ready;
    }

    it('shares one tab per group, with a menu that picks the view', async () => {
      const ready = await mountWithViews([product, report, wknd]);
      await mountSwitch();
      expect(nxPicker().items.map((item) => item.label ?? item.section))
        .to.deep.equal(['Editor', 'JSON Preview', 'Extensions', 'Previews']);
      pick('group:Previews', true);
      await settle(ready);
      expect(ready._view).to.equal('extension:product');

      const main = control.querySelector('.form-view-split > .form-view-segment');
      const trigger = control.querySelector('.form-view-menu-trigger');
      expect(main.textContent.trim()).to.equal('Product');
      expect(main.getAttribute('aria-pressed')).to.equal('true');
      expect(trigger.getAttribute('aria-label')).to.equal('Choose Previews view');
      const items = [...control.querySelectorAll('[role="menuitemradio"]')];
      expect(items.map((item) => item.getAttribute('aria-checked'))).to.deep.equal(['true', 'false']);

      items[1].click();
      await settle(ready);
      expect(ready._view).to.equal('extension:wknd');
      expect(main.textContent.trim()).to.equal('WKND');
      const pane = ready.shadowRoot.querySelector('.ew-form-extension-pane');
      expect(pane.getAttribute('aria-label')).to.equal('WKND');
      expect(pane.querySelector('ew-panel-extension').extension).to.equal(wknd);
      expect(pane.querySelector('ew-panel-extension').connect).to.equal(ready._connect);

      // Back on Content, the group tab keeps the last pick.
      formEvents.viewRequest.emit(VIEW.CONTENT);
      await settle(ready);
      expect(main.textContent.trim()).to.equal('WKND');
      expect(main.getAttribute('aria-pressed')).to.equal('false');
    });

    it('opens a split view next to the fields and a full view alone, without remounting fields', async () => {
      const ready = await mountWithViews([product, { ...report, schemas: [] }]);
      const fields = ready.shadowRoot.querySelector('ew-form-fields');
      const workspace = ready.shadowRoot.querySelector('.ew-form-workspace');

      formEvents.viewRequest.emit('extension:product');
      await ready.updateComplete;
      expect(workspace.dataset.mode).to.equal('split');
      expect(ready.shadowRoot.querySelector('.ew-form-content').hidden).to.equal(false);
      expect(ready.shadowRoot.querySelector('.ew-form-split-handle')).to.exist;

      formEvents.viewRequest.emit('extension:report');
      await ready.updateComplete;
      expect(workspace.dataset.mode).to.equal('full');
      expect(ready.shadowRoot.querySelector('.ew-form-content').hidden).to.equal(true);
      expect(ready.shadowRoot.querySelector('.ew-form-split-handle')).to.not.exist;
      expect(ready.shadowRoot.querySelector('ew-form-fields')).to.equal(fields);
    });

    it('shows the split icon only on tabs and menu items of split views', async () => {
      const ready = await mountWithViews([product, wknd, { ...report, schemas: [] }]);
      formEvents.viewRequest.emit({ pin: 'group:Previews', pinned: true });
      formEvents.viewRequest.emit({ pin: 'extension:report', pinned: true });
      await mountSwitch();
      await settle(ready);
      const segments = [...control.querySelectorAll('.form-view-segment:not(.form-view-menu-trigger)')];
      expect(segments.map((b) => [b.textContent.trim(), !!b.querySelector('svg')]))
        .to.deep.equal([['Editor', false], ['Product', true], ['Report', false]]);
      const items = [...control.querySelectorAll('[role="menuitemradio"]')];
      expect(items.map((item) => !!item.querySelector('svg'))).to.deep.equal([true, true]);
    });

    it('makes room for the fields when an extension selects one in a full view', async () => {
      const ready = await mountWithViews([product, { ...report, schemas: [] }]);
      const ask = (pointer) => {
        let answer;
        formEvents.jumpRequest.emit({ pointer, origin: 'extension', reply: (r) => { answer = r; } });
        return answer;
      };

      formEvents.viewRequest.emit('extension:product');
      expect(ask('/data/name')).to.deep.equal({ ok: true });
      expect(ready._navigation).to.include({ pointer: '/data/name', origin: 'extension' });
      expect(ready._view).to.equal('extension:product');

      formEvents.viewRequest.emit('extension:report');
      formEvents.jumpRequest.emit({ pointer: '/data/name', origin: 'extension', focus: false });
      expect(ready._view).to.equal('extension:report');
      expect(ready._navigation).to.include({ pointer: '/data/name', focus: false });

      expect(ask('/data/name')).to.deep.equal({ ok: true });
      expect(ready._view).to.equal(VIEW.CONTENT);

      expect(ask('/data/nope')).to.deep.equal({ ok: false, error: 'not-found' });
    });

    it('offers only the views of the document schema and leaves a view it does not have', async () => {
      const ready = await mountWithViews([report]);
      formEvents.viewRequest.emit('extension:report');
      expect(ready._view).to.equal(VIEW.CONTENT);

      ready._context = { ...ready._context, schemaName: 'menu' };
      await ready.updateComplete;
      formEvents.viewRequest.emit('extension:report');
      await ready.updateComplete;
      expect(ready.shadowRoot.querySelector('.ew-form-workspace').dataset.mode).to.equal('full');

      ready._context = { ...ready._context, schemaName: 'demo' };
      await ready.updateComplete;
      expect(ready._view).to.equal(VIEW.CONTENT);
      formEvents.viewRequest.emit('extension:unknown');
      expect(ready._view).to.equal(VIEW.CONTENT);
    });

    it('shows only the Editor title while a document loads and when the form leaves', async () => {
      const title = () => control.querySelector('.form-view-title')?.textContent;
      const form = makeForm();
      form._context = { status: 'loading', schemas: {} };
      await form.updateComplete;
      await mountSwitch();
      formEvents.viewRequest.emit(VIEW.JSON);
      expect(form._view).to.equal(VIEW.CONTENT);

      form._context = { status: 'ready' };
      formEvents.viewRequest.emit({ pin: 'json' });
      await settle(form);
      expect(labels()).to.deep.equal(['Editor', 'JSON Preview']);

      form._context = { status: 'loading', schemas: {} };
      await settle(form);
      expect(title()).to.equal('Editor');

      form._context = { status: 'ready' };
      await settle(form);
      formEvents.viewRequest.emit(VIEW.JSON);
      form.remove();
      await control.updateComplete;
      expect(title()).to.equal('Editor');
    });

    it('shows the JSON next to the fields and stacks them on narrow screens', async () => {
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const form = await mountReady();
      form.style.height = '700px';
      try {
        await setViewport({ width: 1200, height: 800 });
        formEvents.viewRequest.emit(VIEW.JSON);
        await form.updateComplete;
        const workspace = form.shadowRoot.querySelector('.ew-form-workspace');
        const json = form.shadowRoot.querySelector('.ew-form-json-pane').getBoundingClientRect();
        const content = form.shadowRoot.querySelector('.ew-form-content').getBoundingClientRect();
        expect(content.left).to.be.at.least(json.right - 1);
        expect(content.top).to.be.closeTo(json.top, 1);
        expect(json.width).to.be.closeTo(workspace.clientWidth / 2, 1);

        await setViewport({ width: 390, height: 844 });
        const top = form.shadowRoot.querySelector('.ew-form-json-pane').getBoundingClientRect();
        const bottom = form.shadowRoot.querySelector('.ew-form-content').getBoundingClientRect();
        expect(bottom.top).to.be.at.least(top.bottom - 1);
        expect(bottom.right).to.be.at.most(window.innerWidth);
      } finally {
        await setViewport(viewport);
      }
    });
  });

  it('broadcasts its state and selection for the outline', async () => {
    const form = await mountReady();
    const seen = {};
    const unsubscribers = [
      formEvents.formState.subscribe((state) => { seen.state = state; }),
      formEvents.selectionState.subscribe((nav) => { seen.nav = nav; }),
    ];
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    expect(seen.state).to.equal(form._state);
    expect(seen.nav).to.equal(form._navigation);
  });

  it('selects the pointer an outline jump asks for', async () => {
    const form = await mountReady();
    formEvents.jumpRequest.emit({ pointer: '/data/name' });
    expect(form._navigation).to.include({ pointer: '/data/name', origin: 'outline' });
  });

  describe('extension writes', () => {
    const write = (request) => {
      let answer;
      formEvents.valueRequest.emit({ ...request, reply: (r) => { answer = r; } });
      return answer;
    };

    it('writes a field as the author would, without saving it itself', async () => {
      const form = await mountReady();
      const result = write({ pointer: '/data/name', value: 'Grace', expected: 'Ada' });
      expect(result.ok).to.equal(true);
      expect(result.document.data.name).to.equal('Grace');
      expect(form._editor.getState().document.data.name).to.equal('Grace');

      expect(write({ pointer: '/data/name', value: 'Grace' }).ok).to.equal(true);
      expect(write({ pointer: '/data/name', value: 'Lin', expected: 'Ada' }))
        .to.deep.equal({ ok: false, error: 'conflict', value: 'Grace' });
    });

    it('refuses what a field cannot take', async () => {
      await mountReady();
      expect(write({ pointer: '/data/nope', value: 'x' }).error).to.equal('not-found');
      expect(write({ pointer: '/data', value: {} }).error).to.equal('unsupported');
      expect(write({ pointer: '/data/tags', value: ['a'] }).error).to.equal('unsupported');
      expect(write({ pointer: '/data/name', value: 3 }).error).to.equal('invalid');
    });

    it('applies the author\'s pending typing first, so expected sees it', async () => {
      const form = await mountReady();
      const fields = form.shadowRoot.querySelector('ew-form-fields');
      const node = form._editor.getState().model.byPointer['/data/name'];
      fields._onTextInput(node, { target: { value: 'Typed' } });

      expect(write({ pointer: '/data/name', value: 'Ext', expected: 'Ada' }))
        .to.deep.equal({ ok: false, error: 'conflict', value: 'Typed' });
      expect(fields._inputTimers.size).to.equal(0);
    });

    it('saves the author\'s pending typing before an extension navigates or another document loads', async () => {
      const form = await mountReady();
      const notify = sinon.spy();
      form._persistence = { notify, detach() {} };
      form._editor = createEngine({ schema: demoSchema, document: validDoc({ name: 'Ada' }), onChange: form._onChange });
      await form.updateComplete;
      const fields = form.shadowRoot.querySelector('ew-form-fields');
      const engine = form._editor;
      const type = (value) => fields._onTextInput(engine.getState().model.byPointer['/data/name'], { target: { value } });

      type('Typed');
      formEvents.flushRequest.emit();
      expect(engine.getState().document.data.name).to.equal('Typed');
      expect(notify.calledOnce).to.equal(true);

      type('Again');
      form.ctx = null;
      await Object.getPrototypeOf(form)._loadContext.call(form);
      expect(engine.getState().document.data.name).to.equal('Again');
      expect(notify.calledTwice).to.equal(true);
    });

    it('is not-open without a ready document', async () => {
      const form = makeForm();
      form._context = { status: 'loading', schemas: {} };
      await form.updateComplete;
      expect(write({ pointer: '/data/name', value: 'x' }).error).to.equal('not-open');
    });
  });

  it('clears the broadcast state when removed', async () => {
    const form = await mountReady();
    let state;
    const unsubscribe = formEvents.formState.subscribe((formState) => { state = formState; });
    form.remove();
    unsubscribe();
    expect(state).to.equal(null);
  });

  it('passes the engine and state into the editor', async () => {
    const el = await mountReady();
    const editor = el.shadowRoot.querySelector('ew-form-fields');
    expect(editor.editor).to.equal(el._editor);
    expect(editor.state).to.equal(el._state);
  });

  it('passes file sources and the preview origin to the editor once they are loaded', async () => {
    const el = await mountReady();
    const editor = el.shadowRoot.querySelector('ew-form-fields');
    expect(editor.assetSources).to.equal(undefined);
    expect(editor.previewOrigin).to.equal(undefined);

    const sources = [{ id: 'upload', label: 'Upload' }];
    el._assetSources = sources;
    el._previewOrigin = 'https://main--site--example.preview.da.live';
    await el.updateComplete;
    expect(editor.assetSources).to.equal(sources);
    expect(editor.previewOrigin).to.equal('https://main--site--example.preview.da.live');
  });

  it('renders a blocked message for a missing schema', async () => {
    const el = makeForm();
    el._context = {
      status: 'blocked',
      blocker: { type: 'missing-schema', schemaName: 'ghost' },
      displayPath: '/adobe/demo/page',
    };
    el.ctx = { org: 'adobe', repo: 'demo', path: 'adobe/demo/page' };
    await el.updateComplete;
    const heading = el.shadowRoot.querySelector('.ew-form-message h2');
    expect(heading.textContent).to.equal('Schema not found');
  });

  it('renders a blocked message for a page of an outdated schema', async () => {
    const el = makeForm();
    el._context = {
      status: 'blocked',
      blocker: { type: 'outdated-schema', schemaName: 'old' },
      displayPath: '/adobe/demo/page',
    };
    el.ctx = { org: 'adobe', repo: 'demo', path: 'adobe/demo/page' };
    await el.updateComplete;
    const message = el.shadowRoot.querySelector('.ew-form-message');
    expect(message.querySelector('h2').textContent).to.equal('Schema not supported');
    expect(message.getAttribute('role')).to.equal('alert');
    expect(message.textContent).to.contain('older').and.contain('old')
      .and.contain('replace the schema');
    expect(message.querySelector('a').textContent).to.equal('Open Schema Editor (opens in a new tab)');
  });

  it('tells the author when every schema of the project is outdated', async () => {
    const el = makeForm();
    el._context = { status: 'outdated-schemas', schemas: {} };
    el.ctx = { org: 'adobe', repo: 'demo', path: 'adobe/demo/page' };
    await el.updateComplete;
    const message = el.shadowRoot.querySelector('.ew-form-message');
    expect(message.querySelector('h2').textContent).to.equal('No supported schemas available');
    expect(message.textContent).to.contain('older format');
    expect(message.getAttribute('role')).to.equal('status');
    expect(message.querySelector('a').textContent).to.equal('Schema Editor (opens in a new tab)');
  });

  it('renders the schema selector when asked to choose', async () => {
    const el = makeForm();
    el._context = {
      status: 'select-schema',
      schemas: { demo: demoSchema },
    };
    el.ctx = { org: 'adobe', repo: 'demo', path: 'adobe/demo/page' };
    el._details = { owner: 'adobe', repo: 'demo' };
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.ew-form-schema-heading')).to.exist;
    expect(el.shadowRoot.querySelector('ew-form-picker')).to.exist;
    // The "open Schema Editor" guidance renders as a sibling of the picker (it
    // used to rely on ew-form-picker's description slot, which no longer exists).
    const link = el.shadowRoot.querySelector('.ew-form-schema-hint .ew-form-schema-text-link');
    expect(link, 'schema editor link').to.exist;
    expect(link.textContent).to.equal('Schema Editor (opens in a new tab)');
    expect(link.getAttribute('href')).to.equal('https://da.live/app/adobe-rnd/aem-apps/tools/apps/schema-editor/schema-editor#/adobe/demo');
  });

  it('seeds empty rows for a required array up to minItems on load', async () => {
    const schema = {
      type: 'object',
      title: 'Demo',
      required: ['tags'],
      properties: { tags: { type: 'array', title: 'Tags', minItems: 3, items: { type: 'string', title: 'Tag' } } },
    };
    const el = makeForm();
    el._start({ schema, json: validDoc({}) });
    await el.updateComplete;
    expect(el._editor.getState().document.data.tags).to.have.lengthOf(3);
  });

  it('does not seed an optional array', async () => {
    const schema = {
      type: 'object',
      title: 'Demo',
      properties: { tags: { type: 'array', title: 'Tags', minItems: 3, items: { type: 'string', title: 'Tag' } } },
    };
    const el = makeForm();
    el._start({ schema, json: validDoc({}) });
    await el.updateComplete;
    const { tags } = el._editor.getState().document.data;
    expect(tags === undefined || tags.length === 0).to.equal(true);
  });
});
