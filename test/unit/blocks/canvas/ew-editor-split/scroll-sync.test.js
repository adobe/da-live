import { expect } from '@esm-bundle/chai';
import { EditorState, EditorView, columnResizing } from 'da-y-wrapper';
import { getSchema } from 'da-parser';
import { setNx } from '../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });
const { toPoints, mapEdge, createScrollSync } = await import('../../../../../blocks/canvas/ew-editor-split/scroll-sync.js');
const { getInstrumentedHTML } = await import('../../../../../blocks/canvas/editor-utils/editor-utils.js');

const schema = getSchema();
const text = (type, value, attrs) => ({ type, attrs, content: [{ type: 'text', text: value }] });
const tableCell = (value) => ({ type: 'table_cell', content: [text('paragraph', value)] });
const tableRow = (value) => ({ type: 'table_row', content: [tableCell(value)] });

const style = document.createElement('style');
style.textContent = `
  .sync-test { height: 300px; overflow: auto; }
  .sync-test .ProseMirror { padding: 0; }
  .sync-test .ProseMirror > * { margin: 0; height: 200px; overflow: hidden; }
`;
document.head.append(style);

function mountView(content) {
  const scroller = document.createElement('div');
  scroller.className = 'sync-test';
  document.body.append(scroller);
  const doc = schema.nodeFromJSON({ type: 'doc', content });
  const state = EditorState.create({ schema, doc, plugins: [columnResizing()] });
  const view = new EditorView(scroller, { state });
  return { scroller, view };
}

const scrollTo = (el, top) => {
  el.scrollTop = top;
  el.dispatchEvent(new Event('scroll'));
};

const wheel = (el) => el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, composed: true }));

// Messages on one port arrive in order, so a flush arrives after everything posted before it.
const flush = (from, to) => new Promise((resolve) => {
  const onMessage = ({ data }) => {
    if (data !== 'flush') return;
    to.removeEventListener('message', onMessage);
    resolve();
  };
  to.addEventListener('message', onMessage);
  to.start();
  from.postMessage('flush');
});

const scrollRequests = (port) => {
  const messages = [];
  port.addEventListener('message', ({ data }) => {
    if (data?.type === 'scroll-to-pos') messages.push(data.payload);
  });
  port.start();
  return messages;
};

describe('split view scroll sync mapping', () => {
  it('maps a position between two anchor pairs linearly', () => {
    const points = toPoints({ pairs: [[500, 200], [900, 400]], fromEnd: 2000, toEnd: 800 });
    expect(points).to.deep.equal([[0, 0], [500, 200], [900, 400], [2000, 800]]);
    expect(mapEdge({ points, y: 700 })).to.equal(300);
    expect(mapEdge({ points, y: 250 })).to.equal(100);
    expect(mapEdge({ points, y: 1450 })).to.equal(600);
  });

  it('drops pairs that would run backwards in either pane', () => {
    const points = toPoints({
      pairs: [[0, 16], [300, 100], [250, 150], [600, 100], [900, 400]],
      fromEnd: 1000,
      toEnd: 300,
    });
    expect(points).to.deep.equal([[0, 0], [300, 100], [900, 400]]);
  });

  it('clamps positions outside the panes to their ends', () => {
    const points = toPoints({ pairs: [[100, 50]], fromEnd: 200, toEnd: 100 });
    expect(mapEdge({ points, y: -20 })).to.equal(0);
    expect(mapEdge({ points, y: 500 })).to.equal(100);
  });
});

