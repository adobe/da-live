import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import '../../../setup-nx.js';
import { setDaConfigs } from '../../../../fixtures/nx/utils/daConfig.js';
import { formEvents } from '../../../../../blocks/form/events.js';
import { toolPanelHost } from '../../../../../blocks/form/tool-panel/host.js';
import { connectFormExtension } from '../../../../../blocks/form/tool-panel/extensions.js';

describe('toolPanelHost', () => {
  afterEach(() => setDaConfigs([]));

  it('offers the form outline', async () => {
    const [outline] = await toolPanelHost.getViews({ org: 'org', site: 'site' });

    expect(outline.id).to.equal('outline');
    expect((await outline.load()).localName).to.equal('ew-form-outline');
  });

  it('adds the panel extensions of the structured content extensions sheet', async () => {
    setDaConfigs([{
      library: { data: [{ title: 'Commerce', path: 'https://commerce.example.com/' }] },
      'structured-content-extensions': {
        data: [
          { name: 'Validator', url: 'https://validator.example.com/app' },
          { name: 'Kiosk preview', url: 'https://kiosk.example.com/', experience: 'view' },
        ],
      },
    }]);

    const views = await toolPanelHost.getViews({ org: 'org', site: 'site' });

    expect(views.map((view) => view.id)).to.deep.equal(['outline', 'validator']);
    expect(views[1]).to.include({ label: 'Validator', section: 'Extensions', experience: 'inline' });
    expect((await views[1].load()).localName).to.equal('ew-panel-extension');
  });

  it('shows a schema-limited panel only for its schemas', async () => {
    setDaConfigs([{
      ':sheetname': 'structured-content-extensions',
      data: [{ name: 'Roast check', url: 'https://check.example.com/', schemas: 'roast, menu' }],
    }]);
    const [, view] = await toolPanelHost.getViews({ org: 'org', site: 'site' });
    const gate = await view.load();
    document.body.append(gate);

    formEvents.formState.emit({ document: { metadata: { schemaName: 'menu' } } });
    expect(gate.firstElementChild.localName).to.equal('ew-panel-extension');
    formEvents.formState.emit({ document: { metadata: { schemaName: 'article' } } });
    expect(gate.textContent).to.equal('Roast check is not set up for the article schema.');
    formEvents.formState.emit(null);
    expect(gate.textContent).to.equal('Open a document to use Roast check.');
    gate.remove();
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
    const capabilities = { liveData: 1, setSelection: 1, setValue: 1, chatTurnCompleted: 1 };
    expect(message.capabilities).to.deep.equal(capabilities);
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
