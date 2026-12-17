import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import '../../../setup-nx.js';
import { setDaConfigs } from '../../../../fixtures/nx/utils/daConfig.js';
import { toolPanelHost } from '../../../../../blocks/form/tool-panel/host.js';
import { connectFormExtension, getPreviewExtensions } from '../../../../../blocks/form/tool-panel/extensions.js';

const library = (rows) => [{ library: { data: rows } }];

describe('toolPanelHost', () => {
  afterEach(() => setDaConfigs([]));

  it('offers the form outline', async () => {
    const [outline] = await toolPanelHost.getViews({ org: 'org', site: 'site' });

    expect(outline.id).to.equal('outline');
    expect((await outline.load()).localName).to.equal('ew-form-outline');
  });

  it('adds the extensions for the form, but not the document library', async () => {
    setDaConfigs(library([
      { title: 'Blocks', path: '/docs/library/blocks.json', surface: 'all' },
      { title: 'Templates', path: '/docs/library/templates.json' },
      { title: 'Live preview', path: 'https://preview.example.com/app', experience: 'inline', surface: 'form' },
      { title: 'Report', path: 'https://report.example.com/', experience: 'fullsize-dialog', surface: 'Canvas, Form' },
      { title: 'Tagger', path: 'https://tagger.example.com/', surface: 'all' },
      { title: 'Commerce', path: 'https://commerce.example.com/' },
      { title: 'Variations', path: 'https://variations.example.com/', surface: 'canvas' },
    ]));

    const views = await toolPanelHost.getViews({ org: 'org', site: 'site' });

    expect(views.map((view) => view.id)).to.deep.equal(['outline', 'live-preview', 'report', 'tagger']);
    const [, preview, report] = views;
    expect(preview).to.include({ label: 'Live preview', section: 'Extensions', experience: 'inline' });
    expect((await preview.load()).localName).to.equal('ew-panel-extension');
    expect(report.loadModal).to.be.a('function');
  });

  it('leaves preview extensions to the form views', async () => {
    setDaConfigs(library([
      { title: 'Report', path: 'https://report.example.com/', surface: 'form' },
      { title: 'Kiosk preview', path: 'https://kiosk.example.com/', experience: 'preview', surface: 'form' },
      { title: 'Other preview', path: 'https://other.example.com/', experience: 'preview' },
    ]));

    const views = await toolPanelHost.getViews({ org: 'org', site: 'site' });
    const previews = await getPreviewExtensions({ org: 'org', site: 'site' });

    expect(views.map((view) => view.id)).to.deep.equal(['outline', 'report']);
    expect(previews.map((ext) => ext.title)).to.deep.equal(['Kiosk preview']);
    expect(previews[0].sources).to.deep.equal(['https://kiosk.example.com/']);
  });

  it('keeps the outline when there is no site or the config cannot be read', async () => {
    expect((await toolPanelHost.getViews({})).map((view) => view.id)).to.deep.equal(['outline']);

    setDaConfigs([Promise.reject(new Error('offline'))]);
    const views = await toolPanelHost.getViews({ org: 'org', site: 'site' });
    expect(views.map((view) => view.id)).to.deep.equal(['outline']);
  });
});

describe('connectFormExtension', () => {
  afterEach(() => sinon.restore());

  it('sends the ready handshake with the form context', async () => {
    const clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const iframe = { src: 'https://preview.example.com/app', contentWindow: { postMessage: sinon.spy() } };

    const destroy = await connectFormExtension({
      iframe,
      hashState: { org: 'org', site: 'site', path: 'forms/roast' },
      onClose() {},
    });
    clock.tick(750);

    const [message, origin, [port]] = iframe.contentWindow.postMessage.firstCall.args;
    expect(origin).to.equal('https://preview.example.com');
    expect(port).to.be.instanceOf(MessagePort);
    expect(message.ready).to.equal(true);
    expect(message.context).to.include({ org: 'org', site: 'site', path: '/forms/roast', branch: 'main' });
    expect(message.capabilities).to.deep.equal({ liveData: 1, chatTurnCompleted: 1 });
    destroy();
  });

  it('does nothing without a document context', async () => {
    const iframe = { src: 'https://preview.example.com/app', contentWindow: { postMessage: sinon.spy() } };
    const destroy = await connectFormExtension({ iframe, hashState: {}, onClose() {} });

    expect(destroy).to.be.a('function');
    destroy();
    expect(iframe.contentWindow.postMessage.called).to.equal(false);
  });
});
