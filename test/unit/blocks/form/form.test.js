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
window.Prism = window.Prism ?? { highlightElement() {}, languages: { json: {} } };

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

describe('ew-form-editor version history', () => {
  // A ready form that saves through the real persistence, with every request answered by
  // `respond(opts, saves)`. Returns the bodies of the saves.
  async function mountSaving(respond = () => new Response('', { status: 200 })) {
    const saves = [];
    sinon.stub(window, 'fetch').callsFake(async (input, opts) => {
      if (opts?.method === 'POST') saves.push(await opts.body.get('data').text());
      return respond(opts, saves);
    });
    const el = await mountReady();
    el._context = { ...el._context, schemas: { demo: demoSchema } };
    el._start({ schema: demoSchema, json: el._context.json });
    await el.updateComplete;
    return { el, saves };
  }

  const restore = (json) => new Promise((resolve) => {
    formEvents.restoreRequest.emit({ json, resolve });
  });

  it('broadcasts the open document, and none once it leaves the page', async () => {
    const el = await mountReady();
    let state;
    const unsubscribe = formEvents.documentState.subscribe((documentState) => {
      state = documentState;
    });
    expect(state).to.deep.equal({ path: '/adobe/demo/page.html', canWrite: true });
    el.remove();
    unsubscribe();
    expect(state).to.equal(null);
  });

  it('saves a restored version before editing it', async () => {
    const { el, saves } = await mountSaving();
    const before = el._persistence;

    expect(await restore(validDoc({ name: 'Grace' }))).to.be.true;
    expect(saves).to.have.lengthOf(1);
    expect(saves[0]).to.include('Grace');
    expect(el._editor.getState().document.data.name).to.equal('Grace');
    expect(el._persistence).to.not.equal(before);
  });

  it('keeps the document and saves its later changes when saving the version fails', async () => {
    const failFirst = (opts, saved) => {
      const status = opts?.method === 'POST' && saved.length === 1 ? 500 : 200;
      return new Response('', { status });
    };
    const { el, saves } = await mountSaving(failFirst);

    expect(await restore(validDoc({ name: 'Grace' }))).to.be.false;
    expect(el._editor.getState().document.data.name).to.equal('Ada');

    el._editor.setField('/data/name', 'Ada Lovelace');
    await el._persistence.pause();
    expect(saves).to.have.lengthOf(2);
    expect(saves[1]).to.include('Ada Lovelace');
  });

  it('keeps saving the document when the version cannot be written', async () => {
    const { el, saves } = await mountSaving();
    const serializer = el._serializer();
    sinon.stub(el, '_serializer').returns((state) => {
      if (state.document.data.name === 'Grace') throw new Error('Cannot serialize');
      return serializer(state);
    });

    expect(await restore(validDoc({ name: 'Grace' }))).to.be.false;
    expect(saves).to.have.lengthOf(0);

    el._editor.setField('/data/name', 'Ada Lovelace');
    await el._persistence.pause();
    expect(saves).to.have.lengthOf(1);
    expect(saves[0]).to.include('Ada Lovelace');
  });

  it('answers a restore request that fails', async () => {
    const { el } = await mountSaving();
    sinon.stub(el, '_restore').rejects(new Error('Failed'));
    expect(await restore(validDoc({ name: 'Grace' }))).to.be.false;
  });

  it('does not save the version when another document opens before it saves', async () => {
    const { el, saves } = await mountSaving();
    const { pause } = el._persistence;
    el._persistence.pause = async () => {
      await pause();
      el._loadVersion += 1;
    };

    expect(await restore(validDoc({ name: 'Grace' }))).to.be.false;
    expect(saves).to.have.lengthOf(0);
  });

  it('does not edit the version when another document opens while it saves', async () => {
    const context = {};
    const { el } = await mountSaving((opts) => {
      if (opts?.method === 'POST') context.el._loadVersion += 1;
      return new Response('', { status: 200 });
    });
    context.el = el;
    const editor = el._editor;

    expect(await restore(validDoc({ name: 'Grace' }))).to.be.false;
    expect(el._editor).to.equal(editor);
    expect(el._editor.getState().document.data.name).to.equal('Ada');
  });

  it('does not restore a version whose schema the site does not have', async () => {
    const { el, saves } = await mountSaving();

    expect(await restore({ metadata: { schemaName: 'gone' }, data: {} })).to.be.false;
    expect(saves).to.have.lengthOf(0);
    expect(el._editor.getState().document.data.name).to.equal('Ada');
  });
});
