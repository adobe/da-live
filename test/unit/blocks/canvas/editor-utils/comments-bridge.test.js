import { expect } from '@esm-bundle/chai';
import { setNx } from '../../../../../scripts/utils.js';
import { canvasBus } from '../../../../../blocks/canvas/utils/canvas-bus.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

let getCommentsBridge;
let setCommentsController;
let formatCommentsViewLabel;
let toggleComments;
let getCommentsVisible;
let subscribeCommentCounts;
let commentsDisabled;
let openCommentsPanel;
let composeComment;

before(async () => {
  ({
    getCommentsBridge,
    setCommentsController,
    formatCommentsViewLabel,
    toggleComments,
    getCommentsVisible,
    subscribeCommentCounts,
    commentsDisabled,
    openCommentsPanel,
    composeComment,
  } = await import('../../../../../blocks/canvas/editor-utils/comments-bridge.js'));
});

function countPanelOpens() {
  const opens = [];
  const onOpen = (e) => opens.push(e.detail);
  document.addEventListener('nx-panel-open', onOpen);
  return { opens, stop: () => document.removeEventListener('nx-panel-open', onOpen) };
}

function stubController(initial = {}) {
  const state = { panelOpen: false, ...initial };
  return {
    closedCount: 0,
    get panelOpen() { return state.panelOpen; },
    closePanel() { state.panelOpen = false; this.closedCount += 1; },
  };
}

describe('comments-bridge', () => {
  afterEach(() => setCommentsController(null));

  it('stores the controller on the singleton', () => {
    const controller = { id: 'c1' };
    setCommentsController(controller);
    expect(getCommentsBridge().controller).to.equal(controller);
  });

  it('getCommentsVisible is true when the panel is open', () => {
    setCommentsController(stubController());
    expect(getCommentsVisible()).to.be.false;

    const withPanel = stubController({ panelOpen: true });
    setCommentsController(withPanel);
    expect(getCommentsVisible()).to.be.true;
  });

  it('toggleComments opens the comments panel when nothing is visible', async () => {
    const controller = stubController();
    setCommentsController(controller);

    // PANEL_EVENT.OPEN on document → nx panel.js opens the tools/comments view.
    const opened = await new Promise((resolve) => {
      document.addEventListener('nx-panel-open', (e) => resolve(e.detail), { once: true });
      toggleComments();
    });

    expect(opened).to.deep.equal({ section: 'tools', id: 'comments' });
    expect(controller.closedCount).to.equal(0);
  });

  it('toggleComments closes the panel when it is open', () => {
    const controller = stubController({ panelOpen: true });
    setCommentsController(controller);
    toggleComments();
    expect(controller.panelOpen).to.be.false;
    expect(controller.closedCount).to.equal(1);
  });

  it('toggleComments closes the host rail (nx-panel-close) when the panel is open', async () => {
    const aside = document.createElement('aside');
    aside.className = 'panel';
    aside.dataset.position = 'after';
    document.body.appendChild(aside);

    const controller = stubController({ panelOpen: true });
    setCommentsController(controller);

    await new Promise((resolve) => {
      aside.addEventListener('nx-panel-close', resolve, { once: true });
      toggleComments();
    });

    aside.remove();
  });

  it('toggleComments is a no-op without a controller', () => {
    setCommentsController(null);
    expect(() => toggleComments()).to.not.throw();
    expect(getCommentsVisible()).to.be.false;
  });

  it('openCommentsPanel does nothing when comments are disabled', async () => {
    setCommentsController({ available: false });
    const { opens, stop } = countPanelOpens();
    await openCommentsPanel();
    stop();
    expect(opens.length).to.equal(0);
  });

  it('composeComment starts a comment and opens the comments panel', async () => {
    let composed = 0;
    setCommentsController({ available: true, requestCompose() { composed += 1; } });
    const { opens, stop } = countPanelOpens();
    await composeComment();
    stop();
    expect(composed).to.equal(1);
    expect(opens).to.deep.equal([{ section: 'tools', id: 'comments' }]);
  });

  it('opens the panel and starts a comment as before while no controller is set', async () => {
    setCommentsController(null);
    const { opens, stop } = countPanelOpens();
    await openCommentsPanel();
    await composeComment();
    stop();
    expect(opens.length).to.equal(2);
  });

  it('composeComment does nothing when comments are disabled', async () => {
    let composed = 0;
    setCommentsController({ available: false, requestCompose() { composed += 1; } });
    const { opens, stop } = countPanelOpens();
    await composeComment();
    stop();
    expect(composed).to.equal(0);
    expect(opens.length).to.equal(0);
  });

  it('emits the controller on canvasBus.commentsControllerState', async () => {
    const controller = { id: 'c2' };
    const received = await new Promise((resolve) => {
      const off = canvasBus.commentsControllerState.subscribe((c) => {
        off();
        resolve(c);
      });
      setCommentsController(controller);
    });
    expect(received).to.equal(controller);
  });
});

describe('commentsDisabled', () => {
  afterEach(() => setCommentsController(null));

  it('is false while no controller is set', () => {
    setCommentsController(null);
    expect(commentsDisabled()).to.equal(false);
  });

  it('is false when the controller can store comments', () => {
    setCommentsController({ available: true });
    expect(commentsDisabled()).to.equal(false);
  });

  it('is true when the controller cannot store comments', () => {
    setCommentsController({ available: false });
    expect(commentsDisabled()).to.equal(true);
  });
});

describe('formatCommentsViewLabel', () => {
  it('includes the count when active threads exist', () => {
    expect(formatCommentsViewLabel(20)).to.equal('Comments (20)');
  });

  it('returns plain Comments when the count is zero', () => {
    expect(formatCommentsViewLabel(0)).to.equal('Comments');
    expect(formatCommentsViewLabel()).to.equal('Comments');
  });
});

describe('subscribeCommentCounts', () => {
  let changes;
  let unsubscribe;

  function fakeController() {
    const listeners = new Set();
    return {
      listeners,
      emit: (reason) => listeners.forEach((listener) => listener({ reason })),
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  }

  beforeEach(() => {
    changes = 0;
  });

  afterEach(() => {
    unsubscribe?.();
    unsubscribe = undefined;
    setCommentsController(null);
  });

  const subscribe = () => {
    unsubscribe = subscribeCommentCounts(() => { changes += 1; });
  };

  it('notifies when the counts change, not for other updates', () => {
    const controller = fakeController();
    setCommentsController(controller);
    subscribe();

    controller.emit('counts');
    controller.emit('init');
    controller.emit('threads');

    expect(changes).to.equal(2);
  });

  it('notifies when the controller changes and follows the new one', () => {
    const first = fakeController();
    const second = fakeController();
    setCommentsController(first);
    subscribe();

    setCommentsController(second);
    expect(changes).to.equal(1);

    second.emit('counts');

    expect(changes).to.equal(2);
    expect(first.listeners.size).to.equal(0);
  });

  it('stops notifying once unsubscribed', () => {
    const controller = fakeController();
    setCommentsController(controller);
    subscribe();

    unsubscribe();
    controller.emit('counts');

    expect(changes).to.equal(0);
    expect(controller.listeners.size).to.equal(0);
  });
});
