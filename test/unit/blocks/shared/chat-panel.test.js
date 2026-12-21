import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setNx, getNx, getNxEWFlags } from '../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });
const { chatAvailability, chatTurnCompleted, getChatAvailability, getChatPanelContent } = await import('../../../../blocks/shared/chat-panel.js');
const { CHAT_EVENT } = await import(`${getNx()}/utils/chat.js`);
const { hashChange } = await import(`${getNx()}/utils/utils.js`);
const { setChatAvailability } = await getNxEWFlags();
const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });

describe('shared chat turn completion', () => {
  let unsubscribers;

  function observe(values) {
    const unsubscribe = chatTurnCompleted.subscribe((detail) => values.push(detail));
    unsubscribers.push(unsubscribe);
    return unsubscribe;
  }

  beforeEach(() => {
    unsubscribers = [];
  });

  afterEach(() => {
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    sinon.restore();
  });

  it('notifies shared consumers without canvas initialization or replaying previous turns', () => {
    const detail = { org: 'org', site: 'site', path: 'page', turnId: 'turn', status: 'completed' };
    const first = [];
    const second = [];
    const unsubscribe = observe(first);
    observe(second);
    document.dispatchEvent(new CustomEvent(CHAT_EVENT.TURN_COMPLETED, { detail }));
    expect(first).to.deep.equal([detail]);
    expect(second).to.deep.equal([detail]);

    const late = [];
    observe(late);
    expect(late).to.deep.equal([]);
    unsubscribe();
    unsubscribe();
    document.dispatchEvent(new CustomEvent(CHAT_EVENT.TURN_COMPLETED, { detail }));
    expect(first).to.deep.equal([detail]);
    expect(second).to.deep.equal([detail, detail]);
    expect(late).to.deep.equal([detail]);
  });

  it('shares and cleans up the document listener and reconnects for new consumers', () => {
    const add = sinon.spy(document, 'addEventListener');
    const remove = sinon.spy(document, 'removeEventListener');
    const unsubscribeFirst = observe([]);
    const unsubscribeSecond = observe([]);
    expect(add.withArgs(CHAT_EVENT.TURN_COMPLETED).callCount).to.equal(1);
    unsubscribeFirst();
    expect(remove.withArgs(CHAT_EVENT.TURN_COMPLETED).callCount).to.equal(0);
    unsubscribeSecond();
    expect(remove.withArgs(CHAT_EVENT.TURN_COMPLETED).callCount).to.equal(1);

    const values = [];
    observe(values);
    expect(values).to.deep.equal([]);
    const detail = { status: 'aborted' };
    document.dispatchEvent(new CustomEvent(CHAT_EVENT.TURN_COMPLETED, { detail }));
    expect(values).to.deep.equal([detail]);
  });
});