describe('split view scroll sync', () => {
  let scroller;
  let view;
  let channel;
  let sync;
  let anchors;

  const layoutState = (scrollY, inputAt = Date.now()) => ({
    type: 'scroll-change',
    payload: { scrollY, viewportHeight: 600, scrollHeight: 2000, anchors, inputAt },
  });

  beforeEach(() => {
    ({ scroller, view } = mountView([
      text('heading', 'Title', { level: 1 }),
      text('paragraph', 'One'),
      text('paragraph', 'Two'),
      text('paragraph', 'Three'),
    ]));
    const indices = [...view.dom.children].map((el) => view.posAtDOM(el, 0));
    anchors = indices.map((index, i) => [index, 100 + (400 * i)]);
    channel = new MessageChannel();
    const getScroller = () => scroller;
    sync = createScrollSync({ view, port: channel.port2, root: document, getScroller });
    sync.setActive(true);
  });

  afterEach(() => {
    sync.destroy();
    view.destroy();
    scroller.remove();
    channel.port1.close();
    channel.port2.close();
  });

  const fromLayout = async (message) => {
    channel.port1.postMessage(message);
    await flush(channel.port1, channel.port2);
  };

  const scrollDoc = async (top) => {
    scrollTo(scroller, top);
    await flush(channel.port2, channel.port1);
  };

  it('aligns the top of the content pane while the layout pane scrolls down', async () => {
    await fromLayout(layoutState(0));
    await fromLayout(layoutState(700));
    expect(scroller.scrollTop).to.equal(300);
  });

  it('aligns the bottom of the content pane while the layout pane scrolls up', async () => {
    await fromLayout(layoutState(700));
    await fromLayout(layoutState(400));
    expect(scroller.scrollTop).to.equal(150);
  });

  it('ignores layout scrolling the user did not cause', async () => {
    await fromLayout(layoutState(0, 0));
    await fromLayout(layoutState(700, 0));
    expect(scroller.scrollTop).to.equal(0);
  });

  it('asks the layout pane to align its top while the content pane scrolls down', async () => {
    const requests = scrollRequests(channel.port1);
    await fromLayout(layoutState(0, 0));
    wheel(scroller);
    await scrollDoc(250);
    expect(requests).to.deep.equal([{ proseIndex: anchors[1][0], offset: 100, align: 'top' }]);
  });

  it('asks the layout pane to align its bottom while the content pane scrolls up', async () => {
    const requests = scrollRequests(channel.port1);
    await fromLayout(layoutState(0, 0));
    wheel(scroller);
    await scrollDoc(250);
    await scrollDoc(100);
    expect(requests.at(-1)).to.deep.equal({ proseIndex: anchors[2][0], offset: 0, align: 'bottom' });
  });

  it('takes the content pane to its end when the layout pane reaches its end', async () => {
    const atEnd = layoutState(1000);
    atEnd.payload.viewportHeight = 1000;
    await fromLayout(layoutState(0));
    await fromLayout(atEnd);
    expect(scroller.scrollTop).to.equal(500);
  });

  it('takes the layout pane to its top when the content pane reaches its top', async () => {
    const requests = scrollRequests(channel.port1);
    await fromLayout(layoutState(0, 0));
    wheel(scroller);
    await scrollDoc(250);
    await scrollDoc(0);
    expect(requests.at(-1)).to.deep.equal({ proseIndex: anchors[0][0], offset: -100, align: 'top' });
  });

  it('takes the layout pane to its end when the content pane reaches its end', async () => {
    const requests = scrollRequests(channel.port1);
    await fromLayout(layoutState(0, 0));
    wheel(scroller);
    await scrollDoc(500);
    expect(requests.at(-1)).to.deep.equal({ proseIndex: anchors[3][0], offset: 700, align: 'bottom' });
  });

  it('does not echo a scroll it applied back to the layout pane', async () => {
    const requests = scrollRequests(channel.port1);
    await fromLayout(layoutState(0));
    await fromLayout(layoutState(700));
    await scrollDoc(scroller.scrollTop);
    expect(scroller.scrollTop).to.equal(300);
    expect(requests).to.have.length(0);
  });

  const fire = (type, init) => {
    const event = new PointerEvent(type, { bubbles: true, composed: true, ...init });
    scroller.dispatchEvent(event);
  };

  describe('with a pointer pressed in the content pane', () => {
    const { now } = Date;
    const { hasFocus } = document;
    let requests;

    const later = (ms) => { Date.now = () => now() + ms; };
    const requestsAfter = async (top) => {
      const { length } = requests;
      await scrollDoc(top);
      return requests.length - length;
    };

    beforeEach(async () => {
      requests = scrollRequests(channel.port1);
      await fromLayout(layoutState(0, 0));
      fire('pointerdown');
    });

    afterEach(() => {
      Date.now = now;
      document.hasFocus = hasFocus;
    });

    ['pointerup', 'pointercancel'].forEach((type) => {
      it(`stops counting scrolling as input after ${type}`, async () => {
        fire(type);
        later(1500);
        expect(await requestsAfter(250)).to.equal(0);
      });
    });

    it('stops counting scrolling as input when the page loses focus', async () => {
      document.hasFocus = () => false;
      window.dispatchEvent(new Event('blur'));
      later(1500);
      expect(await requestsAfter(250)).to.equal(0);
    });

    it('keeps counting when focus moves to an element or into the layout pane', async () => {
      document.hasFocus = () => true;
      view.dom.dispatchEvent(new FocusEvent('blur'));
      window.dispatchEvent(new Event('blur'));
      later(1500);
      expect(await requestsAfter(250)).to.equal(1);
    });

    it('counts a touch scroll until it ends, also after its pointer is cancelled', async () => {
      fire('pointercancel', { pointerType: 'touch' });
      later(1500);
      expect(await requestsAfter(250)).to.equal(1);
      scroller.dispatchEvent(new Event('scrollend'));
      later(3000);
      expect(await requestsAfter(100)).to.equal(0);
    });

    it('keeps counting a touch scroll when another panel is touched', async () => {
      const touch = { pointerType: 'touch', bubbles: true };
      fire('pointercancel', touch);
      document.body.dispatchEvent(new PointerEvent('pointercancel', touch));
      later(1500);
      expect(await requestsAfter(250)).to.equal(1);
    });

    it('does not count a scroll it applied as input', async () => {
      const inputAt = Date.now() + 1;
      await fromLayout(layoutState(0, inputAt));
      await fromLayout(layoutState(700, inputAt));
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      expect(await requestsAfter(scroller.scrollTop)).to.equal(0);
      await fromLayout(layoutState(900, inputAt));
      expect(scroller.scrollTop).to.equal(400);
    });

    it('counts a drag back to the position it applied', async () => {
      later(1);
      await fromLayout(layoutState(0));
      await fromLayout(layoutState(700));
      later(500);
      expect(await requestsAfter(100)).to.equal(1);
      later(2000);
      expect(await requestsAfter(300)).to.equal(1);
    });

    it('takes the pointer as released when it stopped scrolling and the layout pane leads', async () => {
      later(1500);
      await fromLayout(layoutState(0));
      await fromLayout(layoutState(700));
      later(3000);
      expect(await requestsAfter(100)).to.equal(0);
    });
  });

  it('lets the content pane lead while something is dragged over it', async () => {
    const requests = scrollRequests(channel.port1);
    await fromLayout(layoutState(0, 0));
    scroller.dispatchEvent(new DragEvent('dragover', { bubbles: true, composed: true }));
    await scrollDoc(250);
    expect(requests).to.have.length(1);
  });

  it('removes its listeners', () => {
    const targets = [window, document, channel.port2];
    const active = new Set();
    targets.forEach((target) => {
      target.addEventListener = (type) => active.add(type);
      target.removeEventListener = (type) => active.delete(type);
    });
    try {
      const getScroller = () => scroller;
      const other = createScrollSync({ view, port: channel.port2, root: document, getScroller });
      expect(active.size).to.be.above(0);
      other.destroy();
      expect([...active]).to.deep.equal([]);
    } finally {
      targets.forEach((target) => {
        delete target.addEventListener;
        delete target.removeEventListener;
      });
    }
  });

  it('does nothing outside split view', async () => {
    const requests = scrollRequests(channel.port1);
    sync.setActive(false);
    await fromLayout(layoutState(0));
    await fromLayout(layoutState(700));
    expect(scroller.scrollTop).to.equal(0);
    wheel(scroller);
    await scrollDoc(250);
    expect(requests).to.have.length(0);
  });
});

