import { expect } from '@esm-bundle/chai';
import { setNx } from '../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { createCommentsStoreFor, createEditorComments } = await import('../../../../../blocks/canvas/ew-editor-doc/utils/editor-comments.js');
const { setCommentsController } = await import('../../../../../blocks/canvas/editor-utils/comments-bridge.js');

describe('ew-editor-doc comments wiring', () => {
  afterEach(() => setCommentsController(null));

  it('createCommentsStoreFor returns null when docId is missing', () => {
    const ctx = { org: 'o', repo: 's', path: 'o/s/p' };
    expect(createCommentsStoreFor({ docId: null }, ctx)).to.equal(null);
  });

  it('createCommentsStoreFor returns a store when docId present', () => {
    const ctx = { org: 'o', repo: 's', path: 'o/s/p' };
    const store = createCommentsStoreFor({ docId: 'doc-1' }, ctx);
    expect(store).to.be.an('object');
    expect(store.size).to.equal(0);
  });
});

describe('ew-editor-doc comments loading', () => {
  let originalFetch;
  let lists;

  const nextTicks = async (n = 20) => {
    for (let i = 0; i < n; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setTimeout(resolve, 0); });
    }
  };

  function makeProvider() {
    const handlers = new Set();
    return {
      synced: false,
      on(event, fn) { if (event === 'synced') handlers.add(fn); },
      off(event, fn) { if (event === 'synced') handlers.delete(fn); },
      emit(isSynced) { handlers.forEach((fn) => fn(isSynced)); },
    };
  }

  beforeEach(() => {
    lists = 0;
    originalFetch = window.fetch;
    window.fetch = (url) => {
      if (url.toString().includes('/list/')) lists += 1;
      return Promise.resolve(new Response('[]', { status: 200 }));
    };
  });
  afterEach(() => {
    window.fetch = originalFetch;
    setCommentsController(null);
  });

  it('reloads all comments after a reconnect, and stops after teardown', async () => {
    const noop = () => null;
    const comments = createEditorComments({ getView: noop, getPort: noop, getContainer: noop });
    const wsProvider = makeProvider();
    comments.createPlugin({ docId: 'doc-1' }, { org: 'o', repo: 's' }, wsProvider);
    comments.loadStore(wsProvider);

    wsProvider.emit(true);
    await nextTicks();
    expect(lists).to.equal(1);

    wsProvider.emit(false);
    wsProvider.emit(true);
    await nextTicks();
    expect(lists).to.equal(2);

    comments.teardown();
    wsProvider.emit(true);
    await nextTicks();
    expect(lists).to.equal(2);
  });
});
