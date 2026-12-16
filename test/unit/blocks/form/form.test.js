import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setViewport } from '@web/test-runner-commands';
import '../../setup-nx.js';
import { createEngine } from '../../../../deps/da-sc-sdk/dist/index.js';
import '../../../../blocks/form/editor.js';
import '../../../../blocks/form/views/view-switch.js';
import { formEvents } from '../../../../blocks/form/events.js';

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
async function mountReady() {
  const el = makeForm();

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
  it('replays the layout to the header and handles its accessible segmented buttons', async () => {
    const form = await mountReady();
    form._channels = [];
    const control = document.createElement('ew-form-view-switch');
    document.body.append(control);
    try {
      await control.updateComplete;
      const buttons = control.querySelectorAll('button');
      expect(buttons.length).to.equal(3);
      expect(buttons[1].textContent.trim()).to.equal('JSON Preview');
      expect(buttons[2].textContent.trim()).to.equal('Live Preview');
      expect(buttons[0].getAttribute('aria-pressed')).to.equal('true');
      expect(buttons[2].disabled).to.equal(false);
      buttons[2].click();
      await form.updateComplete;
      await control.updateComplete;
      expect(form._view).to.equal('split');
      expect(buttons[2].getAttribute('aria-pressed')).to.equal('true');
    } finally {
      control.remove();
    }
  });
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

  it('renders only the editor in the default Content view', async () => {
    const el = await mountReady();
    expect(el.shadowRoot.querySelector('ew-form-fields')).to.exist;
    expect(el.shadowRoot.querySelector('ew-form-preview')).to.not.exist;
  });

  it('switches layouts without remounting fields, changing the engine or notifying persistence', async () => {
    const form = await mountReady();
    await import('../../../../blocks/form/views/view-switch.js');
    const switcher = document.createElement('ew-form-view-switch');
    document.body.append(switcher);
    await switcher.updateComplete;
    const buttons = switcher.querySelectorAll('button');
    expect(buttons[0].querySelector('svg')).to.equal(null);
    expect(buttons[1].querySelector('svg').getAttribute('aria-hidden')).to.equal('true');
    expect(buttons[1].querySelector('svg').outerHTML)
      .to.equal(buttons[2].querySelector('svg').outerHTML);
    const fields = form.shadowRoot.querySelector('ew-form-fields');
    const engine = form._editor;
    const notify = sinon.spy();
    form._persistence = { notify, detach() {} };
    form._channels = [];
    for (const view of ['split', 'preview', 'content']) {
      formEvents.editorViewRequest.emit(view);
      await form.updateComplete;
      expect(form.shadowRoot.querySelector('.ew-form-workspace').dataset.view).to.equal(view);
      expect(form.shadowRoot.querySelector('ew-form-fields')).to.equal(fields);
      expect(form.shadowRoot.querySelector('.ew-form-content ew-form-preview')).to.not.exist;
      expect(form.shadowRoot.querySelectorAll('ew-form-preview').length)
        .to.equal(view === 'preview' ? 1 : 0);
      expect(fields.hidden).to.equal(false);
      expect(form.shadowRoot.querySelector('.ew-form-live-pane').hidden).to.equal(view !== 'split');
      expect(form._editor).to.equal(engine);
    }
    expect(notify.called).to.equal(false);
  });

  it('shows current unsaved JSON only in JSON Preview without loading live channels', async () => {
    const form = await mountReady();
    form._start({ schema: demoSchema, json: validDoc({ name: 'Ada' }) });
    form._persistence.detach();
    form._persistence = null;
    const fetch = sinon.spy(window, 'fetch');
    await form._setView('preview');
    await form.updateComplete;
    const preview = form.shadowRoot.querySelector('.ew-form-json-pane ew-form-preview');
    await preview.updateComplete;
    expect(preview.shadowRoot.querySelector('.ew-form-preview-title')).to.equal(null);
    expect(preview.checkVisibility()).to.equal(true);
    expect(form.shadowRoot.querySelector('ew-form-fields').checkVisibility()).to.equal(true);
    expect(form.shadowRoot.querySelector('.ew-form-live-pane').hidden).to.equal(true);
    expect(form._channels).to.equal(undefined);
    expect(fetch.called).to.equal(false);
    const fields = form.shadowRoot.querySelector('ew-form-fields');
    await fields.updateComplete;
    const field = fields.shadowRoot.querySelector('ew-form-input[data-pointer="/data/name"]');
    await field.updateComplete;
    const input = field.shadowRoot.querySelector('input');
    const clock = sinon.useFakeTimers();
    for (const name of ['First unsaved edit', 'Newest unsaved JSON']) {
      input.value = name;
      input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
      await clock.tickAsync(350);
      await form.updateComplete;
      await preview.updateComplete;
      expect(form._editor.getState().document.data.name).to.equal(name);
      expect(JSON.parse(preview.shadowRoot.querySelector('code').textContent))
        .to.deep.equal(validDoc({ name }));
    }
  });

  it('splits the fields and JSON into separate panes and stacks them on narrow screens', async () => {
    const originalViewport = { width: window.innerWidth, height: window.innerHeight };
    const form = await mountReady();
    form.style.height = '700px';
    form.style.setProperty('--ew-form-scroll-offset-top', '32px');
    form._start({
      schema: demoSchema,
      json: validDoc({ name: `https://example.com/${'long'.repeat(4000)}` }),
    });
    form._persistence.detach();
    form._persistence = null;
    try {
      await setViewport({ width: 1200, height: 800 });
      await form._setView('preview');
      await form.updateComplete;
      const fields = form.shadowRoot.querySelector('ew-form-fields');
      const preview = form.shadowRoot.querySelector('.ew-form-json-pane ew-form-preview');
      await preview.updateComplete;
      const fieldsTop = getComputedStyle(fields.shadowRoot.querySelector('.editor-root')).paddingTop;
      const previewTop = getComputedStyle(preview.shadowRoot.querySelector('.vis-wrapper')).paddingTop;
      expect(parseFloat(previewTop)).to.be.greaterThan(0);
      expect(previewTop).to.equal(fieldsTop);
      const left = preview.getBoundingClientRect();
      const right = fields.getBoundingClientRect();
      expect(right.left).to.be.at.least(left.right - 1);
      expect(right.top).to.be.closeTo(left.top, 1);
      expect(right.width).to.be.greaterThan(100);
      const workspace = form.shadowRoot.querySelector('.ew-form-workspace');
      const jsonPane = form.shadowRoot.querySelector('.ew-form-json-pane');
      const contentPane = form.shadowRoot.querySelector('.ew-form-content');
      expect(jsonPane.getBoundingClientRect().width)
        .to.be.closeTo(workspace.clientWidth / 2, 0.5);
      expect(contentPane.getBoundingClientRect().width)
        .to.be.closeTo(workspace.clientWidth / 2, 0.5);
      expect(workspace.scrollWidth).to.be.at.most(workspace.clientWidth + 1);
      const codePane = preview.shadowRoot.querySelector('pre');
      expect(codePane.scrollWidth).to.be.greaterThan(codePane.clientWidth);
      await setViewport({ width: 390, height: 844 });
      const top = preview.getBoundingClientRect();
      const bottom = fields.getBoundingClientRect();
      expect(bottom.top).to.be.at.least(top.bottom - 1);
      expect(bottom.left).to.be.closeTo(top.left, 1);
      expect(bottom.right).to.be.at.most(window.innerWidth);
      await setViewport({ width: 1200, height: 800 });
      form._channels = [];
      await form._setView('split');
      await form.updateComplete;
      const live = form.shadowRoot.querySelector('.ew-form-live-pane').getBoundingClientRect();
      const content = form.shadowRoot.querySelector('.ew-form-content').getBoundingClientRect();
      expect(content.left).to.be.at.least(live.right - 1);
      expect(live.width).to.be.closeTo(workspace.clientWidth / 2, 0.5);
      expect(content.width).to.be.closeTo(workspace.clientWidth / 2, 0.5);
      expect(form.shadowRoot.querySelector('ew-form-fields')).to.equal(fields);
    } finally {
      await setViewport(originalViewport);
    }
  });

  it('sends the latest engine data and extensionless site path into the live preview', async () => {
    const form = await mountReady();
    await import('../../../../blocks/form/preview/live-preview.js');
    form._liveLoaded = true;
    form._channels = [];
    form._start({ schema: demoSchema, json: validDoc({ name: 'Before' }) });
    form._persistence.detach();
    form._persistence = null;
    form._editor.setField('/data/name', 'Unsaved');
    formEvents.editorViewRequest.emit('split');
    await form.updateComplete;
    const preview = form.shadowRoot.querySelector('ew-form-live-preview');
    expect(preview.context).to.deep.equal({ org: 'adobe', site: 'demo', path: '/page' });
    expect(preview.data).to.deep.equal({ name: 'Unsaved' });
    expect(preview.data).not.to.have.property('metadata');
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
