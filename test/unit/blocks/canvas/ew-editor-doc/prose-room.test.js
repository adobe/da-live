import { expect } from '@esm-bundle/chai';
import { stub } from 'sinon';
import { setNx } from '../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

let initProse;
let refreshes = 0;

// Signed in from the start: a sign-in that appears later makes the auth monitor reload the page as
// soon as another test page touches localStorage.
const savedIMS = window.adobeIMS;

before(async () => {
  window.adobeIMS = {
    getAccessToken: () => ({ token: `T-${refreshes}` }),
    refreshToken: async () => { refreshes += 1; },
  };
  ({ default: initProse } = await import('../../../../../blocks/canvas/ew-editor-doc/prose.js'));
});

after(() => {
  if (savedIMS === undefined) delete window.adobeIMS; else window.adobeIMS = savedIMS;
});

async function connect(sourceUrl) {
  const result = await initProse({
    path: sourceUrl,
    permissions: ['read', 'write'],
    setEditable: () => {},
    getToken: () => 'test-token',
  });
  return result;
}

function teardown({ wsProvider, ydoc, view }) {
  wsProvider.disconnect({ data: 'Client navigation' });
  wsProvider.destroy?.();
  view?.destroy?.();
  ydoc.destroy();
}

describe('canvas collab room', () => {
  it('keeps a legacy document in its da-admin room', async () => {
    const result = await connect('https://admin.da.live/source/roomorg/roomsite/page.html');
    try {
      expect(result.wsProvider.roomname).to.equal('https://admin.da.live/source/roomorg/roomsite/page.html');
    } finally {
      teardown(result);
    }
  });

  it('puts a source-bus document in its api.aem.live room', async () => {
    // da-collab reads the store off the room name, so the room must name the document's real store
    const result = await connect('https://api.aem.live/roomorg/sites/roomsite/source/page.html');
    try {
      expect(result.wsProvider.roomname).to.equal('https://api.aem.live/roomorg/sites/roomsite/source/page.html');
    } finally {
      teardown(result);
    }
  });
});

describe('canvas collab auth', () => {
  it('stops after one retry when the server refuses every new token', async () => {
    // localStorage is shared with the test pages that run in parallel, so it is not written
    const getItem = stub(Storage.prototype, 'getItem').callThrough();
    getItem.withArgs('nx-ims').returns('true');
    const result = await connect('https://admin.da.live/source/roomorg/roomsite/page.html');
    const { wsProvider } = result;
    const refuse = async () => {
      wsProvider.emit('connection-close', [{ code: 4401, reason: 'auth' }, wsProvider]);
      await new Promise((r) => { setTimeout(r, 80); });
    };
    try {
      wsProvider.disconnect();
      await refuse();
      expect(wsProvider.protocols).to.deep.equal(['yjs', 'T-1']);
      expect(wsProvider.shouldConnect).to.equal(true);

      await refuse();
      expect(refreshes).to.equal(1);
      expect(wsProvider.shouldConnect).to.equal(false);
      expect(document.querySelector('da-dialog.da-auth-banner')).to.exist;
    } finally {
      document.querySelector('da-dialog.da-auth-banner')?.remove();
      teardown(result);
      getItem.restore();
    }
  });
});
