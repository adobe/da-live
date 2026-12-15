import { expect } from '@esm-bundle/chai';
import { render } from 'da-lit';
import { renderCommentMenu, renderListView } from '../../../../../../blocks/canvas/comments/helpers/templates.js';

function menuItemIds(panel, { isRoot = true, canEdit = true, isResolved = false } = {}) {
  const host = document.createElement('div');
  render(
    renderCommentMenu(panel, { id: 'c1' }, 't1', isRoot, canEdit, isResolved),
    host,
  );
  const menu = host.querySelector('nx-menu');
  return (menu?.items ?? []).map((i) => i.id).filter(Boolean);
}

describe('comments helpers/templates renderCommentMenu', () => {
  it('offers "Add to chat" on an active root thread', () => {
    expect(menuItemIds({ currentUser: { id: 'u' } })).to.include('chat');
  });

  it('hides "Add to chat" on a resolved thread but keeps share', () => {
    const ids = menuItemIds({ currentUser: { id: 'u' } }, { isResolved: true });
    expect(ids).to.not.include('chat');
    expect(ids).to.include('link');
    expect(ids).to.include('reopen');
  });

  it('hides "Add to chat" when the site has ew.disableChat set', () => {
    const ids = menuItemIds({ currentUser: { id: 'u' }, chatDisabled: true });
    expect(ids).to.not.include('chat');
    expect(ids).to.include('link');
  });

  it('never offers "Add to chat" on a reply', () => {
    expect(menuItemIds({ currentUser: { id: 'u' } }, { isRoot: false })).to.not.include('chat');
  });
});

describe('comments helpers/templates renderListView', () => {
  const listText = (loadError, visibleThreads = []) => {
    const host = document.createElement('div');
    const panel = { _activeTab: 'active', controller: { loadError } };
    render(renderListView(panel, { visibleThreads, tabCounts: { active: 0, resolved: 0 } }), host);
    return host.querySelector('.ew-comments-list').textContent.replace(/\s+/g, ' ').trim();
  };

  it('says comments could not be loaded instead of saying there are none', () => {
    const text = listText(true);
    expect(text).to.include("Couldn't load comments");
    expect(text).to.not.include('No comments yet');
  });

  it('says some comments could not be loaded above the ones that did', () => {
    const thread = { id: 't1', author: { id: 'a', name: 'A' }, body: 'hi', createdAt: 0, replies: [] };
    const host = document.createElement('div');
    const panel = { _activeTab: 'active', controller: { loadError: true }, canEditComment: () => false };
    const viewModel = { visibleThreads: [thread], tabCounts: { active: 1, resolved: 0 } };
    render(renderListView(panel, viewModel), host);
    const text = host.textContent.replace(/\s+/g, ' ');
    expect(text).to.include("Couldn't load some comments");
    expect(text).to.include('hi');
  });

  it('says there are no comments when they loaded', () => {
    const text = listText(false);
    expect(text).to.include('No comments yet');
    expect(text).to.not.include("Couldn't load comments");
  });
});
