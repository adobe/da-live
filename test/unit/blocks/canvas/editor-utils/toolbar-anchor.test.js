import { expect } from '@esm-bundle/chai';
import { trackToolbarAnchor } from '../../../../../blocks/canvas/editor-utils/toolbar-anchor.js';

// Real ResizeObserver callbacks wait for a rendered frame, which a background test page
// may never get, so the tests fire the callback themselves.
class FakeResizeObserver {
  static live = new Set();

  constructor(callback) {
    this.callback = callback;
  }

  observe(target) {
    this.target = target;
    FakeResizeObserver.live.add(this);
  }

  disconnect() {
    FakeResizeObserver.live.delete(this);
  }

  static resize(target) {
    FakeResizeObserver.live.forEach((o) => { if (o.target === target) o.callback(); });
  }
}

describe('trackToolbarAnchor', () => {
  let main;
  let host;
  let stop;
  let RealResizeObserver;

  beforeEach(() => {
    RealResizeObserver = window.ResizeObserver;
    window.ResizeObserver = FakeResizeObserver;
    main = document.createElement('main');
    main.style.cssText = 'position: fixed; left: 100px; top: 0; width: 400px; height: 50px;';
    host = document.createElement('div');
    document.body.append(main, host);
  });

  afterEach(() => {
    stop?.();
    stop = null;
    main.remove();
    host.remove();
    window.ResizeObserver = RealResizeObserver;
    FakeResizeObserver.live.clear();
  });

  const anchor = () => host.style.getPropertyValue('--toolbar-anchor-x');

  it('centres the toolbar under main right away', () => {
    stop = trackToolbarAnchor(host);
    expect(anchor()).to.equal('300px');
  });

  it('re-centres when main changes size, as on a window resize or a panel toggle', () => {
    stop = trackToolbarAnchor(host);
    main.style.width = '800px';
    FakeResizeObserver.resize(main);
    expect(anchor()).to.equal('500px');
  });

  it('re-centres on a window resize event', () => {
    stop = trackToolbarAnchor(host);
    main.style.left = '0px';
    window.dispatchEvent(new Event('resize'));
    expect(anchor()).to.equal('200px');
  });

  it('stops following main once stopped', () => {
    stop = trackToolbarAnchor(host);
    stop();
    main.style.width = '800px';
    FakeResizeObserver.resize(main);
    window.dispatchEvent(new Event('resize'));
    expect(anchor()).to.equal('300px');
  });

  it('does nothing when there is no main element', () => {
    main.remove();
    stop = trackToolbarAnchor(host);
    expect(anchor()).to.equal('');
  });
});
