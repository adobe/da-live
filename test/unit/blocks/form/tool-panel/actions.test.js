import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { NAV_ORIGIN, formEvents } from '../../../../../blocks/form/events.js';
import { createFormActions } from '../../../../../blocks/form/tool-panel/actions.js';

const send = (actions, action, details, requestId = 'r1') => {
  const port = { postMessage: sinon.spy() };
  const handled = actions.onMessage({ action, requestId, details }, port);
  return { handled, reply: port.postMessage.firstCall?.args[0] };
};

describe('createFormActions', () => {
  let unsubscribe;
  afterEach(() => unsubscribe?.());

  it('ignores the actions it does not know', () => {
    const port = { postMessage: sinon.spy() };
    expect(createFormActions({ path: 'a' }).onMessage({ action: 'other' }, port)).to.equal(false);
    expect(port.postMessage.called).to.equal(false);
  });

  it('asks the editor to select a field and returns its answer', () => {
    const requests = [];
    unsubscribe = formEvents.jumpRequest.subscribe((request) => {
      requests.push(request);
      request.reply({ ok: true });
    });
    const actions = createFormActions({ path: 'forms/roast' });

    const { handled, reply } = send(actions, 'setSelection', { pointer: '/data/title', path: '/forms/roast.json' });

    expect(handled).to.equal(true);
    expect(requests[0]).to.include({ pointer: '/data/title', origin: NAV_ORIGIN.EXTENSION });
    expect(reply).to.deep.equal({ action: 'sdkResponse', requestId: 'r1', result: { ok: true } });
  });

  it('answers not-open for another document or when no editor listens', () => {
    const actions = createFormActions({ path: 'forms/roast' });

    expect(send(actions, 'setSelection', { pointer: '/data/title', path: 'forms/other' }).reply.result)
      .to.deep.equal({ ok: false, error: 'not-open' });
    expect(send(actions, 'setSelection', { pointer: '/data/title' }).reply.result)
      .to.deep.equal({ ok: false, error: 'not-open' });
  });

  it('rejects pointers outside the data', () => {
    const actions = createFormActions({ path: 'forms/roast' });
    ['/metadata/schemaName', 'data/title', undefined].forEach((pointer) => {
      expect(send(actions, 'setSelection', { pointer }).reply.result)
        .to.deep.equal({ ok: false, error: 'invalid' });
    });
  });

  it('answers nothing without a request id', () => {
    const port = { postMessage: sinon.spy() };
    const actions = createFormActions({ path: 'forms/roast' });
    expect(actions.onMessage({ action: 'setSelection', details: { pointer: '/data' } }, port)).to.equal(true);
    expect(port.postMessage.called).to.equal(false);
  });
});