describe('split view scroll sync with blocks', () => {
  it('finds the block the layout pane reports by its instrumented index', async () => {
    const { scroller, view } = mountView([
      text('paragraph', 'Intro'),
      { type: 'table', content: [tableRow('cards'), tableRow('Card')] },
      text('paragraph', 'Outro'),
    ]);
    const channel = new MessageChannel();
    const getScroller = () => scroller;
    const sync = createScrollSync({ view, port: channel.port2, root: document, getScroller });
    sync.setActive(true);
    try {
      const html = new DOMParser().parseFromString(getInstrumentedHTML(view), 'text/html');
      const block = Number(html.querySelector('[data-block-index]').getAttribute('data-block-index'));
      const outro = Number([...html.querySelectorAll('[data-prose-index]')]
        .find((el) => el.textContent === 'Outro').getAttribute('data-prose-index'));
      const anchors = [[block, 1000], [outro, 1400]];
      const state = (scrollY) => ({
        type: 'scroll-change',
        payload: { scrollY, viewportHeight: 600, scrollHeight: 2000, anchors, inputAt: Date.now() },
      });
      channel.port1.postMessage(state(0));
      channel.port1.postMessage(state(1000));
      await flush(channel.port1, channel.port2);
      expect(scroller.scrollTop).to.equal(200);
    } finally {
      sync.destroy();
      view.destroy();
      scroller.remove();
      channel.port1.close();
      channel.port2.close();
    }
  });
});
