import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { setNx, getNx, getNxEWFlags } from '../../../../../scripts/utils.js';
import { canvasBus } from '../../../../../blocks/canvas/utils/canvas-bus.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });
const { setChatAvailability } = await getNxEWFlags();
const { hashChange } = await import(`${getNx()}/utils/utils.js`);
const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });

await import('../../../../../blocks/canvas/ew-canvas-header/ew-canvas-header.js');
await import(`${getNx()}/blocks/shared/popover/popover.js`);
await import(`${getNx()}/blocks/shared/segmented-btn/segmented.js`);

function segmentByLabel(header, label) {
  return [...header.shadowRoot.querySelectorAll('.segment')]
    .find((b) => b.textContent.trim().startsWith(label)) ?? null;
}

describe('ew-canvas-header segments', () => {
  let header;

  beforeEach(async () => {
    canvasBus.viewportState.emit({ viewport: 'desktop' });
    setChatAvailability(async () => false);
    hashChange._set({});
    header = document.createElement('ew-canvas-header');
    document.body.append(header);
    await header.updateComplete;
  });

  afterEach(() => {
    header.remove();
    sinon.restore();
    canvasBus.viewportState.emit({ viewport: 'desktop' });
    setChatAvailability(async () => false);
    hashChange._set({});
  });

  it('renders the Layout, Content and Split segments', async () => {
    header.editorView = 'layout';
    await header.updateComplete;
    expect(header.shadowRoot.querySelectorAll('.segment').length).to.equal(3);
    expect(segmentByLabel(header, 'Layout')).to.exist;
    expect(segmentByLabel(header, 'Content')).to.exist;
  });

  it('never renders a block segment (block editing is a modal now)', async () => {
    for (const view of ['layout', 'content', 'split']) {
      header.editorView = view;
      // eslint-disable-next-line no-await-in-loop
      await header.updateComplete;
      expect(header.shadowRoot.querySelector('.segment-block')).to.be.null;
    }
  });

  it('emits an editor-view request and updates editorView when a segment is clicked', async () => {
    header.editorView = 'layout';
    await header.updateComplete;
    let requestedView;
    const unsub = canvasBus.editorViewRequest.subscribe(({ view }) => { requestedView = view; });

    segmentByLabel(header, 'Content').click();
    unsub?.();

    expect(requestedView).to.equal('content');
    expect(header.editorView).to.equal('content');
  });

  it('places shared viewport controls before Comments, only in Layout', async () => {
    const trigger = header.shadowRoot.querySelector('[data-action="viewport"]');
    const comments = header.shadowRoot.querySelector('.comments-toggle');
    const controls = [...trigger.parentElement.children];
    expect(controls.indexOf(trigger)).to.be.lessThan(controls.indexOf(comments));
    expect(header.shadowRoot.querySelector('nx-segmented-btn').value).to.equal('desktop');

    header.editorView = 'content';
    await header.updateComplete;
    expect(header.shadowRoot.querySelector('[data-action="viewport"]')).to.be.null;
    header.editorView = 'split';
    await header.updateComplete;
    expect(header.shadowRoot.querySelector('[data-action="viewport"]')).to.be.null;
  });

  it('opens the popup at the selected option and returns focus on Escape', async () => {
    sinon.stub(window, 'requestAnimationFrame').callsFake((callback) => callback());
    const trigger = header.shadowRoot.querySelector('[data-action="viewport"]');
    const popover = header.shadowRoot.querySelector('nx-popover');
    const control = popover.querySelector('nx-segmented-btn');
    control.attachShadow({ mode: 'open' }).innerHTML = '<button aria-pressed="true">Desktop</button>';
    const selected = control.shadowRoot.querySelector('button');
    const close = popover.close.bind(popover);
    popover.close = () => {
      close();
      popover.dispatchEvent(new CustomEvent('close'));
    };

    trigger.click();
    await flush();
    expect(popover.open).to.be.true;
    expect(control.shadowRoot.activeElement).to.equal(selected);
    expect(trigger.getAttribute('aria-expanded')).to.equal('true');

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true });
    selected.dispatchEvent(escape);
    await header.updateComplete;
    expect(popover.open).to.be.false;
    expect(header.shadowRoot.activeElement).to.equal(trigger);
    expect(trigger.getAttribute('aria-expanded')).to.equal('false');
  });

  it('publishes viewport selection and reflects it in the toolbar', async () => {
    let selected;
    const unsubscribe = canvasBus.viewportState.subscribe(({ viewport }) => {
      selected = viewport;
    });
    const change = new CustomEvent('change', { detail: { value: 'tablet' } });
    header.shadowRoot.querySelector('nx-segmented-btn').dispatchEvent(change);
    unsubscribe();
    await header.updateComplete;
    expect(selected).to.equal('tablet');
    expect(header.shadowRoot.querySelector('nx-segmented-btn').value).to.equal('tablet');
    expect(header.shadowRoot.querySelector('[data-action="viewport"]').getAttribute('aria-label'))
      .to.equal('Viewport: Tablet');
  });

  it('cancels pending opening when toggled again or when leaving Layout', async () => {
    const trigger = header.shadowRoot.querySelector('[data-action="viewport"]');
    const popover = header.shadowRoot.querySelector('nx-popover');
    trigger.click();
    trigger.click();
    await flush();
    expect(popover.open).to.not.equal(true);
    expect(trigger.getAttribute('aria-expanded')).to.equal('false');

    trigger.click();
    header.editorView = 'content';
    await flush();
    expect(header.shadowRoot.querySelector('nx-popover')).to.be.null;
    header.editorView = 'layout';
    await header.updateComplete;
    expect(header.shadowRoot.querySelector('[data-action="viewport"]').getAttribute('aria-expanded'))
      .to.equal('false');
  });

  it('uses shared chat availability at org level and site level', async () => {
    const contexts = [];
    setChatAvailability(async (context) => {
      contexts.push(context);
      return context.org === 'allowed' && context.site !== 'disabled';
    });
    hashChange._set({ org: 'allowed' });
    await flush();
    await header.updateComplete;
    expect(header.shadowRoot.querySelector('[data-action="open-panel-before"]')).to.exist;
    const requestCount = contexts.length;
    hashChange._set({ org: 'allowed', path: '/folder' });
    expect(header._chatDisabled).to.be.false;
    await flush();
    expect(contexts).to.have.length(requestCount);
    hashChange._set({ org: 'allowed', site: 'disabled' });
    await flush();
    await header.updateComplete;
    expect(header.shadowRoot.querySelector('[data-action="open-panel-before"]')).to.be.null;
    expect(contexts).to.deep.include.members([
      { org: 'allowed', site: undefined },
      { org: 'allowed', site: 'disabled' },
    ]);
  });

  it('hides chat while checking availability and ignores stale enabled results', async () => {
    let release;
    const delayed = new Promise((resolve) => { release = resolve; });
    setChatAvailability(({ site }) => (site === 'slow' ? delayed : false));
    hashChange._set({ org: 'org', site: 'slow' });
    await header.updateComplete;
    expect(header.shadowRoot.querySelector('[data-action="open-panel-before"]')).to.be.null;
    hashChange._set({ org: 'org', site: 'disabled' });
    await flush();
    release(true);
    await flush();
    await header.updateComplete;
    expect(header.shadowRoot.querySelector('[data-action="open-panel-before"]')).to.be.null;
  });
});

describe('ew-canvas-header authorization', () => {
  let header;

  beforeEach(async () => {
    setChatAvailability(async () => false);
    hashChange._set({});
    header = document.createElement('ew-canvas-header');
    document.body.append(header);
    await header.updateComplete;
  });

  afterEach(() => {
    header.remove();
    hashChange._set({});
  });

  it('does not render the action bar when not authorized', async () => {
    header.authorized = false;
    await header.updateComplete;
    expect(header.shadowRoot.querySelectorAll('.bar').length).to.equal(0);

    header.authorized = true;
    await header.updateComplete;
    expect(header.shadowRoot.querySelectorAll('.bar').length).to.equal(1);
  });
});
