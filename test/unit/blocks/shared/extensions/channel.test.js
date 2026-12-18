import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import '../../../setup-nx.js';
import { createExtensionChannel } from '../../../../../blocks/shared/extensions/channel.js';

describe('extension channel handshake', () => {
  let clock;
  let destroy;

  beforeEach(() => {
    clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    destroy?.();
    clock.restore();
  });

  async function ready(opts = {}) {
    const postMessage = sinon.spy();
    const iframe = { src: 'https://app.example.com/', contentWindow: { postMessage } };
    const hashState = { org: 'adobe', site: 'demo', path: 'page' };
    ({ destroy } = await createExtensionChannel({ iframe, hashState, ...opts }));
    clock.tick(750);
    return postMessage.firstCall.args[0];
  }

  it('sends no editor by default, as canvas does', async () => {
    const message = await ready({ capabilities: { liveDocument: 1 } });
    expect(message).to.not.have.property('editor');
    expect(Object.keys(message)).to.deep.equal(['ready', 'project', 'context', 'token', 'capabilities']);
    expect(message.capabilities).to.deep.equal({ liveDocument: 1, chatTurnCompleted: 1 });
  });

  it('names the editor when the host passes one', async () => {
    const message = await ready({ capabilities: { liveData: 1 }, editor: 'structured-content' });
    expect(message.editor).to.equal('structured-content');
    expect(message.capabilities).to.deep.equal({ liveData: 1, chatTurnCompleted: 1 });
  });
});
