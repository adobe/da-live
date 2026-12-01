import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import '../../setup-nx.js';
import { createEngine } from '../../../../deps/da-sc-sdk/dist/index.js';
import '../../../../blocks/form/editor.js';
import { formEvents } from '../../../../blocks/form/events.js';
import { attachPersistence } from '../../../../blocks/form/persistence/index.js';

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

  el._details = { owner: 'adobe', repo: 'demo', name: 'page', fullpath: '/adobe/demo/page.html' };
  el._editor = engine;
  el._state = engine.getState();
  el._context = { status: 'ready', schemaName: 'demo', schema: demoSchema, json };
  el._nav = { pointer: '/data', origin: null, seq: 0 };
  el.ctx = { org: 'adobe', repo: 'demo', path: 'adobe/demo/page' };

  await el.updateComplete;
  return el;
}

// Types into the name field like an author. The edit waits in the debounce.
async function typeName(form, value) {
  const fields = form.shadowRoot.querySelector('ew-form-fields');
  const field = fields.shadowRoot.querySelector('[data-pointer="/data/name"]');
  await field.updateComplete;
  const input = field.shadowRoot.querySelector('input');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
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

  it('saves pending input before another document loads', async () => {
    const form = await mountReady();
    const saves = [];
    const save = async ({ html }) => {
      saves.push(html);
      return { ok: true };
    };
    form._editor = createEngine({
      schema: demoSchema,
      document: validDoc({ name: 'Ada' }),
      onChange: form._onChange,
    });
    form._state = form._editor.getState();
    form._persistence = attachPersistence(form._editor, { path: form._details.fullpath, save });
    await form.updateComplete;
    await typeName(form, 'Grace');
    sinon.stub(window, 'fetch').resolves(new Response('', { status: 404 }));
    sinon.stub(Storage.prototype, 'setItem');

    await Object.getPrototypeOf(form)._loadContext.call(form);

    expect(saves).to.have.lengthOf(1);
    expect(saves[0]).to.include('Grace');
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
    expect(seen.nav).to.equal(form._nav);
  });

  it('selects the pointer an outline jump asks for', async () => {
    const form = await mountReady();
    formEvents.jumpRequest.emit({ pointer: '/data/name' });
    expect(form._nav).to.include({ pointer: '/data/name', origin: 'outline' });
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

  it('renders the schema selector when asked to choose', async () => {
    const el = makeForm();
    el._context = {
      status: 'select-schema',
      schemas: { demo: demoSchema },
    };
    el.ctx = { org: 'adobe', repo: 'demo', path: 'adobe/demo/page' };
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.ew-form-schema-heading')).to.exist;
    expect(el.shadowRoot.querySelector('ew-form-picker')).to.exist;
    // The "open Schema Editor" guidance renders as a sibling of the picker (it
    // used to rely on ew-form-picker's description slot, which no longer exists).
    const link = el.shadowRoot.querySelector('.ew-form-schema-hint .ew-form-schema-text-link');
    expect(link, 'schema editor link').to.exist;
    expect(link.textContent).to.equal('Schema Editor');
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

  describe('forceSave()', () => {
    // A ready form that saves through the real persistence to `window.fetch`.
    async function mountSaving() {
      const form = await mountReady();
      form._start({ schema: demoSchema, json: validDoc({ name: 'Ada' }) });
      await form.updateComplete;
      return form;
    }

    const respond = (status) => sinon.stub(window, 'fetch')
      .callsFake(async () => new Response('', { status }));

    const savedHtml = (fetch) => fetch.lastCall.args[1].body.get('data').text();

    it('resolves ok when no document is loaded', async () => {
      const form = makeForm();

      const result = await form.forceSave();

      expect(result).to.deep.equal({ ok: true });
    });

    it('saves input that waits in the debounce', async () => {
      const fetch = respond(200);
      const form = await mountSaving();
      await typeName(form, 'Grace');

      const result = await form.forceSave();

      expect(result).to.deep.equal({ ok: true });
      expect(await savedHtml(fetch)).to.include('Grace');
    });

    it('resolves the error of a failed save', async () => {
      respond(403);
      const form = await mountSaving();
      await typeName(form, 'Grace');

      const result = await form.forceSave();

      expect(result).to.deep.equal({ ok: false, error: 'Could not save source document.' });
    });
  });
});
