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
    expect(requests[0]).to.not.have.property('focus');
    expect(reply).to.deep.equal({ action: 'sdkResponse', requestId: 'r1', result: { ok: true } });

    send(actions, 'setSelection', { pointer: '/data/title', focus: false });
    expect(requests[1]).to.include({ pointer: '/data/title', focus: false });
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

  it('writes a value, marks the document as the extension\'s own and keeps it out of the reply', () => {
    const document = { data: { title: 'New' } };
    const requests = [];
    unsubscribe = formEvents.valueRequest.subscribe((request) => {
      requests.push(request);
      request.reply({ ok: true, document });
    });
    const onWrite = sinon.spy();
    const actions = createFormActions({ path: 'forms/roast', onWrite });

    const { reply } = send(actions, 'setValue', { pointer: '/data/title', value: 'New' });

    expect(reply.result).to.deep.equal({ ok: true });
    expect(onWrite.calledOnceWithExactly(document)).to.equal(true);
    expect(requests[0]).to.include({ pointer: '/data/title', value: 'New' });
    expect('expected' in requests[0]).to.equal(false);

    send(actions, 'setValue', { pointer: '/data/title', value: 'New', expected: null });
    expect(requests[1]).to.include({ expected: null });
  });

  it('passes a refused write back without marking anything', () => {
    unsubscribe = formEvents.valueRequest.subscribe(({ reply }) => {
      reply({ ok: false, error: 'conflict', value: 'Old' });
    });
    const onWrite = sinon.spy();
    const actions = createFormActions({ path: 'forms/roast', onWrite });

    expect(send(actions, 'setValue', { pointer: '/data/title', value: 'x', expected: 'y' }).reply.result)
      .to.deep.equal({ ok: false, error: 'conflict', value: 'Old' });
    expect(send(actions, 'setValue', { pointer: '/metadata/schemaName', value: 'x' }).reply.result)
      .to.deep.equal({ ok: false, error: 'invalid' });
    expect(onWrite.called).to.equal(false);
  });

  it('applies the pending typing before the shared host navigates', () => {
    const flush = sinon.spy();
    unsubscribe = formEvents.flushRequest.subscribe(flush);
    const actions = createFormActions({ path: 'forms/roast' });
    const port = { postMessage: sinon.spy() };

    expect(actions.onMessage({ action: 'setHash', details: '#/org/site/other' }, port)).to.equal(false);
    expect(actions.onMessage({ action: 'setHref', details: 'https://da.live/' }, port)).to.equal(false);
    expect(flush.calledTwice).to.equal(true);
    expect(port.postMessage.called).to.equal(false);
  });
});