describe('shared chat availability', () => {
  let unsubscribers;

  function observe(values) {
    const unsubscribe = chatAvailability.subscribe((enabled) => values.push(enabled));
    unsubscribers.push(unsubscribe);
    return unsubscribe;
  }

  beforeEach(() => {
    unsubscribers = [];
    hashChange._set({ org: 'org', site: 'site' });
  });

  afterEach(() => {
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    setChatAvailability(async () => false);
    hashChange._set({});
  });

  it('shares one decision across subscribers and replays it without rechecking document paths', async () => {
    const contexts = [];
    setChatAvailability(async (context) => {
      contexts.push(context);
      return true;
    });
    const first = [];
    const second = [];
    observe(first);
    observe(second);
    await flush();
    expect(first.at(-1)).to.be.true;
    expect(second.at(-1)).to.be.true;

    const late = [];
    observe(late);
    expect(late).to.deep.equal([true]);
    hashChange._set({ org: 'org', site: 'site', path: '/another-document' });
    await flush();
    expect(contexts).to.deep.equal([{ org: 'org', site: 'site' }]);

    hashChange._set({ org: 'org' });
    await flush();
    expect(contexts).to.deep.equal([
      { org: 'org', site: 'site' },
      { org: 'org', site: undefined },
    ]);
  });

  it('publishes pending availability and ignores a stale enabled result after navigation', async () => {
    let release;
    const delayed = new Promise((resolve) => { release = resolve; });
    setChatAvailability(({ site }) => (site === 'site' ? delayed : false));
    const values = [];
    observe(values);
    try {
      await flush();
      expect(values.at(-1)).to.be.undefined;
      const latePending = [];
      observe(latePending);
      expect(latePending).to.deep.equal([undefined]);
      hashChange._set({ org: 'org', site: 'disabled' });
      await flush();
      expect(values.at(-1)).to.be.false;
      const lateDisabled = [];
      observe(lateDisabled);
      expect(lateDisabled).to.deep.equal([false]);
      release(true);
      await flush();
      expect(values).not.to.include(true);
    } finally {
      release(true);
      await flush();
    }
  });

  it('stops notifying disconnected consumers and rechecks when a new host subscribes', async () => {
    let release;
    const delayed = new Promise((resolve) => { release = resolve; });
    let checks = 0;
    setChatAvailability(() => {
      checks += 1;
      return checks === 1 ? delayed : false;
    });
    const disconnected = [];
    const unsubscribe = observe(disconnected);
    try {
      await flush();
      unsubscribe();
      const previous = [...disconnected];
      const current = [];
      observe(current);
      await flush();
      release(true);
      await flush();
      expect(checks).to.equal(2);
      expect(disconnected).to.deep.equal(previous);
      expect(current.at(-1)).to.be.false;
      expect(current).not.to.include(true);
    } finally {
      release(true);
      await flush();
    }
  });

  it('starts disabled for a null hash without checking flags', async () => {
    const contexts = [];
    setChatAvailability(async (context) => {
      contexts.push(context);
      return true;
    });
    hashChange._set(null);
    const values = [];
    observe(values);
    await flush();
    expect(values).to.deep.equal([false]);
    expect(contexts).to.have.length(0);
  });

  it('clears enabled availability on a null hash and rechecks when returning to the site', async () => {
    const contexts = [];
    setChatAvailability(async (context) => {
      contexts.push(context);
      return true;
    });
    const values = [];
    observe(values);
    await flush();
    expect(values.at(-1)).to.be.true;

    hashChange._set(null);
    await flush();
    expect(values.at(-1)).to.be.false;
    const late = [];
    observe(late);
    expect(late).to.deep.equal([false]);
    expect(contexts).to.have.length(1);

    hashChange._set({ org: 'org', site: 'site' });
    await flush();
    expect(values.at(-1)).to.be.true;
    expect(late.at(-1)).to.be.true;
    expect(contexts).to.deep.equal([
      { org: 'org', site: 'site' },
      { org: 'org', site: 'site' },
    ]);
  });

  it('does not check without an org and fails closed before recovering on navigation', async () => {
    const contexts = [];
    setChatAvailability(async (context) => {
      contexts.push(context);
      if (context.org === 'unavailable') throw new Error('Flags unavailable');
      return true;
    });
    hashChange._set({});
    const values = [];
    observe(values);
    await flush();
    expect(values.at(-1)).to.be.false;
    expect(contexts).to.have.length(0);

    hashChange._set({ org: 'unavailable' });
    await flush();
    expect(values.at(-1)).to.be.false;
    hashChange._set({ org: 'available' });
    await flush();
    expect(values.at(-1)).to.be.true;
    expect(contexts).to.have.length(2);
  });
});

describe('chat for an explicit site', () => {
  afterEach(() => setChatAvailability(async () => false));

  it('checks availability for the given site and stays off without an org', async () => {
    const contexts = [];
    setChatAvailability(async (context) => {
      contexts.push(context);
      return true;
    });
    expect(await getChatAvailability({ org: 'org', site: 'site' })).to.be.true;
    expect(await getChatAvailability({})).to.be.false;
    expect(contexts).to.deep.equal([{ org: 'org', site: 'site' }]);
  });

  it('fails closed when the flag check throws', async () => {
    setChatAvailability(async () => { throw new Error('offline'); });
    expect(await getChatAvailability({ org: 'org', site: 'site' })).to.be.false;
  });

  it('pins the panel chat to the given site', async () => {
    const context = { org: 'org', site: 'site' };
    const chat = await getChatPanelContent({ context })();
    expect(chat.loadedWith).to.deep.equal({ context });
    expect(chat.context).to.equal(context);
    expect((await getChatPanelContent()()).context).to.equal(undefined);
  });
});
