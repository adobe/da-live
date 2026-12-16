import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import '../../setup-nx.js';
import { createEngine } from '../../../../deps/da-sc-sdk/dist/index.js';
import '../../../../blocks/form/editor.js';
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

  it('renders the editor and preview when ready', async () => {
    const el = await mountReady();
    expect(el.shadowRoot.querySelector('ew-form-fields')).to.exist;
    expect(el.shadowRoot.querySelector('ew-form-preview')).to.exist;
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

  it('shows the preview by default', async () => {
    const el = await mountReady();
    expect(el.shadowRoot.querySelector('ew-form-preview')).to.exist;
    expect(el.shadowRoot.querySelector('.ew-form-pane-with-preview')).to.exist;
  });

  it('removes the preview when the JSON preview is disabled', async () => {
    const el = await mountReady();
    el._previewEnabled = false;
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('ew-form-preview')).to.not.exist;
    expect(el.shadowRoot.querySelector('.ew-form-pane-with-preview')).to.not.exist;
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

  /** Renders the schema selector with three schemas. */
  async function renderSelector() {
    const el = makeForm();
    el._context = {
      status: 'select-schema',
      schemas: {
        demo: demoSchema,
        'product-card': { ...demoSchema, title: 'Product Card' },
        article: { ...demoSchema, title: 'Article' },
      },
    };
    el.ctx = { org: 'adobe', repo: 'demo', path: 'adobe/demo/page' };
    el._details = { owner: 'adobe', repo: 'demo' };
    await el.updateComplete;
    return el;
  }

  const pickerOf = (el) => el.shadowRoot.querySelector('ew-form-schema-picker');

  async function pick(el, id) {
    const picker = pickerOf(el);
    picker.shadowRoot.querySelector(`[data-id="${id}"]`).click();
    await picker.updateComplete;
  }

  it('renders the schema picker in the middle of the editor when asked to choose', async () => {
    const el = await renderSelector();
    const picker = pickerOf(el);
    expect(picker.parentElement.classList.contains('ew-form-wrapper-centered')).to.be.true;
    expect(el.hasAttribute('editing')).to.be.false;
    expect(el.hasAttribute('selecting-schema')).to.be.true;
    expect(Object.keys(picker.schemas)).to.deep.equal(['demo', 'product-card', 'article']);
    const link = picker.shadowRoot.querySelector('.ew-form-schema-hint a');
    expect(new URL(link.href).hash).to.equal('#/adobe/demo');
    expect(el.shadowRoot.querySelector('ew-form-picker')).to.not.exist;
  });

  it('creates the document with the picked schema', async () => {
    const el = await renderSelector();
    await pick(el, 'article');
    pickerOf(el).shadowRoot.querySelector('.ew-form-schema-create').click();
    await el.updateComplete;
    expect(el._context.status).to.equal('ready');
    expect(el._context.schemaName).to.equal('article');
    expect(el.hasAttribute('editing')).to.be.true;
    expect(pickerOf(el)).to.not.exist;
    expect(el.hasAttribute('selecting-schema')).to.be.false;
  });

  it('stays editing while the next document loads, then stops for the picker', async () => {
    const el = await mountReady();
    expect(el.hasAttribute('editing')).to.be.true;
    el._context = { status: 'loading', schemas: {} };
    await el.updateComplete;
    expect(el.hasAttribute('editing')).to.be.true;
    el._context = { status: 'select-schema', schemas: { demo: demoSchema } };
    await el.updateComplete;
    expect(el.hasAttribute('editing')).to.be.false;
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
