import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setViewport } from '@web/test-runner-commands';
import '../../setup-nx.js';
import { createEngine } from '../../../../deps/da-sc-sdk/dist/index.js';
import '../../../../blocks/form/editor.js';
import '../../../../blocks/form/views/view-switch.js';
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

    async function mountSwitch() {
      control = document.createElement('ew-form-view-switch');
      document.body.append(control);
      await control.updateComplete;
      return [...control.querySelectorAll('button')];
    }

    afterEach(() => control?.remove());

    it('switches from the header without remounting the fields or saving', async () => {
      const form = await mountReady();
      const fields = form.shadowRoot.querySelector('ew-form-fields');
      const engine = form._editor;
      const notify = sinon.spy();
      form._persistence = { notify, detach() {} };
      const [content, json] = await mountSwitch();
      expect(json.textContent.trim()).to.equal('JSON Preview');
      expect(content.getAttribute('aria-pressed')).to.equal('true');
      expect(json.getAttribute('aria-pressed')).to.equal('false');

      json.click();
      await form.updateComplete;
      await control.updateComplete;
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

    const kiosk = { name: 'kiosk-preview', title: 'Kiosk preview', sources: ['https://kiosk.example.com/'] };
    const wknd = { name: 'wknd', title: 'WKND', sources: ['https://wknd.example.com/'] };
    const other = { name: 'other', title: 'Other', sources: ['https://other.example.com/'] };
    const asPreview = (ext, connect = () => () => {}) => ({ view: `extension:${ext.name}`, ext, connect });

    async function mountWithApps(exts, support = {}) {
      const form = makeForm();
      // The previews are seeded below, so skip the site's real load.
      form._previewsKey = 'adobe/demo';
      const ready = await mountReady(form);
      ready._previews = exts.map((ext) => asPreview(ext));
      ready._support = Object.fromEntries(Object.entries(support)
        .map(([name, status]) => [`${name}\ndemo`, status]));
      await ready.updateComplete;
      return ready;
    }

    afterEach(() => window.localStorage.removeItem('ew-form-preview-app:adobe/demo/demo'));

    it('opens a preview app next to the fields', async () => {
      const ready = await mountWithApps([kiosk], { 'kiosk-preview': 'supported' });
      const fields = ready.shadowRoot.querySelector('ew-form-fields');
      const buttons = await mountSwitch();
      expect(buttons.map((button) => button.textContent.trim()))
        .to.deep.equal(['Content', 'JSON Preview', 'Kiosk preview']);
      expect(buttons[2].title).to.equal('Preview in Kiosk preview');

      buttons[2].click();
      await ready.updateComplete;
      await control.updateComplete;
      expect(buttons[2].getAttribute('aria-pressed')).to.equal('true');
      const pane = ready.shadowRoot.querySelector('.ew-form-extension-pane');
      expect(pane.getAttribute('aria-label')).to.equal('Kiosk preview');
      const host = pane.querySelector('ew-panel-extension');
      expect(host.extension).to.equal(kiosk);
      expect(host.connect).to.equal(ready._previews[0].connect);
      expect(ready.shadowRoot.querySelector('ew-form-fields')).to.equal(fields);
      expect(ready.shadowRoot.querySelector('.ew-form-preview-probes')).to.not.exist;

      formEvents.viewRequest.emit('extension:unknown');
      expect(ready._view).to.equal('extension:kiosk-preview');
    });

    it('offers the apps that show the schema in a menu and remembers the pick', async () => {
      const ready = await mountWithApps([kiosk, wknd, other], { 'kiosk-preview': 'supported', wknd: 'supported', other: 'unsupported' });
      await mountSwitch();
      const main = control.querySelector('.form-view-split > .form-view-segment');
      const trigger = control.querySelector('.form-view-menu-trigger');
      const menu = control.querySelector('.form-view-menu');
      expect(main.textContent.trim()).to.equal('Kiosk preview');
      expect(trigger.getAttribute('aria-haspopup')).to.equal('menu');
      const items = [...menu.querySelectorAll('[role="menuitemradio"]')];
      expect(items.map((item) => item.textContent.trim())).to.deep.equal(['Kiosk preview', 'WKND']);
      expect(items.map((item) => item.getAttribute('aria-checked'))).to.deep.equal(['true', 'false']);

      menu.showPopover();
      await new Promise((resolve) => { setTimeout(resolve); });
      expect(trigger.getAttribute('aria-expanded')).to.equal('true');
      items[1].click();
      await ready.updateComplete;
      await control.updateComplete;
      expect(ready._view).to.equal('extension:wknd');
      expect(main.textContent.trim()).to.equal('WKND');
      expect(main.getAttribute('aria-pressed')).to.equal('true');
      expect(items[1].getAttribute('aria-checked')).to.equal('true');
      expect(window.localStorage.getItem('ew-form-preview-app:adobe/demo/demo')).to.equal('wknd');
      menu.hidePopover();

      // Back on Content, the Preview button opens the remembered app.
      formEvents.viewRequest.emit(VIEW.CONTENT);
      await ready.updateComplete;
      await control.updateComplete;
      expect(main.textContent.trim()).to.equal('WKND');
      expect(main.getAttribute('aria-pressed')).to.equal('false');
    });

    it('probes the apps that have not answered, out of sight', async () => {
      const ready = await mountWithApps([kiosk, wknd]);
      await mountSwitch();
      const checking = control.querySelector('[aria-busy="true"]');
      expect(checking.textContent.trim()).to.equal('Preview');
      expect(checking.disabled).to.equal(true);
      const probes = ready.shadowRoot.querySelector('.ew-form-preview-probes');
      expect(probes.hasAttribute('inert')).to.equal(true);
      expect([...probes.querySelectorAll('ew-panel-extension')].map((el) => el.extension))
        .to.deep.equal([kiosk, wknd]);

      ready._recordSupport('kiosk-preview', 'demo', 'supported');
      ready._recordSupport('wknd', 'demo', 'unsupported');
      await ready.updateComplete;
      await control.updateComplete;
      expect(ready.shadowRoot.querySelector('.ew-form-preview-probes')).to.not.exist;
      expect([...control.querySelectorAll('button')].map((b) => b.textContent.trim()))
        .to.deep.equal(['Content', 'JSON Preview', 'Kiosk preview']);
    });

    it('disables Preview, with the reason, when no app shows the schema', async () => {
      const ready = await mountWithApps([kiosk], { 'kiosk-preview': 'unsupported' });
      const buttons = await mountSwitch();
      expect(buttons.map((button) => button.textContent.trim()))
        .to.deep.equal(['Content', 'JSON Preview', 'Preview']);
      const preview = buttons[2];
      expect(preview.getAttribute('aria-disabled')).to.equal('true');
      expect(preview.disabled).to.equal(false);
      expect(preview.title).to.equal('No preview available for this document');
      preview.click();
      await ready.updateComplete;
      expect(ready._view).to.equal(VIEW.CONTENT);
    });

    it('shows no Preview on a site without preview apps', async () => {
      await mountWithApps([]);
      const buttons = await mountSwitch();
      expect(buttons.map((button) => button.textContent.trim()))
        .to.deep.equal(['Content', 'JSON Preview']);
    });

    it('keeps the app on screen until it answers, then leaves it if it does not show the schema', async () => {
      const ready = await mountWithApps([kiosk, wknd], { wknd: 'supported' });
      ready._view = 'extension:kiosk-preview';
      await ready.updateComplete;
      expect(ready.shadowRoot.querySelector('.ew-form-extension-pane ew-panel-extension').extension)
        .to.equal(kiosk);
      expect(ready.shadowRoot.querySelector('.ew-form-preview-probes')).to.not.exist;

      ready._recordSupport('kiosk-preview', 'demo', 'unsupported');
      await ready.updateComplete;
      expect(ready._view).to.equal('extension:wknd');
    });

    it('records the answer of an app, or keeps it when it does not answer', async () => {
      const clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const ready = await mountWithApps([]);
      let answer;
      const destroy = sinon.spy();
      const connect = sinon.stub().callsFake(async ({ onPreviewSupport }) => {
        answer = onPreviewSupport;
        return destroy;
      });

      const stop = await ready._connectPreview(kiosk, connect)({ hashState: {} });
      answer({ supported: false, schemaName: 'demo' });
      clock.tick(10000);
      expect(ready._support['kiosk-preview\ndemo']).to.equal('unsupported');
      stop();
      expect(destroy.calledOnce).to.equal(true);

      await ready._connectPreview(wknd, connect)({ hashState: {} });
      clock.tick(7999);
      expect(ready._support['wknd\ndemo']).to.equal(undefined);
      clock.tick(1);
      expect(ready._support['wknd\ndemo']).to.equal('supported');
    });

    it('is disabled until a document is ready and resets when the form leaves', async () => {
      const form = makeForm();
      form._context = { status: 'loading', schemas: {} };
      await form.updateComplete;
      const buttons = await mountSwitch();
      expect(buttons.every((button) => button.disabled)).to.equal(true);
      formEvents.viewRequest.emit(VIEW.JSON);
      expect(form._view).to.equal(VIEW.CONTENT);

      form._context = { status: 'ready' };
      await form.updateComplete;
      await control.updateComplete;
      expect(buttons.some((button) => button.disabled)).to.equal(false);

      formEvents.viewRequest.emit(VIEW.JSON);
      form.remove();
      await control.updateComplete;
      expect(buttons[0].getAttribute('aria-pressed')).to.equal('true');
      expect(buttons[0].disabled).to.equal(true);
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
