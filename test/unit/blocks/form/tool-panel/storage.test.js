import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import {
  PINNED_VIEWS_KEY,
  persistActiveView,
  persistPinnedViews,
  readPinnedViews,
  resolveInitialView,
} from '../../../../../blocks/form/tool-panel/storage.js';
import { toolPanelHost } from '../../../../../blocks/form/tool-panel/host.js';

describe('form tool panel storage', () => {
  afterEach(() => sessionStorage.clear());

  it('restores the pinned panels after a reload', () => {
    expect(readPinnedViews()).to.deep.equal(['outline']);

    toolPanelHost.persistPinnedViews(['outline', 'locale']);

    expect(toolPanelHost.readPinnedViews()).to.deep.equal(['outline', 'locale']);
  });

  it('falls back to the outline for unreadable pins', () => {
    sessionStorage.setItem(PINNED_VIEWS_KEY, '{oops');
    expect(readPinnedViews()).to.deep.equal(['outline']);
    sessionStorage.setItem(PINNED_VIEWS_KEY, JSON.stringify(['locale', 'locale', '', 3]));
    expect(readPinnedViews()).to.deep.equal(['locale']);
  });

  it('reopens the last panel only while it is still offered', () => {
    persistActiveView('locale');

    expect(resolveInitialView({ availableIds: new Set(['outline', 'locale']) })).to.equal('locale');
    expect(toolPanelHost.resolveInitialView({ availableIds: ['outline'] })).to.equal(undefined);
  });

  it('ignores storage that cannot be used', () => {
    const deny = () => { throw new Error('denied'); };
    const broken = { getItem: deny, setItem: deny };

    expect(() => persistPinnedViews(['locale'], broken)).not.to.throw();
    expect(readPinnedViews(broken)).to.deep.equal(['outline']);
    expect(resolveInitialView({ availableIds: ['outline'] }, broken)).to.equal(undefined);
  });
});
