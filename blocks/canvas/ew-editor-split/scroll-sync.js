import { MESSAGE_TYPES } from '../utils/quick-edit-messages.js';

const INPUT_WINDOW_MS = 1000;
const INPUT_EVENTS = ['wheel', 'touchmove', 'keydown', 'pointerdown', 'dragover'];
const RELEASE_EVENTS = ['pointerup', 'pointercancel'];
const INPUT_OPTIONS = { capture: true, passive: true };

/** `[layout, doc]` pairs, kept only while both run downwards, from both tops to both ends. */
export function toPoints({ pairs, fromEnd, toEnd }) {
  return [...pairs, [fromEnd, toEnd]].reduce((points, [from, to]) => {
    const [lastFrom, lastTo] = points.at(-1);
    return from > lastFrom && to > lastTo ? [...points, [from, to]] : points;
  }, [[0, 0]]);
}

export function mapEdge({ points, y }) {
  const next = points.findIndex(([from]) => from > y);
  if (next === 0) return points[0][1];
  if (next === -1) return points.at(-1)[1];
  const [from0, to0] = points[next - 1];
  const [from1, to1] = points[next];
  return to0 + ((y - from0) / (from1 - from0)) * (to1 - to0);
}

// A pane at its top lines up tops, at its end lines up bottoms; otherwise its direction decides.
const alignTop = ({ top, max, down }) => top <= 0 || (top < max - 1 && down);

function docTop({ view, index, origin }) {
  try {
    const $pos = view.state.doc.resolve(index);
    const dom = view.nodeDOM($pos.depth ? $pos.before(1) : index);
    if (dom?.nodeType !== Node.ELEMENT_NODE) return undefined;
    return dom.getBoundingClientRect().top - origin;
  } catch {
    return undefined;
  }
}

/**
 * Split view: the pane the user scrolls leads. Scrolling down lines up the tops of both
 * panes, scrolling up their bottoms. The layout iframe reports its anchors (SCROLL_CHANGE).
 */
