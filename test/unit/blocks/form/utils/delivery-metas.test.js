import { expect } from '@esm-bundle/chai';
import { applyOpenUrls, syncDeliveryUrlMetas } from '../../../../../blocks/form/utils/delivery-metas.js';

const DEFAULT = 'https://da-sc.example/live/${aemPath}'; // eslint-disable-line no-template-curly-in-string
const metaOf = (name) => document.head.querySelector(`meta[name="${name}"]`);

describe('applyOpenUrls', () => {
  let live;

  beforeEach(() => {
    live = document.createElement('meta');
    live.name = 'live-url';
    live.content = DEFAULT;
    document.head.append(live);
  });

  afterEach(() => {
    syncDeliveryUrlMetas(false);
    document.head.querySelectorAll('meta[name$="-url"]').forEach((meta) => meta.remove());
  });

  it('points an existing tag at the page, and leaves tags without a URL alone', () => {
    applyOpenUrls({ 'live-url': 'https://app.example/paris' });
    expect(live.content).to.equal('https://app.example/paris');
    expect(metaOf('preview-url')).to.equal(null);
  });

  it('adds a missing tag, e.g. on a Helix 6 site, and removes it again on the next document', () => {
    applyOpenUrls({ 'preview-url': 'https://app.example/paris?preview=true' });
    expect(metaOf('preview-url').content).to.equal('https://app.example/paris?preview=true');
    syncDeliveryUrlMetas(false);
    expect(metaOf('preview-url')).to.equal(null);
  });

  it('restores the default page when the next document loads or the form leaves', () => {
    applyOpenUrls({ 'live-url': 'https://app.example/paris' });
    syncDeliveryUrlMetas(false);
    expect(live.content).to.equal(DEFAULT);
  });

  it('replaces the previous document\'s page', () => {
    applyOpenUrls({ 'live-url': 'https://app.example/paris' });
    applyOpenUrls({ 'live-url': 'https://app.example/rome' });
    expect(live.content).to.equal('https://app.example/rome');
    applyOpenUrls({});
    expect(live.content).to.equal(DEFAULT);
  });

  it('keeps the default for a Helix 6 document restored after a page was set', () => {
    applyOpenUrls({ 'live-url': 'https://app.example/paris' });
    syncDeliveryUrlMetas(true);
    expect(live.isConnected).to.equal(false);
    syncDeliveryUrlMetas(false);
    expect([live.isConnected, live.content]).to.deep.equal([true, DEFAULT]);
  });
});
