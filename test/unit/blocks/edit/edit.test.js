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

describe('edit permissions on Helix 6', () => {
  let statusPath;

  async function open(site, status, page = 'page') {
    const { href } = window.location;
    const { title } = document;
    const savedSocket = window.WebSocket;
    document.querySelectorAll('da-title, da-content').forEach((area) => area.remove());
    const el = document.createElement('div');
    document.body.append(el);
    window.WebSocket = function FakeWebSocket() {
      this.readyState = 0;
      this.send = () => {};
      this.close = () => {};
    };
    const clock = sinon.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    sinon.stub(window, 'fetch').callsFake(async (url) => {
      const path = String(url);
      if (path.includes('/ping/')) return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
      if (!path.includes('/status/')) return new Response('{}');
      [, statusPath] = path.split('/status');
      return status();
    });
    const resp = Object.assign(new Response('<main></main>'), { permissions: ['read', 'write'] });
    sinon.stub(source, 'get').resolves(resp);
    setImsResult({ accessToken: { token: 'test-token' } });
    const addListener = sinon.spy(window, 'addEventListener');
    try {
      window.history.replaceState(null, '', `/edit#/org/${site}/docs/${page}`);
      await init(el);
      const opened = () => el.querySelector('da-title')?.permissions;
      for (let i = 0; i < 100 && !opened(); i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => { setTimeout(resolve, 20); });
      }
      return {
        permissions: opened(),
        content: el.querySelector('da-content')?.permissions,
        message: el.querySelector('.da-edit-not-permitted h3')?.textContent,
      };
    } finally {
      el.remove();
      addListener.getCalls().forEach(({ args }) => window.removeEventListener(...args));
      clock.uninstall();
      sinon.restore();
      setImsResult(undefined);
      window.WebSocket = savedSocket;
      window.history.replaceState(null, '', href);
      document.title = title;
    }
  }

  it('opens the document read-only for a user without write', async () => {
    const { permissions, content, message } = await open('viewedit', () => Response.json({ preview: { permissions: ['list', 'read'] } }));
    expect(permissions).to.deep.equal(['list', 'read']);
    expect(content).to.deep.equal(['list', 'read']);
    expect(message).to.equal(undefined);
  });

  it('asks for the web path of an index document', async () => {
    await open('viewindex', () => Response.json({ preview: { permissions: ['read'] } }), 'index');
    expect(statusPath).to.equal('/docs/');
  });

  it('shows the reason when the permissions cannot be read', async () => {
    const { message } = await open('limitedit', () => new Response('', { status: 429 }));
    expect(message).to.equal('Could not load the document (429)');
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
