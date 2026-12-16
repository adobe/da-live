import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import '../../../setup-nx.js';
import '../../../../../blocks/form/preview/live-preview.js';
import { draftMessage, isPreviewMessage, readyProtocol } from '../../../../../blocks/form/preview/messages.js';

const context = { org: 'org', site: 'site', path: '/records/one' };
const channels = [
  { schema: 'demo', label: 'Website', url: 'https://example.com{path}', device: 'desktop' },
  { schema: '', label: 'App', url: 'https://app.example.com{path}', device: 'phone' },
];
let element;
let clock;
let post;

async function mount() {
  clock = sinon.useFakeTimers();
  element = document.createElement('ew-form-live-preview');
  element.context = context;
  element.channels = channels;
  element.data = { title: 'Initial' };
  document.body.append(element);
  await element.updateComplete;
  // Keep the frame local; only the configured destination is trusted by the receiver.
  element.shadowRoot.querySelector('iframe').src = 'about:blank';
  post = sinon.stub(element.shadowRoot.querySelector('iframe').contentWindow, 'postMessage');
  return element;
}

function ready(type = 'sc:ready', extra = {}) {
  const event = {
    source: element.shadowRoot.querySelector('iframe').contentWindow,
    origin: 'https://example.com',
    data: { type, v: 1 },
    ...extra,
  };
  element._receive(event);
  if (type === 'sc:ready' && !extra.data) {
    element._receive({
      ...event,
      data: { v: 1, type: 'sc:connected', ...element.context },
    });
  }
}

afterEach(() => {
  element?.remove();
  sinon.restore();
});

describe('preview messages', () => {
  it('pins the exact frame and origin, rejects opaque and spoofed origins', () => {
    const source = {};
    const frame = { contentWindow: source };
    const event = { source, origin: 'https://example.com' };
    expect(isPreviewMessage(event, frame, 'https://example.com:443/path')).to.equal(true);
    for (const origin of ['null', 'https://example.com.evil.test', 'http://example.com', 'https://example.com:444', 'invalid']) {
      expect(isPreviewMessage({ ...event, origin }, frame, 'https://example.com')).to.equal(false);
    }
    expect(isPreviewMessage({ ...event, source: {} }, frame, 'https://example.com')).to.equal(false);
  });

  it('requires the supported version and sends only the record data', () => {
    expect(readyProtocol({ type: 'sc:ready', v: 2 })).to.equal(null);
    const data = { nested: { title: 'Draft' } };
    expect(draftMessage('legacy', context, data)).to.deep.equal({ type: 'structured-content', ...context, data });
  });
});

