import { expect } from '@esm-bundle/chai';

describe('app-side preview receiver', () => {
  let frame;
  afterEach(() => frame?.remove());

  it('requires a non-editing connection from da.live and the exact record, then disposes', async () => {
    frame = document.createElement('iframe');
    frame.srcdoc = `<script type="module">
      import { connectPreview } from '${location.origin}/blocks/form/preview/receiver.js';
      window.drafts = [];
      window.stopPreview = connectPreview({
        org: 'org', site: 'site', path: '/record',
        onDraft: (data) => window.drafts.push(data),
      });
    </script>`;
    document.body.append(frame);
    await new Promise((resolve) => { frame.addEventListener('load', resolve, { once: true }); });
    const app = frame.contentWindow;
    const send = (data, origin = 'https://da.live', source = window) => {
      app.dispatchEvent(new app.MessageEvent('message', { source, origin, data }));
    };
    const connect = { v: 1, type: 'sc:connect', edit: false, accepts: false };
    const draft = {
      v: 1, type: 'sc:draft', org: 'org', site: 'site', path: '/record', data: { title: 'Unsaved' },
    };
    send(draft);
    send(connect, 'https://da.live.evil.test');
    send(draft);
    send(connect, 'https://da.live', app);
    send(draft);
    expect(app.drafts.length).to.equal(0);
    send(connect);
    send({ ...draft, path: '/other-record' });
    send({ ...draft, site: 'other-site' });
    send({ ...draft, v: 2 });
    expect(app.drafts.length).to.equal(0);
    send(draft);
    expect(app.drafts.length).to.equal(1);
    expect(app.drafts[0].title).to.equal('Unsaved');
    app.stopPreview();
    send(draft);
    expect(app.drafts.length).to.equal(1);
  });
});
