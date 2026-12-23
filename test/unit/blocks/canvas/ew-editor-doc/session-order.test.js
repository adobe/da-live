import { expect } from '@esm-bundle/chai';
import { getNx, setNx } from '../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

let resolveEditorDocSession;

before(async () => {
  ({ resolveEditorDocSession } = await import('../../../../../blocks/canvas/ew-editor-doc/utils/load-editor-doc.js'));
});

function stubFetch(respond) {
  const saved = window.fetch;
  const calls = [];
  window.fetch = async (url, opts) => {
    const href = typeof url === 'string' ? url : url.url;
    calls.push({ url: href, opts });
    return respond(href, opts);
  };
  return { calls, restore: () => { window.fetch = saved; } };
}

const ok = () => new Response('', { status: 200 });

afterEach(() => {
  window.localStorage.removeItem('hlx6-upgrade');
  window.localStorage.removeItem('nx-ims');
  delete window.adobeIMS;
});

describe('resolveEditorDocSession', () => {
  // the nx fixture's loadIms answers nothing, so every session in this file is anonymous
  it('refuses an anonymous session before it looks the store up', async () => {
    const { calls, restore } = stubFetch(ok);
    try {
      const session = await resolveEditorDocSession({ org: 'anonorg', repo: 'anonsite', path: '/anonorg/anonsite/page' });

      expect(session).to.deep.equal({ ok: false, error: 'Sign in required' });
      expect(calls, 'the store was asked before the sign-in check').to.have.length(0);
    } finally {
      restore();
    }
  });

  it('opens a Helix 6 document with the permissions of its status', async () => {
    const { setImsResult } = await import(`${getNx()}/utils/ims.js`);
    setImsResult({ accessToken: { token: 'test-token' } });
    window.localStorage.setItem('nx-ims', 'true');
    const { calls, restore } = stubFetch((href) => {
      if (href.includes('/ping/')) return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
      if (href.includes('/status/')) return Response.json({ preview: { permissions: ['list', 'read'] } });
      return new Response('', { headers: { 'x-doc-id': '01KJDB' } });
    });
    try {
      const session = await resolveEditorDocSession({ org: 'viewerorg', repo: 'viewersite', path: '/viewerorg/viewersite/docs/page' });

      expect(session.ok).to.equal(true);
      expect(session.permissions).to.deep.equal(['list', 'read']);
      expect(session.docId).to.equal('01kjdb');
      expect(calls.map(({ url }) => url)).to.include('https://api.aem.live/viewerorg/sites/viewersite/status/docs/page');
    } finally {
      restore();
      setImsResult(undefined);
    }
  });

  it('answers the same for a ctx it cannot use', async () => {
    const { calls, restore } = stubFetch(ok);
    try {
      const session = await resolveEditorDocSession({ org: 'anonorg', repo: 'anonsite', path: '' });

      expect(session.ok).to.equal(false);
      expect(calls).to.have.length(0);
    } finally {
      restore();
    }
  });
});
