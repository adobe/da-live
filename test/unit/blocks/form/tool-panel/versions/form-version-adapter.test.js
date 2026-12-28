import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import '../../../../setup-nx.js';
import { convertJsonToHtml, createEngine } from '../../../../../../deps/da-sc-sdk/dist/index.js';
import { formEvents } from '../../../../../../blocks/form/events.js';

const { formVersionAdapter: adapter } = await import('../../../../../../blocks/form/tool-panel/versions/form-version-adapter.js');

const schema = {
  type: 'object',
  title: 'Demo',
  properties: {
    name: { type: 'string', title: 'Name' },
    tags: { type: 'array', title: 'Tags', items: { type: 'string', title: 'Tag' } },
  },
};

const createDocument = (data) => ({ metadata: { title: 'Demo', schemaName: 'demo' }, data });

/** Opens a document in the stand-in form. */
function open(json, path = '/org/site/page.html') {
  const state = createEngine({ schema, document: json }).getState();
  formEvents.documentState.emit({ path, canWrite: true });
  formEvents.formState.emit(state);
  return state;
}

const close = () => {
  formEvents.documentState.emit(null);
  formEvents.formState.emit(null);
};

describe('formVersionAdapter', () => {
  const cleanups = [];
  const registerCleanup = (cleanup) => {
    cleanups.push(cleanup);
    return cleanup;
  };

  beforeEach(() => {
    close();
  });

  afterEach(() => {
    while (cleanups.length) cleanups.pop()();
    close();
    sinon.restore();
  });

  it('tracks the path and write access when a document opens', () => {
    const paths = [];
    registerCleanup(adapter.subscribePath((path) => paths.push(path)));

    open(createDocument({}));

    expect(paths).to.deep.equal(['', '/org/site/page.html']);
    expect(adapter.canWrite()).to.be.true;
  });

  it('clears the path and write access when a document closes', () => {
    open(createDocument({}));
    const paths = [];
    registerCleanup(adapter.subscribePath((path) => paths.push(path)));

    formEvents.documentState.emit(null);

    expect(paths).to.deep.equal(['/org/site/page.html', '']);
    expect(adapter.canWrite()).to.be.false;
  });

  it('notifies write-access subscribers when the document state changes', () => {
    const writeStates = [];
    registerCleanup(adapter.subscribeCanWrite(() => writeStates.push(adapter.canWrite())));

    formEvents.documentState.emit({ path: '/org/site/page.html', canWrite: true });

    expect(writeStates).to.deep.equal([false, true]);
  });

  it('loads a version stored as HTML', async () => {
    const json = createDocument({ name: 'Ada' });
    const { html } = convertJsonToHtml({ json });
    sinon.stub(window, 'fetch').resolves(new Response(html, { status: 200 }));

    const loaded = await adapter.loadVersion('/org/site/page.html', { url: '/versionsource/org/site/v1.html' });

    expect(loaded.json.data).to.deep.equal({ name: 'Ada' });
  });

  it('loads a version stored as JSON', async () => {
    const json = createDocument({ name: 'Ada' });
    sinon.stub(window, 'fetch').resolves(new Response(JSON.stringify(json), { status: 200 }));

    const loaded = await adapter.loadVersion('/org/site/page.json', { url: '/versionsource/org/site/v1.json' });

    expect(loaded.json).to.deep.equal(json);
  });

  it('rejects a JSON version that cannot be parsed', async () => {
    sinon.stub(window, 'fetch').resolves(new Response('not json', { status: 200 }));

    const loaded = await adapter.loadVersion('/org/site/page.json', { versionId: 'v1' });

    expect(loaded).to.be.null;
  });

  it('rejects a JSON version without a schemaName', async () => {
    sinon.stub(window, 'fetch').resolves(new Response('{}', { status: 200 }));

    const loaded = await adapter.loadVersion('/org/site/page.json', { versionId: 'v1' });

    expect(loaded).to.be.null;
  });

  it('rejects a plain HTML version that is not structured content', async () => {
    sinon.stub(window, 'fetch').resolves(new Response('<main><div><p>Hello</p></div></main>', { status: 200 }));

    const loaded = await adapter.loadVersion('/org/site/page.html', { url: '/versionsource/org/site/v1.html' });

    expect(loaded).to.be.null;
  });

  it('renders a version preview in its stored shape without empty values', () => {
    const dom = adapter.previewDom({ json: createDocument({ name: 'Ada', tags: [''] }) });

    const text = dom.textContent;
    expect(text).to.include('"name": "Ada"');
    expect(text).to.not.include('"tags"');
  });

  it('compares the stored content only, not the empty rows the form adds', async () => {
    open(createDocument({ name: 'Ada', tags: [''] }));

    const { dom } = await adapter.buildDiff({ json: createDocument({ name: 'Grace' }) });

    expect(dom.querySelector('.sc-json-whole')).to.be.null;
    expect(dom.querySelector('del').textContent).to.equal('Ada');
    expect(dom.querySelector('ins').textContent).to.equal('Grace');
  });

  it('restores through the form, which saves the version', async () => {
    open(createDocument({ name: 'Ada' }));
    const requests = [];
    registerCleanup(formEvents.restoreRequest.subscribe(({ json, resolve }) => {
      requests.push(json);
      resolve(true);
    }));

    const restored = await adapter.restore({ json: createDocument({ name: 'Grace' }), path: '/org/site/page.html' });

    expect(requests).to.deep.equal([createDocument({ name: 'Grace' })]);
    expect(restored).to.equal(true);
  });

  it('does not restore while the document is not ready to edit', async () => {
    formEvents.documentState.emit({ path: '/org/site/page.html', canWrite: true });

    const restored = await adapter.restore({ json: createDocument({ name: 'Grace' }), path: '/org/site/page.html' });

    expect(restored).to.equal(false);
  });

  it('reports a restore the form could not save', async () => {
    open(createDocument({ name: 'Ada' }));
    registerCleanup(formEvents.restoreRequest.subscribe(({ resolve }) => resolve(false)));

    const restored = await adapter.restore({ json: createDocument({ name: 'Grace' }), path: '/org/site/page.html' });

    expect(restored).to.equal(false);
  });

  it('returns false without restoring when another document opened while the version loaded', async () => {
    open(createDocument({ name: 'Ada' }), '/org/site/other.html');
    const requests = [];
    registerCleanup(formEvents.restoreRequest.subscribe(({ json }) => requests.push(json)));

    const restored = await adapter.restore({ json: createDocument({ name: 'Grace' }), path: '/org/site/page.html' });

    expect(requests).to.have.length(0);
    expect(restored).to.equal(false);
  });

  it('returns false when another document opens before a restore settles', async () => {
    open(createDocument({ name: 'Ada' }));
    registerCleanup(formEvents.restoreRequest.subscribe(({ resolve }) => {
      open(createDocument({ name: 'Other' }), '/org/site/other.html');
      resolve(true);
    }));

    const restored = await adapter.restore({ json: createDocument({ name: 'Grace' }), path: '/org/site/page.html' });

    expect(restored).to.equal(false);
  });

  it('ignores spaces that HTML does not store when comparing HTML documents', async () => {
    open(createDocument({ name: ' Ada ' }), '/org/site/page.html');

    const { dom } = await adapter.buildDiff({ json: createDocument({ name: 'Ada' }) });

    expect(dom.querySelectorAll('del, ins')).to.have.lengthOf(0);
  });

  it('keeps space differences when comparing JSON documents', async () => {
    open(createDocument({ name: ' Ada ' }), '/org/site/page.json');

    const { dom } = await adapter.buildDiff({ json: createDocument({ name: 'Ada' }) });

    expect(dom.querySelectorAll('del, ins').length).to.be.above(0);
  });

  it('covers the scrolling form block, not the editor inside it', () => {
    const block = document.createElement('div');
    block.className = 'form';
    block.append(document.createElement('ew-form-editor'));
    document.body.append(block);
    registerCleanup(() => block.remove());

    const area = adapter.getCompareArea();

    expect(area[0]).to.equal(block);
  });

  it('has no compare area without the form editor, even with the chat open', () => {
    const chat = document.createElement('aside');
    chat.className = 'panel';
    chat.dataset.position = 'before';
    document.body.append(chat);
    registerCleanup(() => chat.remove());

    const area = adapter.getCompareArea();

    expect(area).to.deep.equal([]);
  });
});