describe('ew-form-live-preview', () => {
  it('uses the form picker and named actions to switch, reload and open channels', async () => {
    await mount();
    element.style.width = '600px';
    const picker = element.shadowRoot.querySelector('ew-form-picker');
    await picker.updateComplete;
    await clock.tickAsync(0);
    const select = picker.shadowRoot.querySelector('select');
    expect(picker.label).to.equal('Preview channel');
    expect(select.labels[0].textContent).to.equal('Preview channel');
    expect(select.labels[0].getBoundingClientRect().width).to.equal(1);
    expect(picker.getBoundingClientRect().width).to.be.closeTo(280, 0.5);
    expect(select.getBoundingClientRect().width).to.be.at.most(280);
    expect(select.options.length).to.equal(2);
    select.value = '1';
    select.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    await element.updateComplete;
    expect(element._url).to.equal('https://app.example.com/records/one');
    const before = element.shadowRoot.querySelector('iframe');
    element.shadowRoot.querySelector('button[aria-label="Reload preview"]').click();
    await element.updateComplete;
    expect(element.shadowRoot.querySelector('iframe')).to.not.equal(before);
    const link = element.shadowRoot.querySelector('a');
    expect(link.href).to.equal(element._url);
    expect(link.target).to.equal('_blank');
    expect(link.rel).to.include('noopener');
    expect(link.getAttribute('aria-label')).to.equal('Open preview in a new tab');
  });

  it('fits a full-size device viewport inside its rounded frame without reloading on resize', async () => {
    await mount();
    element.channels = [{ ...channels[0], device: 'kiosk' }];
    element.style.width = '600px';
    element.style.height = '800px';
    await element.updateComplete;
    const iframe = element.shadowRoot.querySelector('iframe');
    iframe.src = 'about:blank';
    const frame = element.shadowRoot.querySelector('.device-frame');
    const viewport = element.shadowRoot.querySelector('.viewport');
    const fit = () => {
      element._fitDevice();
      const screen = iframe.getBoundingClientRect();
      const bezel = frame.getBoundingClientRect();
      const available = viewport.getBoundingClientRect();
      expect(iframe.clientWidth).to.equal(1080);
      expect(iframe.clientHeight).to.equal(1920);
      expect(screen.width / screen.height).to.be.closeTo(1080 / 1920, 0.001);
      expect(bezel.left).to.be.at.least(available.left + 15);
      expect(bezel.right).to.be.at.most(available.right - 15);
      expect(bezel.top).to.be.at.least(available.top + 15);
      expect(bezel.bottom).to.be.at.most(available.bottom - 15);
      expect(parseFloat(getComputedStyle(frame).borderRadius)).to.be.greaterThan(0);
      expect(element.shadowRoot.querySelector('iframe')).to.equal(iframe);
      return screen.width;
    };
    const wide = fit();
    element.style.width = '300px';
    element.style.height = '480px';
    expect(fit()).to.be.lessThan(wide);
    const disconnect = sinon.spy(element._resizeObserver, 'disconnect');
    element.remove();
    expect(disconnect.calledOnce).to.equal(true);
  });

  it('waits for readiness and debounces the latest complete unsaved snapshot without reloading', async () => {
    await mount();
    const frame = element.shadowRoot.querySelector('iframe');
    await clock.tickAsync(300);
    expect(post.callCount).to.equal(0);
    ready();
    expect(post.firstCall.args).to.deep.equal([
      { v: 1, type: 'sc:connect', edit: false, accepts: false }, 'https://example.com',
    ]);
    element.data = { title: 'First' };
    await element.updateComplete;
    await clock.tickAsync(150);
    const latest = { title: 'Newest', body: '<p>Rich draft</p>', image: { src: '/draft.png' }, items: [{ name: 'Nested' }] };
    element.data = latest;
    await element.updateComplete;
    await clock.tickAsync(249);
    expect(post.callCount).to.equal(1);
    await clock.tickAsync(1);
    expect(post.lastCall.args).to.deep.equal([
      { v: 1, type: 'sc:draft', ...context, data: latest }, 'https://example.com',
    ]);
    expect(element.shadowRoot.querySelector('iframe')).to.equal(frame);
  });

  it('supports legacy readiness without duplicate v1 delivery', async () => {
    await mount();
    ready('structured-content-ready');
    ready();
    await clock.tickAsync(250);
    expect(post.callCount).to.equal(1);
    expect(post.firstCall.args[0].type).to.equal('structured-content');
    expect(post.firstCall.args[0].data).to.deep.equal({ title: 'Initial' });
  });

  it('ignores untrusted readiness and shows an explicit unavailable status', async () => {
    await mount();
    ready('sc:ready', { origin: 'https://evil.example' });
    expect(element._protocol).to.equal(null);
    await clock.tickAsync(12000);
    await element.updateComplete;
    expect(element.shadowRoot.textContent).to.include('Live updates unavailable');
    expect(post.called).to.equal(false);
  });

  it('does not send drafts or claim a connection when a v1 bridge does not accept da.live', async () => {
    await mount();
    ready('sc:ready', { data: { type: 'sc:ready', v: 1 } });
    expect(element._protocol).to.equal(null);
    await clock.tickAsync(12000);
    await element.updateComplete;
    expect(post.callCount).to.equal(1);
    expect(element.shadowRoot.textContent).to.include('Live updates unavailable');
  });

  it('accepts the existing v1 bridge page acknowledgement for the matching site only', async () => {
    await mount();
    ready('sc:ready', { data: { type: 'sc:ready', v: 1 } });
    ready('sc:page', { data: { type: 'sc:page', v: 1, site: 'other/site' } });
    expect(element._protocol).to.equal(null);
    ready('sc:page', { data: { type: 'sc:page', v: 1, site: 'org/site' } });
    await clock.tickAsync(250);
    expect(post.lastCall.args[0].type).to.equal('sc:draft');
  });

  it('replaces the frame and cancels queued data on channel or document navigation', async () => {
    await mount();
    ready();
    const oldFrame = element.shadowRoot.querySelector('iframe');
    element.context = { ...context, path: '/records/two' };
    await element.updateComplete;
    const newFrame = element.shadowRoot.querySelector('iframe');
    expect(newFrame).to.not.equal(oldFrame);
    expect(element._protocol).to.equal(null);
    await clock.tickAsync(300);
    expect(post.callCount).to.equal(1);
    element._select({ target: { value: '1' } });
    await element.updateComplete;
    expect(element._url).to.equal('https://app.example.com/records/two');
    ready();
    expect(element._protocol).to.equal(null);
  });

  it('suspends draft sends while hidden, resends latest on activation and cleans up on detach', async () => {
    await mount();
    ready();
    element.active = false;
    element.data = { title: 'Hidden edit' };
    await element.updateComplete;
    await clock.tickAsync(300);
    expect(post.callCount).to.equal(1);
    element.active = true;
    await element.updateComplete;
    await clock.tickAsync(250);
    expect(post.lastCall.args[0].data.title).to.equal('Hidden edit');
    element.data = { title: 'Never sent' };
    await element.updateComplete;
    element.remove();
    await clock.tickAsync(500);
    expect(post.callCount).to.equal(2);
  });

  it('makes missing channels and load failures explicit', async () => {
    await mount();
    element.channels = [];
    await element.updateComplete;
    expect(element.shadowRoot.querySelector('iframe')).to.equal(null);
    expect(element.shadowRoot.textContent).to.include('No preview channel');
    element.error = 'Unable to load site configuration';
    await element.updateComplete;
    expect(element.shadowRoot.querySelector('[role="alert"]').textContent).to.include('Unable to load');
  });
});
