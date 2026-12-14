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

const doc = (data) => ({ metadata: { schemaName: 'demo' }, data });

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
  beforeEach(() => {
    close();
  });
  afterEach(() => {
    close();
    sinon.restore();
  });

  it('follows the open document and whether it can be written', () => {
    const paths = [];
    const unsubscribe = adapter.subscribePath((path) => paths.push(path));
    open(doc({}));
    expect(adapter.canWrite()).to.be.true;
    formEvents.documentState.emit(null);
    unsubscribe();

    expect(paths).to.deep.equal(['', '/org/site/page.html', '']);
    expect(adapter.canWrite()).to.be.false;
  });

  it('loads a version stored as HTML or as JSON', async () => {
    const json = doc({ name: 'Ada' });
    const { html } = convertJsonToHtml({ json });
    const stored = { '.html': html, '.json': JSON.stringify(json) };
    sinon.stub(window, 'fetch').callsFake(async (input) => {
      const ext = String(input).endsWith('.json') ? '.json' : '.html';
      return new Response(stored[ext], { status: 200 });
    });

    const entry = { url: '/versionsource/org/site/v1' };
    const fromHtml = await adapter.loadVersion('/org/site/page.html', { url: `${entry.url}.html` });
    const fromJson = await adapter.loadVersion('/org/site/page.json', { url: `${entry.url}.json` });

    expect(fromHtml.json.data).to.deep.equal({ name: 'Ada' });
    expect(fromJson.json).to.deep.equal(json);
  });

  it('does not load a version that is not structured content', async () => {
    sinon.stub(window, 'fetch').resolves(new Response('not json', { status: 200 }));
    expect(await adapter.loadVersion('/org/site/page.json', { versionId: 'v1' })).to.be.null;
  });

  it('compares the stored content only, not the empty rows the form adds', async () => {
    open(doc({ name: 'Ada', tags: [''] }));

    const { dom } = await adapter.buildDiff({ json: doc({ name: 'Grace' }) });

    expect(dom.querySelector('.sc-json-whole')).to.be.null;
    expect(dom.querySelector('del').textContent).to.equal('Ada');
    expect(dom.querySelector('ins').textContent).to.equal('Grace');
  });

  it('restores through the form, which saves the version', async () => {
    open(doc({ name: 'Ada' }));
    const requests = [];
    const unsubscribe = formEvents.restoreRequest.subscribe(({ json, resolve }) => {
      requests.push(json);
      resolve(true);
    });
    const restored = await adapter.restore({ json: doc({ name: 'Grace' }), path: '/org/site/page.html' });
    unsubscribe();

    expect(requests).to.deep.equal([doc({ name: 'Grace' })]);
    expect(restored).to.equal(true);
  });

  it('does not restore while the document is not ready to edit', async () => {
    formEvents.documentState.emit({ path: '/org/site/page.html', canWrite: true });
    const restored = await adapter.restore({ json: doc({ name: 'Grace' }), path: '/org/site/page.html' });
    expect(restored).to.equal(false);
  });

  it('reports a restore the form could not save', async () => {
    open(doc({ name: 'Ada' }));
    const unsubscribe = formEvents.restoreRequest.subscribe(({ resolve }) => resolve(false));
    const restored = await adapter.restore({ json: doc({ name: 'Grace' }), path: '/org/site/page.html' });
    unsubscribe();

    expect(restored).to.equal(false);
  });

  it('does not restore into another document opened while the version loaded', async () => {
    open(doc({ name: 'Ada' }), '/org/site/other.html');
    const requests = [];
    const unsubscribe = formEvents.restoreRequest.subscribe(({ json }) => requests.push(json));
    const restored = await adapter.restore({ json: doc({ name: 'Grace' }), path: '/org/site/page.html' });
    unsubscribe();

    expect(requests).to.have.length(0);
    expect(restored).to.equal(true);
  });

  it('does not report a restore left behind for another document', async () => {
    open(doc({ name: 'Ada' }));
    const unsubscribe = formEvents.restoreRequest.subscribe(({ resolve }) => {
      open(doc({ name: 'Other' }), '/org/site/other.html');
      resolve(false);
    });
    const restored = await adapter.restore({ json: doc({ name: 'Grace' }), path: '/org/site/page.html' });
    unsubscribe();

    expect(restored).to.equal(true);
  });

  it('ignores spaces HTML does not store, but not in a JSON document', async () => {
    const changes = async (path) => {
      open(doc({ name: ' Ada ' }), path);
      const { dom } = await adapter.buildDiff({ json: doc({ name: 'Ada' }) });
      return dom.querySelectorAll('del, ins').length;
    };

    expect(await changes('/org/site/page.html')).to.equal(0);
    expect(await changes('/org/site/page.json')).to.be.above(0);
  });

  it('covers the scrolling form block, not the editor inside it', () => {
    const block = document.createElement('div');
    block.className = 'form';
    block.append(document.createElement('ew-form-editor'));
    document.body.append(block);

    expect(adapter.getCompareArea()[0]).to.equal(block);
    block.remove();
  });

  it('has no compare area without the form editor, even with the chat open', () => {
    const chat = document.createElement('aside');
    chat.className = 'panel';
    chat.dataset.position = 'before';
    document.body.append(chat);

    expect(adapter.getCompareArea()).to.deep.equal([]);
    chat.remove();
  });
});