export function createScrollSync({ view, port, root, getScroller }) {
  if (!MESSAGE_TYPES.SCROLL_CHANGE) return { setActive() {}, destroy() {} };

  let active = false;
  let layout;
  let layoutDown = true;
  let docDown = true;
  let docSeenTop = 0;
  let docInputAt = 0;
  let otherInputAt = 0;
  let docPointerDown = false;
  let docTouchScroll = false;
  let docOwnTop;

  const driver = () => {
    const layoutInputAt = layout?.inputAt ?? 0;
    const latest = Math.max(docInputAt, layoutInputAt, otherInputAt);
    if (Date.now() - latest > INPUT_WINDOW_MS) return undefined;
    if (latest === docInputAt) return 'doc';
    return latest === layoutInputAt ? 'layout' : undefined;
  };

  const layoutToDoc = (scroller) => {
    const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
    const pairs = layout.anchors
      .map(([index, top]) => [top, docTop({ view, index, origin })])
      .filter(([, top]) => top !== undefined);
    return toPoints({ pairs, fromEnd: layout.scrollHeight, toEnd: scroller.scrollHeight });
  };

  const followLayout = (scroller) => {
    const { scrollY, viewportHeight, scrollHeight } = layout;
    const top = alignTop({ top: scrollY, max: scrollHeight - viewportHeight, down: layoutDown });
    const y = mapEdge({
      points: layoutToDoc(scroller),
      y: top ? scrollY : scrollY + viewportHeight,
    });
    scroller.scrollTop = Math.round(top ? y : y - scroller.clientHeight);
    // This scroll is no user input, even while a pointer is held. A release over the iframe
    // can go unseen, so a pointer that stopped scrolling counts as released.
    docOwnTop = scroller.scrollTop;
    if (Date.now() - docInputAt > INPUT_WINDOW_MS) docPointerDown = false;
  };

  const followDoc = (scroller) => {
    const anchors = [...layout.anchors].sort((a, b) => a[1] - b[1]);
    if (!anchors.length) return;
    const { scrollTop, clientHeight, scrollHeight } = scroller;
    const top = alignTop({ top: scrollTop, max: scrollHeight - clientHeight, down: docDown });
    const y = mapEdge({
      points: layoutToDoc(scroller).map(([from, to]) => [to, from]),
      y: top ? scrollTop : scrollTop + clientHeight,
    });
    const [proseIndex, anchorTop] = anchors.findLast(([, at]) => at <= y) ?? anchors[0];
    port.postMessage({
      type: MESSAGE_TYPES.SCROLL_TO_POS,
      payload: { proseIndex, offset: Math.round(y - anchorTop), align: top ? 'top' : 'bottom' },
    });
  };

  const isInDoc = (e) => {
    const scroller = getScroller();
    return Boolean(scroller) && e.composedPath().includes(scroller);
  };

  const onInput = (e) => {
    if (!isInDoc(e)) {
      otherInputAt = Date.now();
      return;
    }
    docInputAt = Date.now();
    if (e.type === 'pointerdown') docPointerDown = true;
  };

  const onRelease = (e) => {
    // Focus moving into the layout iframe also blurs the window, but is no release.
    if (e.type === 'blur' && document.hasFocus()) return;
    // The browser cancels a touch once it scrolls; the scroll goes on until scrollend.
    if (e.type === 'pointercancel' && e.pointerType === 'touch') {
      if (isInDoc(e)) {
        docTouchScroll = true;
        docPointerDown = true;
      }
      return;
    }
    docTouchScroll = false;
    docPointerDown = false;
  };

  const onScrollEnd = ({ target }) => {
    if (!docTouchScroll || target !== getScroller()) return;
    docTouchScroll = false;
    docPointerDown = false;
  };

  const onScroll = ({ target }) => {
    const scroller = getScroller();
    if (!scroller || target !== scroller) return;
    if (scroller.scrollTop !== docSeenTop) docDown = scroller.scrollTop > docSeenTop;
    docSeenTop = scroller.scrollTop;
    if (scroller.scrollTop !== docOwnTop) {
      docOwnTop = undefined;
      if (docPointerDown) docInputAt = Date.now();
    }
    if (active && layout && driver() === 'doc') followDoc(scroller);
  };

  const onMessage = ({ data }) => {
    if (data?.type !== MESSAGE_TYPES.SCROLL_CHANGE || !data.payload) return;
    const { scrollY } = data.payload;
    if (layout && scrollY !== layout.scrollY) layoutDown = scrollY > layout.scrollY;
    layout = data.payload;
    const scroller = getScroller();
    if (active && scroller && driver() === 'layout') followLayout(scroller);
  };

  INPUT_EVENTS.forEach((type) => document.addEventListener(type, onInput, INPUT_OPTIONS));
  RELEASE_EVENTS.forEach((type) => window.addEventListener(type, onRelease, true));
  // Not capturing: an element losing focus is no release.
  window.addEventListener('blur', onRelease);
  root.addEventListener('scroll', onScroll, INPUT_OPTIONS);
  root.addEventListener('scrollend', onScrollEnd, INPUT_OPTIONS);
  port.addEventListener('message', onMessage);
  port.start();

  return {
    setActive(value) { active = value; },
    destroy() {
      INPUT_EVENTS.forEach((type) => document.removeEventListener(type, onInput, INPUT_OPTIONS));
      RELEASE_EVENTS.forEach((type) => window.removeEventListener(type, onRelease, true));
      window.removeEventListener('blur', onRelease);
      root.removeEventListener('scroll', onScroll, INPUT_OPTIONS);
      root.removeEventListener('scrollend', onScrollEnd, INPUT_OPTIONS);
      port.removeEventListener('message', onMessage);
    },
  };
}
