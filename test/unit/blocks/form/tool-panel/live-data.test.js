import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { formEvents } from '../../../../../blocks/form/events.js';
import { createLiveData } from '../../../../../blocks/form/tool-panel/live-data.js';

const state = (data) => ({ document: { metadata: { schemaName: 'roast' }, data } });

describe('form live data', () => {
  let clock;
  let port;
  let liveData;

  beforeEach(() => {
    clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    port = { postMessage: sinon.spy() };
    formEvents.formState.emit(state({ name: 'Kona' }));
    formEvents.selectionState.emit({ pointer: '/data/name', origin: null, seq: 0 });
    liveData = createLiveData({ path: 'forms/roast' });
  });

  afterEach(() => {
    liveData.destroy();
    formEvents.formState.emit(null);
    formEvents.selectionState.emit(null);
    clock.restore();
  });

  const subscribe = () => liveData.onMessage({ action: 'subscribeLiveData' }, port);
  const sent = () => port.postMessage.getCalls().map((call) => call.args[0]);

  it('sends the current data when the extension subscribes', () => {
    expect(subscribe()).to.equal(true);

    expect(sent()).to.deep.equal([{
      action: 'liveData',
      path: '/forms/roast',
      json: { metadata: { schemaName: 'roast' }, data: { name: 'Kona' } },
      selection: { pointer: '/data/name' },
    }]);
  });

  it('sends only the latest data after rapid edits', () => {
    subscribe();
    formEvents.formState.emit(state({ name: 'Kon' }));
    clock.tick(100);
    formEvents.formState.emit(state({ name: 'Konaa' }));
    clock.tick(149);
    expect(sent()).to.have.lengthOf(1);

    clock.tick(1);
    expect(sent().map((message) => message.json?.data ?? null)).to.deep.equal([{ name: 'Kona' }, { name: 'Konaa' }]);
  });

  it('does not resend an unchanged document and sends null without one', () => {
    subscribe();
    const current = state({ name: 'Kona' });
    formEvents.formState.emit(current);
    clock.tick(150);
    formEvents.formState.emit(current);
    clock.tick(150);
    formEvents.formState.emit(null);
    clock.tick(150);

    expect(sent().map((message) => message.json?.data ?? null)).to.deep.equal([{ name: 'Kona' }, { name: 'Kona' }, null]);
  });

  it('stops on unsubscribe and on destroy', () => {
    subscribe();
    expect(liveData.onMessage({ action: 'unsubscribeLiveData' }, port)).to.equal(true);
    formEvents.formState.emit(state({ name: 'Arabica' }));
    clock.tick(150);
    expect(sent()).to.have.lengthOf(1);

    subscribe();
    formEvents.formState.emit(state({ name: 'Robusta' }));
    liveData.destroy();
    clock.tick(150);
    expect(sent().map((message) => message.json?.data ?? null)).to.deep.equal([{ name: 'Kona' }, { name: 'Arabica' }]);
    expect(formEvents.formState.subscriberCount).to.equal(0);
    expect(formEvents.selectionState.subscriberCount).to.equal(0);
  });

  it('sends a change of selection alone, and no selection without a document', () => {
    subscribe();
    formEvents.selectionState.emit({ pointer: '/data/tags/0', origin: 'outline', seq: 1 });
    clock.tick(150);
    formEvents.selectionState.emit({ pointer: '/data/tags/0', origin: null, seq: 2 });
    clock.tick(150);
    formEvents.formState.emit(null);
    clock.tick(150);

    expect(sent().map((message) => message.selection)).to.deep.equal([
      { pointer: '/data/name' }, { pointer: '/data/tags/0' }, null,
    ]);
    expect(sent()[1].json).to.equal(sent()[0].json);
  });

  it('marks the document of its own write with source self', () => {
    subscribe();
    const own = state({ name: 'Kona Extra' });
    liveData.markOwn(own.document);
    formEvents.formState.emit(own);
    clock.tick(150);
    formEvents.formState.emit(state({ name: 'Kona Extra!' }));
    clock.tick(150);

    expect(sent().map((message) => message.source)).to.deep.equal([undefined, 'self', undefined]);
  });

  it('leaves other actions to the shared channel', () => {
    expect(liveData.onMessage({ action: 'setHash', details: '#/x' }, port)).to.equal(false);
  });
});
