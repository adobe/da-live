import { expect } from '@esm-bundle/chai';
import { setNx } from '../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { createVersionHistoryView } = await import('../../../../../blocks/shared/version/version-history-view.js');

const noop = () => {};
const adapter = {
  subscribePath: noop,
  canWrite: noop,
  subscribeCanWrite: noop,
  loadVersion: noop,
  previewDom: noop,
  buildDiff: noop,
  restore: noop,
  getCompareArea: noop,
};

describe('createVersionHistoryView', () => {
  it('loads the version history with the editor adapter only when opened', async () => {
    let loads = 0;
    const view = createVersionHistoryView({
      loadAdapter: async () => {
        loads += 1;
        return adapter;
      },
    });
    expect(view).to.include({ id: 'versions', label: 'Versions', section: 'Editor', firstParty: true });
    expect(loads).to.equal(0);
    const element = await view.load();
    expect(element.localName).to.equal('ew-canvas-versions');
    expect(element.adapter).to.equal(adapter);
  });

  it('names the members an adapter is missing', async () => {
    const partial = { ...adapter };
    delete partial.restore;
    delete partial.getCompareArea;
    const view = createVersionHistoryView({ loadAdapter: async () => partial });
    let error;
    try {
      await view.load();
    } catch (thrown) {
      error = thrown;
    }
    expect(error).to.be.instanceOf(TypeError);
    expect(error.message).to.equal('Version history adapter is missing: restore, getCompareArea');
  });

  it('rejects a missing loadAdapter when the view is created', () => {
    expect(() => createVersionHistoryView({})).to.throw(TypeError, 'loadAdapter');
  });

  it('explains the missing loadAdapter when the view is created without options', () => {
    expect(() => createVersionHistoryView()).to.throw(TypeError, 'createVersionHistoryView needs a loadAdapter function');
  });
});
