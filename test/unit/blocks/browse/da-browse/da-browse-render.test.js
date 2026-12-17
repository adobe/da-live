/* eslint-disable no-underscore-dangle */
import { expect } from '@esm-bundle/chai';
import { spy, stub } from 'sinon';

const { setNx } = await import('../../../../../scripts/utils.js');
setNx('/test/fixtures/nx', { hostname: 'example.com' });

await import('../../../../../blocks/browse/da-browse/da-browse.js');
const { PANEL_EVENT } = await import('../../../../fixtures/nx/utils/panel.js');
const { CHAT_EVENT } = await import('../../../../fixtures/nx/utils/chat.js');

async function completeUpdate(component) {
  const update = spy(component, 'update');
  try {
    await component.updateComplete;
    await update.lastCall?.returnValue;
    await component.updateComplete;
  } finally {
    update.restore();
  }
}

describe('da-browse render', () => {
  let el;
  let savedFetch;
  let storageDescriptor;

  function headerRoot() {
    return el.shadowRoot.querySelector('da-browse-header').shadowRoot;
  }

  async function settle() {
    await completeUpdate(el);
    await el.shadowRoot.querySelector('da-browse-header').updateComplete;
  }

  beforeEach(() => {
    storageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', { configurable: true, value: sessionStorage });
    savedFetch = window.fetch;
    localStorage.removeItem('da-browse-settings');
    window.fetch = () => Promise.resolve(new Response('[]', { status: 200 }));
  });

  afterEach(() => {
    window.fetch = savedFetch;
    if (el && el.parentElement) el.remove();
    el = null;
    localStorage.removeItem('da-browse-settings');
    Object.defineProperty(window, 'localStorage', storageDescriptor);
  });

  async function fixture(details) {
    el = document.createElement('da-browse');
    el.details = details;
    const listUpdate = spy(customElements.get('da-list').prototype, 'update');
    try {
      document.body.appendChild(el);
      await settle();
      await Promise.all(listUpdate.getCalls().map((call) => call.returnValue));
      await el.browseCmp.updateComplete;
      await customElements.whenDefined('da-actionbar');
      await settle();
    } finally {
      listUpdate.restore();
    }
    return el;
  }

  async function renderToolbar(details, { chat = false } = {}) {
    await fixture(details);
    el._chatEnabled = chat;
    el.requestUpdate();
    await settle();
    await el.newCmp.updateComplete;
  }

  it('reloads files for same-site chat turns and unsubscribes while disconnected', async () => {
    await fixture({ fullpath: '/org/site', org: 'org', site: 'site', path: '' });
    const list = el.browseCmp;
    const items = [{ name: 'new.html', path: '/org/site/new.html', ext: 'html' }];
    const getList = stub(list, 'getList').resolves(items);
    const completeTurn = (detail) => {
      document.dispatchEvent(new CustomEvent(CHAT_EVENT.TURN_COMPLETED, { detail }));
    };
    try {
      completeTurn({ org: 'other', site: 'site' });
      completeTurn({ org: 'org', site: 'other' });
      completeTurn(undefined);
      await completeUpdate(list);
      expect(getList.callCount).to.equal(0);

      completeTurn({ org: 'org', site: 'site', path: 'another/page', status: 'completed' });
      await completeUpdate(list);
      expect(getList.callCount).to.equal(1);
      expect(list.items).to.equal(items);

      el.remove();
      completeTurn({ org: 'org', site: 'site' });
      expect(getList.callCount).to.equal(1);
      document.body.append(el);
      await settle();
      completeTurn({ org: 'org', site: 'site' });
      await completeUpdate(list);
      expect(getList.callCount).to.equal(2);
    } finally {
      getList.restore();
    }
  });

  it('forwards chat requests to the existing panel event', async () => {
    await renderToolbar({ fullpath: '/org/site', org: 'org', site: 'site', path: '' }, { chat: true });
    let event;
    const onOpen = (e) => { event = e; };
    document.addEventListener(PANEL_EVENT.OPEN, onOpen);
    try {
      headerRoot().querySelector('.chat-btn').click();
      expect(event.detail).to.deep.equal({ section: 'chat' });
    } finally {
      document.removeEventListener(PANEL_EVENT.OPEN, onOpen);
    }
  });

  it('replays the latest browse context only after cold chat is ready', async () => {
    await fixture({ fullpath: '/org/site', org: 'org', site: 'site', path: '' });
    const first = { path: '/org/site/first.html', name: 'first', ext: 'html' };
    const latest = { path: '/org/site/folder', name: 'folder' };
    el._handleBrowseSelection({ detail: { items: [first] } });
    const aside = document.createElement('aside');
    const chat = document.createElement('nx-chat');
    chat.attachShadow({ mode: 'open' });
    chat.shadowRoot.innerHTML = '<nx-pills></nx-pills>';
    let ready;
    chat.updateComplete = new Promise((resolve) => { ready = resolve; });
    aside.append(chat);
    document.body.append(aside);
    const contexts = [];
    const onContext = ({ detail }) => contexts.push(detail);
    try {
      const opening = el.syncChatContext(aside);
      el._handleBrowseSelection({ detail: { items: [latest] } });
      document.addEventListener('nx-add-to-chat', onContext);
      expect(contexts).to.deep.equal([]);
      ready();
      await opening;
      expect(contexts).to.deep.equal([{
        key: latest.path,
        id: latest.path,
        type: 'folder',
        label: 'folder',
        blockName: 'folder',
        innerText: 'Selected repository path: org/site/folder',
      }]);
      el._clearBrowseSelection();
      contexts.length = 0;
      await el.syncChatContext(aside);
      expect(contexts).to.deep.equal([]);
    } finally {
      document.removeEventListener('nx-add-to-chat', onContext);
      aside.remove();
    }
  });

  it('forwards a prompt from panel options to nx-chat-ao after replaying context', async () => {
    await fixture({ fullpath: '/org/site', org: 'org', site: 'site', path: '' });
    el._handleBrowseSelection({ detail: { items: [{ path: '/org/site/a.html', name: 'a', ext: 'html' }] } });
    const aside = document.createElement('aside');
    const chat = document.createElement('nx-chat-ao');
    chat.attachShadow({ mode: 'open' });
    chat.shadowRoot.innerHTML = '<nx-ao-input></nx-ao-input>';
    const input = chat.shadowRoot.querySelector('nx-ao-input');
    input.attachShadow({ mode: 'open' });
    input.shadowRoot.innerHTML = '<nx-pills></nx-pills><textarea class="chat-input"></textarea>';
    aside.append(chat);
    document.body.append(aside);
    const events = [];
    const record = ({ type, detail }) => events.push({ type, detail });
    document.addEventListener(CHAT_EVENT.ADD_TO_CHAT, record);
    document.addEventListener(CHAT_EVENT.SET_PROMPT, record);
    try {
      await el.syncChatContext(aside, { text: 'Fix it', autoSend: true });
      expect(events.map(({ type }) => type))
        .to.deep.equal([CHAT_EVENT.ADD_TO_CHAT, CHAT_EVENT.SET_PROMPT]);
      expect(events[1].detail).to.deep.equal({ text: 'Fix it', autoSend: true });
      events.length = 0;
      await el.syncChatContext(aside, { focus: true });
      expect(events.some(({ type }) => type === CHAT_EVENT.SET_PROMPT)).to.be.false;
      expect(input.shadowRoot.activeElement).to.equal(input.shadowRoot.querySelector('.chat-input'));
    } finally {
      document.removeEventListener(CHAT_EVENT.ADD_TO_CHAT, record);
      document.removeEventListener(CHAT_EVENT.SET_PROMPT, record);
      el._clearBrowseSelection();
      aside.remove();
    }
  });

  it('preloads chat during idle time and cancels pending preload on disconnect', async () => {
    await fixture({ fullpath: '/org/site', org: 'org', site: 'site', path: '' });
    const idle = stub(window, 'requestIdleCallback').returns(42);
    const cancel = stub(window, 'cancelIdleCallback');
    const load = stub().resolves(document.createElement('div'));
    try {
      el.preloadChat(load);
      expect(load.called).to.be.false;
      idle.firstCall.args[0]();
      expect(load.calledOnce).to.be.true;
      el.preloadChat(load);
      el.remove();
      expect(cancel.calledWith(42)).to.be.true;
    } finally {
      idle.restore();
      cancel.restore();
    }
  });

  it('passes permissions to creation controls and leaves breadcrumbs to nav', async () => {
    await renderToolbar({ fullpath: '/org/site', org: 'org', site: 'site', path: '' });
    el.handlePermissions({ detail: ['read', 'write'] });
    await el.updateComplete;
    expect(el.newCmp.permissions).to.deep.equal(['read', 'write']);
    expect(el.shadowRoot.querySelector('nx-breadcrumb')).to.be.null;
    expect(headerRoot().querySelector('slot:not([name])')).to.be.null;
  });

  it('persists header view requests and passes the view and size to the list', async () => {
    await renderToolbar({ fullpath: '/org/site', org: 'org', site: 'site', path: '' });
    const header = el.shadowRoot.querySelector('da-browse-header');
    header.dispatchEvent(new CustomEvent('appearancesizechange', { detail: { view: 'card', size: 'l' } }));
    header.dispatchEvent(new CustomEvent('viewchange', { detail: { view: 'card' } }));
    await settle();
    expect(el.browseCmp.view).to.equal('card');
    expect(el.browseCmp.getAttribute('size')).to.equal('l');
    expect(JSON.parse(localStorage.getItem('da-browse-settings')).view).to.equal('card');
    expect(document.createElement('da-browse')._view).to.equal('card');
  });

  it('persists header grouping requests and passes them to the list', async () => {
    await renderToolbar({ fullpath: '/org/site', org: 'org', site: 'site', path: '' });
    const header = el.shadowRoot.querySelector('da-browse-header');
    header.dispatchEvent(new CustomEvent('groupbytypechange', { detail: { group: false } }));
    await settle();
    expect(el.browseCmp.groupByType).to.be.false;
    expect(JSON.parse(localStorage.getItem('da-browse-settings'))).to.deep.equal({ groupByType: false });
    expect(document.createElement('da-browse')._groupByType).to.be.false;
  });

  it('enables preflight on the list only when the site has opted in to canvas', async () => {
    await renderToolbar({ fullpath: '/org/site', org: 'org', site: 'site', path: '' });
    el._ewEnabled = false;
    el.requestUpdate();
    await settle();
    expect(el.browseCmp.preflightEnabled).to.be.false;
    el._ewEnabled = true;
    el.requestUpdate();
    await settle();
    expect(el.browseCmp.preflightEnabled).to.be.true;
  });

  it('says when a search waits for a busy site', async () => {
    await fixture({ fullpath: '/org/site', org: 'org', site: 'site', path: '' });
    el._searchEngine = { cancelSearch() {} };
    el._search = { ...el._search, term: 'old', items: [], loading: true, pausedFor: 41200 };
    await settle();
    const notice = el.shadowRoot.querySelector('.da-search-notice');
    expect(notice.textContent.trim()).to.equal('Site busy, search continues in 42 s.');
  });

  it('says when results are incomplete and resumes the search on Try again', async () => {
    await fixture({ fullpath: '/org/site', org: 'org', site: 'site', path: '' });
    const resume = stub().resolves();
    el._searchEngine = { resume, cancelSearch() {} };
    el._search = {
      ...el._search,
      term: 'old',
      items: [],
      loading: false,
      unread: { files: 2, folders: 1, busy: true },
    };
    await settle();
    const notice = el.shadowRoot.querySelector('.da-search-notice');
    expect(notice.querySelector('p').textContent.trim())
      .to.equal("Results are incomplete: couldn't read 2 files and 1 folder because the site was busy.");
    notice.querySelector('button').click();
    await settle();
    expect(resume.calledOnce).to.be.true;
  });

  it('keeps the browse list available when navigating to the organization root', async () => {
    await renderToolbar({ fullpath: '/org/site', org: 'org', site: 'site', path: '' });
    el.details = { fullpath: '/org', org: 'org', path: '' };
    await settle();
    expect(el.browseCmp.fullpath).to.equal('/org');
    expect(el.shadowRoot.querySelectorAll('da-list').length).to.equal(1);
  });
});
