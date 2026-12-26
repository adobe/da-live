import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setNx, getNx, getNx2Api } from '../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { default: init, showNotPermitted, removeNotPermitted } = await import('../../../../blocks/edit/edit.js');
const { source } = await getNx2Api();
const { setImsResult } = await import(`${getNx()}/utils/ims.js`);

describe('edit entry point', () => {
  it('records the opened document in Recent with its .html path', async () => {
    const { href } = window.location;
    const { title } = document;
    const savedSocket = window.WebSocket;
    const el = document.createElement('div');
    let socketClosed;
    const closed = new Promise((resolve) => { socketClosed = resolve; });
    window.WebSocket = function FakeWebSocket() {
      this.readyState = 0;
      this.send = () => {};
      this.close = socketClosed;
    };
    const clock = sinon.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    sinon.stub(window, 'fetch').resolves(new Response('', { status: 200 }));
    sinon.stub(source, 'get').resolves({ status: 403, permissions: [] });
    setImsResult({ accessToken: { token: 'test-token' } });
    const setItem = sinon.stub(Storage.prototype, 'setItem');
    const writes = [];
    setItem.callsFake(function record(key, value) {
      if (key === 'da-recent-files') writes.push(JSON.parse(value));
      else setItem.wrappedMethod.call(this, key, value);
    });
    const addListener = sinon.spy(window, 'addEventListener');
    try {
      window.history.replaceState(null, '', '/edit#/org/site/docs/page');
      await init(el);
      await closed;
      expect(writes[0]['/org/site'][0].path).to.equal('/org/site/docs/page.html');
      expect(document.title).to.equal('Edit page | Experience Workspace');
    } finally {
      addListener.getCalls().forEach(({ args }) => window.removeEventListener(...args));
      clock.uninstall();
      sinon.restore();
      setImsResult(undefined);
      window.WebSocket = savedSocket;
      window.history.replaceState(null, '', href);
      document.title = title;
    }
  });
});

describe('edit not permitted message', () => {
  let el;
  let daTitle;

  beforeEach(() => {
    // Keep the fixture detached: <da-content> is a real Lit element that
    // renders from `details` once connected. These tests only exercise the
    // DOM swap, so it must never connect (and never render without details).
    el = document.createElement('div');
    el.append(document.createElement('da-content'));
    daTitle = {};
  });

  it('removes the editor, hides the title actions and shows the shared message', () => {
    showNotPermitted({ el, daTitle, message: 'Not permitted' });
    expect(el.querySelectorAll('da-content').length).to.equal(0);
    expect(daTitle.hideActions).to.be.true;
    const box = el.querySelector('.da-edit-not-permitted .empty-list');
    expect(box.querySelector('h3').textContent).to.equal('Not permitted');
    expect(box.querySelectorAll('.empty-list-action').length).to.equal(1);
  });

  it('removes the message and restores the title actions', () => {
    showNotPermitted({ el, daTitle, message: 'Not permitted' });
    removeNotPermitted({ el, daTitle });
    expect(el.querySelectorAll('.da-edit-not-permitted').length).to.equal(0);
    expect(daTitle.hideActions).to.be.false;
  });
});

describe('edit content cookie', () => {
  let href;
  let title;
  let savedSocket;
  let clock;
  let addListener;
  let closed;

  beforeEach(() => {
    href = window.location.href;
    title = document.title;
    savedSocket = window.WebSocket;
    let socketClosed;
    closed = new Promise((resolve) => { socketClosed = resolve; });
    window.WebSocket = function FakeWebSocket() {
      this.readyState = 0;
      this.send = () => {};
      this.close = socketClosed;
    };
    clock = sinon.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    sinon.stub(source, 'get').resolves({ status: 403, permissions: [] });
    setImsResult({ accessToken: { token: 'test-token' } });
    addListener = sinon.spy(window, 'addEventListener');
  });

  afterEach(() => {
    addListener.getCalls().forEach(({ args }) => window.removeEventListener(...args));
    clock.uninstall();
    sinon.restore();
    setImsResult(undefined);
    localStorage.removeItem('hlx6-upgrade');
    window.WebSocket = savedSocket;
    window.history.replaceState(null, '', href);
    document.title = title;
  });

  async function openPage(site, ping) {
    const fetchStub = sinon.stub(window, 'fetch').resolves(new Response('', { status: 200 }));
    ping(fetchStub.withArgs(sinon.match(`/ping/org/${site}`)));
    window.history.replaceState(null, '', `/edit#/org/${site}/docs/page`);
    await init(document.createElement('div'));
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    return fetchStub.args.map(([url]) => String(url)).filter((url) => url.startsWith('https://content.da.live/'));
  }

  it('is requested on a legacy site', async () => {
    const urls = await openPage('cookie-legacy', (stub) => stub.resolves(new Response('', { status: 200 })));
    await closed;
    expect(urls).to.deep.equal(['https://content.da.live/org/cookie-legacy/.gimme_cookie']);
  });

  it('is not requested on a Helix 6 site', async () => {
    const urls = await openPage('cookie-hlx6', (stub) => stub.resolves(
      new Response('', { status: 200, headers: { 'x-api-upgrade-available': 'true' } }),
    ));
    await closed;
    expect(urls).to.deep.equal([]);
  });

  it('is requested when the Helix 6 check fails', async () => {
    const urls = await openPage('cookie-broken', (stub) => stub.rejects(new Error('offline')));
    expect(urls).to.deep.equal(['https://content.da.live/org/cookie-broken/.gimme_cookie']);
  });
});
