import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import '../../setup-nx.js';
import { convertJsonToHtml, createEngine } from '../../../../deps/da-sc-sdk/dist/index.js';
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
  const cleanups = [];
  let latestFormState = null;

  const registerCleanup = (cleanup) => {
    cleanups.push(cleanup);
    return cleanup;
  };

  beforeEach(() => {
    latestFormState = null;
    registerCleanup(formEvents.formState.subscribe((state) => {
      latestFormState = state;
    }));
  });

  afterEach(() => {
    while (cleanups.length) cleanups.pop()();
  });

  const DEBOUNCE_DELAY_MILLISECONDS = 350;
  const createVersionDocument = (data = {}) => ({ metadata: { title: 'Demo', schemaName: 'demo' }, data });
  let siteCounter = 0;

  const waitForDocumentState = (predicate) => new Promise((resolve) => {
    let settled = false;
    let stop;
    const unsubscribe = formEvents.documentState.subscribe((state) => {
      if (!settled && predicate(state)) {
        settled = true;
        stop?.();
        resolve(state);
      }
    });
    stop = unsubscribe;
    if (settled) {
      unsubscribe();
    } else {
      registerCleanup(unsubscribe);
    }
  });

  // Mounts a real form loaded through public `ctx` and `fetch`, recording POST bodies.
  async function mountSaving({
    onSave = () => new Response('', { status: 200 }),
    extraSchemas = {},
    onSchemaFetch,
  } = {}) {
    siteCounter += 1;
    const repo = `verhist-${siteCounter}`;
    const pagePath = `/adobe/${repo}/page.html`;
    const otherPath = `/adobe/${repo}/other.html`;
    const documents = {
      [pagePath]: convertJsonToHtml({ json: createVersionDocument({ name: 'Ada' }) }).html,
      [otherPath]: convertJsonToHtml({ json: createVersionDocument({ name: 'Other' }) }).html,
    };
    const schemaEntries = { demo: demoSchema, ...extraSchemas };
    const schemaFiles = Object.entries(schemaEntries).map(([name, schema]) => ({
      name,
      ext: 'html',
      path: `/adobe/${repo}/.da/forms/schemas/${name}.html`,
      html: `<body><main><div><code>${JSON.stringify(schema)}</code></div></main></body>`,
    }));
    const saves = [];
    const saveWaiters = [];
    const notifySaveWaiters = () => {
      for (let index = saveWaiters.length - 1; index >= 0; index -= 1) {
        if (saves.length >= saveWaiters[index].expectedCount) {
          saveWaiters.splice(index, 1)[0].resolve();
        }
      }
    };
    const waitForSaves = (expectedCount) => {
      if (saves.length >= expectedCount) {
        return Promise.resolve();
      }
      return new Promise((resolve) => {
        saveWaiters.push({ expectedCount, resolve });
      });
    };
    sinon.stub(window, 'fetch').callsFake(async (input, options) => {
      const url = String(input?.url ?? input);
      if (options?.method === 'POST') {
        saves.push(await options.body.get('data').text());
        notifySaveWaiters();
        return onSave(options, saves);
      }
      if (url.includes('/list/') && url.endsWith('/.da/forms/schemas')) {
        return new Response(
          JSON.stringify(schemaFiles.map(({ name, ext, path }) => ({ name, ext, path }))),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      const schemaMatch = schemaFiles.find(({ path }) => url.endsWith(path));
      if (schemaMatch) {
        if (onSchemaFetch) {
          return onSchemaFetch(schemaMatch);
        }
        return new Response(schemaMatch.html, { status: 200 });
      }
      const match = Object.entries(documents).find(([path]) => url.endsWith(path));
      if (match) {
        return new Response(match[1], { status: 200 });
      }
      return new Response('', { status: 404 });
    });

    const formEditor = document.createElement('ew-form-editor');
    mounted.push(formEditor);
    document.body.append(formEditor);

    const ready = waitForDocumentState((state) => state?.path === pagePath && state.canWrite);
    formEditor.ctx = { org: 'adobe', repo, path: `adobe/${repo}/page` };
    await ready;
    await formEditor.updateComplete;
    return {
      formEditor, saves, waitForSaves, repo, pagePath, otherPath,
    };
  }

  const restore = (json) => new Promise((resolve) => {
    formEvents.restoreRequest.emit({ json, resolve });
  });

  const commitNameField = async (formEditor, value) => {
    const fields = formEditor.shadowRoot.querySelector('ew-form-fields');
    await fields.updateComplete;
    const clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    registerCleanup(() => clock.restore());
    const input = fields.shadowRoot.querySelector('ew-form-input');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    clock.tick(DEBOUNCE_DELAY_MILLISECONDS);
  };

  it('broadcasts the open document once the form is ready', async () => {
    const { pagePath } = await mountSaving();
    let state;
    registerCleanup(formEvents.documentState.subscribe((documentState) => {
      state = documentState;
    }));

    expect(state).to.deep.equal({ path: pagePath, canWrite: true });
  });

  it('clears the open document when the form leaves the page', async () => {
    const { formEditor } = await mountSaving();
    let state;
    registerCleanup(formEvents.documentState.subscribe((documentState) => {
      state = documentState;
    }));

    formEditor.remove();

    expect(state).to.equal(null);
  });

  it('saves a restored version before editing it', async () => {
    const { saves } = await mountSaving();

    const restored = await restore(createVersionDocument({ name: 'Grace' }));

    expect(restored).to.be.true;
    expect(saves).to.have.lengthOf(1);
    expect(saves[0]).to.include('Grace');
    expect(latestFormState.document.data.name).to.equal('Grace');
  });

  it('rejects a second restore while a restore save is already in flight', async () => {
    let releaseSave;
    const { saves, waitForSaves } = await mountSaving({
      onSave: () => new Promise((resolve) => {
        releaseSave = () => resolve(new Response('', { status: 200 }));
      }),
    });

    const firstRestore = restore(createVersionDocument({ name: 'Grace' }));
    await waitForSaves(1);
    const secondRestore = await restore(createVersionDocument({ name: 'Linus' }));
    releaseSave();

    expect(secondRestore).to.be.false;
    expect(await firstRestore).to.be.true;
    expect(saves).to.have.lengthOf(1);
    expect(latestFormState.document.data.name).to.equal('Grace');
  });

  it('keeps the current document when saving the restored version fails', async () => {
    const onSave = () => new Response('', { status: 500 });
    await mountSaving({ onSave });

    const restored = await restore(createVersionDocument({ name: 'Grace' }));

    expect(restored).to.be.false;
    expect(latestFormState.document.data.name).to.equal('Ada');
  });

  it('keeps saving later edits after a failed restore', async () => {
    const onSave = (options, saved) => new Response('', { status: saved.length === 1 ? 500 : 200 });
    const { formEditor, saves, waitForSaves } = await mountSaving({ onSave });
    await restore(createVersionDocument({ name: 'Grace' }));

    await commitNameField(formEditor, 'Ada Lovelace');
    await waitForSaves(2);

    expect(latestFormState.document.data.name).to.equal('Ada Lovelace');
    expect(saves[1]).to.include('Ada Lovelace');
  });

  it('does not save the version when another document opens while an autosave is in flight', async () => {
    let releaseAutosave;
    const { formEditor, saves, waitForSaves, repo, otherPath } = await mountSaving({
      onSave: () => new Promise((resolve) => {
        releaseAutosave = () => resolve(new Response('', { status: 200 }));
      }),
    });

    await commitNameField(formEditor, 'Ada Edit');
    await waitForSaves(1);
    const pendingRestore = restore(createVersionDocument({ name: 'Grace' }));

    const switched = waitForDocumentState((state) => state?.path === otherPath && state.canWrite);
    formEditor.ctx = { org: 'adobe', repo, path: `adobe/${repo}/other` };
    await switched;
    releaseAutosave();

    expect(await pendingRestore).to.be.false;
    expect(saves).to.have.lengthOf(1);
    expect(latestFormState.document.data.name).to.equal('Other');
  });

  it('does not edit the version when another document opens while the restore saves', async () => {
    let switched;
    const context = {};
    const mountedForm = await mountSaving({
      onSave: () => {
        switched = waitForDocumentState(
          (state) => state?.path === context.otherPath && state.canWrite,
        );
        context.formEditor.ctx = { org: 'adobe', repo: context.repo, path: `adobe/${context.repo}/other` };
        return new Response('', { status: 200 });
      },
    });
    Object.assign(context, mountedForm);

    const restored = await restore(createVersionDocument({ name: 'Grace' }));
    await switched;

    expect(restored).to.be.false;
    expect(latestFormState.document.data.name).to.equal('Other');
  });

  it('does not restore a version whose schema the site does not have', async () => {
    const { saves } = await mountSaving();

    const restored = await restore({ metadata: { title: 'Gone', schemaName: 'gone' }, data: {} });

    expect(restored).to.be.false;
    expect(saves).to.have.lengthOf(0);
    expect(latestFormState.document.data.name).to.equal('Ada');
  });

  it('rejects a version whose schemaName matches an inherited Object.prototype key', async () => {
    const { saves } = await mountSaving();

    const restored = await restore({ metadata: { title: 'Bad', schemaName: 'toString' }, data: {} });

    expect(restored).to.be.false;
    expect(saves).to.have.lengthOf(0);
    expect(latestFormState.document.data.name).to.equal('Ada');
  });

  it('loads and restores a version that uses another valid site schema', async () => {
    const articleSchema = {
      type: 'object',
      title: 'Article',
      properties: { headline: { type: 'string', title: 'Headline' } },
    };
    const { saves } = await mountSaving({ extraSchemas: { article: articleSchema } });

    const restored = await restore({
      metadata: { title: 'Old article', schemaName: 'article' },
      data: { headline: 'Restored headline' },
    });

    expect(restored).to.be.true;
    expect(saves).to.have.lengthOf(1);
    expect(saves[0]).to.include('Restored headline');
    expect(latestFormState.document.metadata.schemaName).to.equal('article');
    expect(latestFormState.document.data.headline).to.equal('Restored headline');
  });

  it('aborts restore when another document opens while an uncached schema loads', async () => {
    const articleSchema = {
      type: 'object',
      title: 'Article',
      properties: { headline: { type: 'string', title: 'Headline' } },
    };
    let releaseArticleSchema;
    const { formEditor, saves, repo, otherPath } = await mountSaving({
      extraSchemas: { article: articleSchema },
      onSchemaFetch: (schemaFile) => {
        if (schemaFile.name === 'article') {
          return new Promise((resolve) => {
            releaseArticleSchema = () => resolve(new Response(schemaFile.html, { status: 200 }));
          });
        }
        return new Response(schemaFile.html, { status: 200 });
      },
    });

    const pendingRestore = restore({
      metadata: { title: 'Old article', schemaName: 'article' },
      data: { headline: 'Restored headline' },
    });
    const switched = waitForDocumentState((state) => state?.path === otherPath && state.canWrite);
    formEditor.ctx = { org: 'adobe', repo, path: `adobe/${repo}/other` };
    await switched;
    releaseArticleSchema();

    expect(await pendingRestore).to.be.false;
    expect(saves).to.have.lengthOf(0);
    expect(latestFormState.document.data.name).to.equal('Other');
  });
});
