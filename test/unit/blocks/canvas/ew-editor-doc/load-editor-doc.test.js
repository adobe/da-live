import { expect } from '@esm-bundle/chai';
import { setNx } from '../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

// Minimal module stubs are applied via import maps in web-test-runner config;
// here we assert the docId is read off the response headers.
describe('resolveEditorDocSession docId', () => {
  it('returns docId from the x-da-id header on success', async () => {
    const resp = new Response('<html></html>', {
      status: 200,
      headers: { 'x-da-id': 'abc-123' },
    });
    resp.permissions = ['read', 'write'];
    // sessionFromResponse is the pure extraction helper under test.
    const { sessionFromResponse } = await import('../../../../../blocks/canvas/ew-editor-doc/utils/load-editor-doc.js');
    const session = sessionFromResponse(resp, 'token-xyz');
    expect(session).to.deep.equal({
      ok: true,
      token: 'token-xyz',
      permissions: ['read', 'write'],
      docId: 'abc-123',
    });
  });

  it('returns docId null when header is absent', async () => {
    const resp = new Response('<html></html>', { status: 200 });
    const { sessionFromResponse } = await import('../../../../../blocks/canvas/ew-editor-doc/utils/load-editor-doc.js');
    const session = sessionFromResponse(resp, 't');
    expect(session.docId).to.equal(null);
    expect(session.permissions).to.deep.equal(['read']);
  });

  it('returns docId from the Helix 6 x-doc-id header in lowercase', async () => {
    const resp = new Response('<html></html>', { status: 200, headers: { 'x-doc-id': '01KJDB' } });
    const { sessionFromResponse } = await import('../../../../../blocks/canvas/ew-editor-doc/utils/load-editor-doc.js');
    expect(sessionFromResponse(resp, 't').docId).to.equal('01kjdb');
  });

  it('prefers x-da-id when both headers are there', async () => {
    const resp = new Response('<html></html>', {
      status: 200,
      headers: { 'x-da-id': 'abc-123', 'x-doc-id': '01KJDB' },
    });
    const { sessionFromResponse } = await import('../../../../../blocks/canvas/ew-editor-doc/utils/load-editor-doc.js');
    expect(sessionFromResponse(resp, 't').docId).to.equal('abc-123');
  });
});

describe('createdDocId', () => {
  const sourceUrl = 'https://api.aem.live/o/sites/s/source/new-doc.html';
  let originalFetch;
  let calls;

  beforeEach(() => {
    calls = [];
    originalFetch = window.fetch;
  });
  afterEach(() => { window.fetch = originalFetch; });

  it('takes the ID from the create response without another request', async () => {
    window.fetch = (url, opts) => {
      calls.push(`${opts?.method} ${url}`);
      return Promise.resolve(new Response(null, { status: 200 }));
    };
    const { createdDocId } = await import('../../../../../blocks/canvas/ew-editor-doc/utils/load-editor-doc.js');
    const createResp = new Response(null, { status: 201, headers: { 'x-da-id': 'abc-123' } });
    expect(await createdDocId(sourceUrl, createResp)).to.equal('abc-123');
    expect(calls).to.deep.equal([]);
  });

  it('reads the ID with a HEAD when the create response has none', async () => {
    window.fetch = (url, opts) => {
      calls.push(`${opts?.method} ${url}`);
      return Promise.resolve(new Response(null, { status: 200, headers: { 'x-doc-id': '01KJDB' } }));
    };
    const { createdDocId } = await import('../../../../../blocks/canvas/ew-editor-doc/utils/load-editor-doc.js');
    expect(await createdDocId(sourceUrl, new Response(null, { status: 201 }))).to.equal('01kjdb');
    expect(calls).to.deep.equal([`HEAD ${sourceUrl}`]);
  });

  it('returns null when the HEAD fails', async () => {
    window.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    const { createdDocId } = await import('../../../../../blocks/canvas/ew-editor-doc/utils/load-editor-doc.js');
    expect(await createdDocId(sourceUrl, new Response(null, { status: 201 }))).to.equal(null);
  });
});
