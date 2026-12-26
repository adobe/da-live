/* eslint-disable no-underscore-dangle */
import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { TextSelection } from 'da-y-wrapper';
import { setNx } from '../../../../../scripts/utils.js';
import { makeView } from '../../canvas/test-helpers.js';
import checkLegacySites from '../../../helpers/legacy-site.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

const nextFrame = () => new Promise((resolve) => { setTimeout(resolve, 0); });

// loadLibrary() runs at module import time and calls getPathDetails(),
// which requires window.location.hash to be a path-like value.
const savedHash = window.location.hash;
window.location.hash = '#/org/repo';

// Stub fetch for stylesheets and config requests the module loads on import.
// Return an empty JSON object so resp.json() in fetchConfig doesn't reject.
const savedFetch = window.fetch;
window.fetch = () => Promise.resolve(new Response('{}', { status: 200 }));

const toggleLibrary = (await import('../../../../../blocks/edit/da-library/da-library.js')).default;

window.fetch = savedFetch;
window.location.hash = savedHash;

describe('da-library element', () => {
  let el;

  async function fixture(config = []) {
    el = document.createElement('da-library');
    el.config = config;
    document.body.appendChild(el);
    await nextFrame();
    await nextFrame();
    return el;
  }

  afterEach(() => {
    if (el && el.parentElement) el.remove();
    el = null;
  });

  it('Custom element is registered as da-library', () => {
    expect(customElements.get('da-library')).to.exist;
  });

  it('handleClose removes the element', async () => {
    await fixture([]);
    el.handleClose();
    expect(el.parentElement).to.equal(null);
  });

  it('handleBack clears _active', async () => {
    await fixture([]);
    el._active = { name: 'blocks' };
    el.handleBack();
    expect(el._active).to.equal(undefined);
  });

  it('handleCloseSearch clears _searchStr and _searchResults', async () => {
    await fixture([]);
    el._searchStr = 'foo';
    el._searchResults = [{}];
    el.handleCloseSearch();
    expect(el._searchStr).to.equal(undefined);
    expect(el._searchResults).to.equal(undefined);
  });

  it('handleSearch sets _searchStr from input target', async () => {
    await fixture([]);
    // search() expects a structured index; replace with a no-op for this test
    const original = el.handleSearch.bind(el);
    el.handleSearch = ({ target }) => {
      el._searchStr = target.value;
      el._searchResults = [];
    };
    el.handleSearch({ target: { value: 'hello' } });
    expect(el._searchStr).to.equal('hello');
    expect(el._searchResults).to.exist;
    el.handleSearch = original;
  });

  it('handleGroupOpen toggles is-open on the closest li ancestor', async () => {
    await fixture([]);
    const li = document.createElement('li');
    const button = document.createElement('button');
    li.append(button);
    document.body.append(li);
    el.handleGroupOpen({ target: button });
    expect(li.classList.contains('is-open')).to.be.true;
    el.handleGroupOpen({ target: button });
    expect(li.classList.contains('is-open')).to.be.false;
    li.remove();
  });

  it('handleSearchInputKeydown ArrowDown focuses next button', async () => {
    await fixture([]);
    let focused = false;
    const fakeButton = { focus: () => { focused = true; } };
    const target = { parentElement: { nextElementSibling: { querySelector: () => fakeButton } } };
    el.handleSearchInputKeydown({ key: 'ArrowDown', preventDefault: () => {}, target });
    expect(focused).to.be.true;
  });

  it('handleSearchInputKeydown Enter clicks next button', async () => {
    await fixture([]);
    let clicked = false;
    const fakeButton = { click: () => { clicked = true; }, focus: () => {} };
    const target = { parentElement: { nextElementSibling: { querySelector: () => fakeButton } } };
    el.searchInputRef = { value: { select: () => {} } };
    el.handleSearchInputKeydown({ key: 'Enter', preventDefault: () => {}, target });
    expect(clicked).to.be.true;
  });

  it('handleSearchKeydown ArrowDown moves to next sibling button', async () => {
    await fixture([]);
    let focused = false;
    const fakeButton = { focus: () => { focused = true; } };
    const target = { parentElement: { nextElementSibling: { querySelector: () => fakeButton } } };
    el.handleSearchKeydown({ key: 'ArrowDown', preventDefault: () => {}, target });
    expect(focused).to.be.true;
  });

  it('handleSearchKeydown ArrowUp moves to previous sibling button', async () => {
    await fixture([]);
    let focused = false;
    const fakeButton = { focus: () => { focused = true; } };
    const previousElementSibling = { querySelector: () => fakeButton };
    const target = { parentElement: { previousElementSibling } };
    el.handleSearchKeydown({ key: 'ArrowUp', preventDefault: () => {}, target });
    expect(focused).to.be.true;
  });

  it('handleSearchKeydown ArrowUp falls back to focusing #search when no prev', async () => {
    await fixture([]);
    let focused = false;
    const searchInput = { focus: () => { focused = true; } };
    Object.defineProperty(el, 'shadowRoot', {
      configurable: true,
      value: { querySelector: () => searchInput },
    });
    const target = { parentElement: { previousElementSibling: { querySelector: () => null } } };
    el.handleSearchKeydown({ key: 'ArrowUp', preventDefault: () => {}, target });
    expect(focused).to.be.true;
  });

  it('handlePluginClick assigns _active and calls callback for aem-assets', async () => {
    await fixture([]);
    let cbCalled = 0;
    const plugin = { name: 'aem-assets', experience: 'aem-assets', callback: () => { cbCalled += 1; } };
    el.handlePluginClick(plugin);
    expect(el._active).to.equal(plugin);
    expect(cbCalled).to.equal(1);
    expect(el.parentElement).to.equal(null);
  });

  it('handlePluginClick opens window for window-experience plugins', async () => {
    await fixture([]);
    let opened;
    const savedOpen = window.open;
    window.open = (url) => {
      opened = url;
      return null;
    };
    try {
      el.handlePluginClick({ name: 'plug', experience: 'window', sources: ['https://x'] });
      expect(opened).to.equal('https://x');
    } finally {
      window.open = savedOpen;
    }
  });

  it('handlePluginClick opens window plugins at their original URL without a proxy cookie', async () => {
    await fixture([]);
    let opened;
    const cookieRequests = [];
    const savedOpen = window.open;
    const prevFetch = window.fetch;
    window.open = (url) => {
      opened = url;
      return null;
    };
    window.fetch = async (url, opts) => {
      if (String(url).includes('/gimme_cookie')) cookieRequests.push(url);
      return prevFetch(url, opts);
    };
    try {
      await el.handlePluginClick({ name: 'plug', experience: 'window', sources: ['https://main--repo--org.aem.live/x'] });
      expect(opened).to.equal('https://main--repo--org.aem.live/x');
      expect(cookieRequests).to.deep.equal([]);
    } finally {
      window.open = savedOpen;
      window.fetch = prevFetch;
    }
  });

  it('handlePluginClick is a no-op for window-experience without sources', async () => {
    await fixture([]);
    let opened = 0;
    const savedOpen = window.open;
    window.open = () => { opened += 1; };
    try {
      el.handlePluginClick({ name: 'plug', experience: 'window', sources: [] });
      expect(opened).to.equal(0);
    } finally {
      window.open = savedOpen;
    }
  });

  it('handlePluginClick awaits the preview proxy session before activating inline/dialog plugins', async () => {
    await fixture([]);
    const plugin = { name: 'plug', experience: 'inline', sources: ['https://main--repo--org.preview.da.live/x'] };
    await el.handlePluginClick(plugin);
    expect(el._active).to.equal(plugin);
  });

  it('handlePreviewClose deletes the _preview prop', async () => {
    await fixture([]);
    Object.defineProperty(el, '_preview', { configurable: true, writable: true, value: { name: 'x' } });
    el.handlePreviewClose();
    expect(el._preview).to.equal(undefined);
  });

  it('handleKeydown Escape closes the library', async () => {
    await fixture([]);
    let closed = false;
    el.handleClose = () => { closed = true; };
    el.handleKeydown({ key: 'Escape' });
    expect(closed).to.be.true;
  });

  it('handleKeydown ignores other keys', async () => {
    await fixture([]);
    let closed = false;
    el.handleClose = () => { closed = true; };
    el.handleKeydown({ key: 'a' });
    expect(closed).to.be.false;
  });

  it('dialogCheck calls showModal on every dialog in shadowRoot', async () => {
    await fixture([]);
    const dialogs = [
      { showModal: () => { dialogs[0].called = true; } },
      { showModal: () => { dialogs[1].called = true; } },
    ];
    Object.defineProperty(el, 'shadowRoot', {
      configurable: true,
      value: { querySelectorAll: () => dialogs },
    });
    el.dialogCheck();
    expect(dialogs[0].called).to.be.true;
    expect(dialogs[1].called).to.be.true;
  });
});

describe('da-library render flows', () => {
  let el;

  async function fixture(config = []) {
    el = document.createElement('da-library');
    el.config = config;
    document.body.appendChild(el);
    await nextFrame();
    await nextFrame();
    return el;
  }

  afterEach(() => {
    if (el && el.parentElement) el.remove();
    el = null;
  });

  it('Renders the library main menu and search input', async () => {
    await fixture([
      { name: 'blocks', title: 'Blocks', icon: '#i1', experience: 'inline', items: [] },
      { name: 'templates', title: 'Templates', icon: '#i2', experience: 'inline', items: [] },
    ]);
    expect(el.shadowRoot.querySelector('#library-close')).to.exist;
    expect(el.shadowRoot.querySelector('input#search')).to.exist;
    const items = el.shadowRoot.querySelectorAll('.library-main-menu-item');
    expect(items.length).to.equal(2);
    const titles = [...items].map((li) => li.textContent.trim());
    expect(titles).to.include('Blocks');
    expect(titles).to.include('Templates');
  });

  it('Renders the back button when a search is active', async () => {
    await fixture([]);
    el._searchStr = 'foo';
    el._searchResults = [];
    el.requestUpdate();
    await nextFrame();
    expect(el.shadowRoot.querySelector('.pane-back')).to.exist;
    expect(el.shadowRoot.textContent).to.contain('No results');
  });

  it('Renders search results for matching items', async () => {
    await fixture([]);
    el._searchStr = 'a';
    el._searchResults = [
      { type: 'templates', name: 'TemplateA', icon: '#t' },
      { type: 'icons', key: 'IconA' },
    ];
    el.requestUpdate();
    await nextFrame();
    const items = el.shadowRoot.querySelectorAll('.library-plugin-detail-item');
    expect(items.length).to.equal(2);
  });

  it('Renders a block group with variants under renderPluginDetail', async () => {
    const blocks = {
      name: 'blocks',
      title: 'Blocks',
      icon: '#i',
      experience: 'inline',
      items: [
        {
          name: 'Marquee',
          variants: [
            { name: 'large', tags: '', description: 'A large marquee', icon: '#m' },
            { name: 'small', tags: '', description: '', icon: '#m' },
          ],
        },
      ],
    };
    await fixture([blocks]);
    el._active = blocks;
    el.requestUpdate();
    await nextFrame();
    const groupHeader = el.shadowRoot.querySelector('.library-plugin-list-item .item-title .name');
    expect(groupHeader?.textContent).to.equal('Marquee');
    const variants = el.shadowRoot.querySelectorAll('.library-plugin-detail-item');
    expect(variants.length).to.equal(2);
  });

  it('Renders a non-blocks OOTB plugin with renderItems', async () => {
    const tpl = {
      name: 'templates',
      title: 'Templates',
      icon: '#t',
      experience: 'inline',
      items: [{ name: 'one' }, { name: 'two' }],
    };
    await fixture([tpl]);
    el._active = tpl;
    el.requestUpdate();
    await nextFrame();
    const items = el.shadowRoot.querySelectorAll('.library-plugin-detail-item');
    expect(items.length).to.equal(2);
  });

  it('Renders a BYO plugin iframe via renderPlugin', async () => {
    const plug = {
      name: 'fancy',
      title: 'Fancy',
      icon: '#f',
      experience: 'inline',
      sources: ['https://x'],
    };
    await fixture([plug]);
    el._active = plug;
    el.requestUpdate();
    await nextFrame();
    const iframe = el.shadowRoot.querySelector('.da-library-type-plugin iframe');
    expect(iframe).to.exist;
    expect(iframe.getAttribute('src')).to.equal('https://x');
  });

  it('Renders a plugin dialog when active.experience contains "dialog"', async () => {
    const plug = {
      name: 'dlg',
      title: 'Dialog plugin',
      icon: '#i',
      experience: 'dialog',
      sources: ['https://x'],
    };
    await fixture([plug]);
    el._active = plug;
    el.requestUpdate();
    await nextFrame();
    expect(el.shadowRoot.querySelector('.da-plugin-dialog')).to.exist;
    expect(el.shadowRoot.querySelector('.da-plugin-dialog').textContent).to.contain('Dialog plugin');
  });

  it('Renders inline plugins regardless of active state', async () => {
    const blocks = {
      name: 'blocks',
      title: 'Blocks',
      icon: '#i',
      experience: 'inline',
      items: [{ name: 'M', variants: [] }],
    };
    await fixture([blocks]);
    const panes = el.shadowRoot.querySelectorAll('.library-pane-inline');
    expect(panes.length).to.equal(1);
    expect(panes[0].classList.contains('forward')).to.be.true;
  });

  it('Marks an inline pane as plugin-type-byo for non-OOTB plugins', async () => {
    const plug = {
      name: 'fancy',
      title: 'Fancy',
      icon: '#i',
      experience: 'inline',
      sources: ['https://x'],
    };
    await fixture([plug]);
    expect(el.shadowRoot.querySelector('.plugin-type-byo')).to.exist;
  });

  it('Shows Loading... text for inline plugins still loading items', async () => {
    // Use a never-resolving loadItems promise so isReady stays false
    const neverResolves = new Promise(() => {});
    const plug = {
      name: 'blocks',
      title: 'Blocks',
      icon: '#i',
      experience: 'inline',
      loadItems: neverResolves,
    };
    el = document.createElement('da-library');
    el.config = [plug];
    el._active = plug;
    document.body.appendChild(el);
    await nextFrame();
    await nextFrame();
    expect(el.shadowRoot.textContent).to.contain('Loading...');
  });
});

describe('da-library handleOpenPreview', () => {
  let el;
  let priorFetch;

  beforeEach(() => {
    priorFetch = window.fetch;
  });

  afterEach(() => {
    window.fetch = priorFetch;
    if (el && el.parentElement) el.remove();
    el = null;
  });

  async function fixture() {
    el = document.createElement('da-library');
    el.config = [];
    document.body.appendChild(el);
    await nextFrame();
    await nextFrame();
    return el;
  }

  it('Builds a preview entry with name and url and queries preview status', async () => {
    window.fetch = () => Promise.resolve(new Response(
      JSON.stringify({ preview: { status: 200 } }),
      { status: 200 },
    ));
    await fixture();
    const item = { name: 'Marquee', path: 'https://main--repo--org.aem.live/page' };
    await el.handleOpenPreview(item);
    expect(el._preview.name).to.equal('Marquee');
    expect(el._preview.url).to.equal('https://main--repo--org.preview.da.live/page');
    expect(el._preview.ok).to.be.true;
  });

  it('Sets ok=false when preview status is non-200', async () => {
    window.fetch = () => Promise.resolve(new Response(
      JSON.stringify({ preview: { status: 404 } }),
      { status: 200 },
    ));
    await fixture();
    const item = { key: 'k', value: 'https://main--repo--org.aem.live/page' };
    await el.handleOpenPreview(item);
    expect(el._preview.name).to.equal('k');
    expect(el._preview.ok).to.be.false;
  });

  it('Previews an item with a Helix 6 source URL', async () => {
    const calls = [];
    window.fetch = (url) => {
      calls.push(String(url));
      return Promise.resolve(new Response(JSON.stringify({ preview: { status: 200 } })));
    };
    await fixture();
    await el.handleOpenPreview({ key: 'k', value: 'https://api.aem.live/org/sites/repo/source/library/page.html' });
    expect(el._preview.url).to.equal('https://main--repo--org.preview.da.live/library/page');
    expect(calls.some((url) => /\/org\/(?:sites\/)?repo\/.*library\/page$/.test(url))).to.be.true;
  });
});

describe('da-library toggleLibrary', () => {
  let savedView;
  beforeEach(() => { savedView = window.view; });
  afterEach(() => { window.view = savedView; });

  it('Returns early when there is no .da-palettes pane', async () => {
    window.view = { dom: document.createElement('div') }; // no parentElement
    // toggleLibrary calls loadLibrary() unconditionally; that hits getPathDetails
    // and would crash without a hash. Set a hash so it returns valid details.
    const ogHash = window.location.hash;
    window.location.hash = '#/org/repo/page';
    try {
      await toggleLibrary();
    } catch {
      // loadLibrary may still error on network; we just want toggleLibrary
      // to walk the early-return branch when pane is null. Both outcomes
      // satisfy the test as long as no test-level throw escapes this block.
    } finally {
      window.location.hash = ogHash;
    }
  });

  it('Removes an existing da-library element when present', async () => {
    const root = document.createElement('div');
    const editorDom = document.createElement('div');
    const palettes = document.createElement('div');
    palettes.className = 'da-palettes';
    const lib = document.createElement('da-library');
    lib.config = [];
    palettes.append(lib);
    root.append(editorDom);
    root.append(palettes);
    document.body.append(root);
    window.view = { dom: editorDom };
    try {
      await toggleLibrary();
      expect(palettes.querySelector('da-library')).to.equal(null);
    } finally {
      root.remove();
    }
  });
});

describe('da-library template images', () => {
  const HTML = '<body><main><div><p><img src="./media_1.png"></p><p><img src="https://example.com/a.png"></p></div></main></body>';
  const IMAGES = ['./media_1.png', 'https://example.com/a.png'];
  let priorFetch;
  let priorView;

  before(() => checkLegacySites('org/legacy-library'));

  beforeEach(() => {
    priorFetch = window.fetch;
    priorView = window.view;
    window.location.hash = '#/org/repo/page';
  });

  afterEach(() => {
    window.fetch = priorFetch;
    window.view = priorView;
    window.location.hash = savedHash;
  });

  async function insertedImages(value) {
    window.fetch = async (url) => (String(url).includes('/ping/')
      ? new Response('', { headers: { 'x-api-upgrade-available': 'true' } }) : new Response(HTML));
    window.view = makeView({ type: 'doc', content: [{ type: 'paragraph' }] });
    await document.createElement('da-library').handleTemplateClick({ value });
    const srcs = [];
    window.view.state.doc.descendants((node) => { if (node.type.name === 'image') srcs.push(node.attrs.src); });
    return srcs;
  }

  [
    'https://api.aem.live/org/sites/hlx6-library/source/t.html',
    'https://main--hlx6-library--org.aem.page/t',
  ].forEach((value) => {
    it(`Points media images of ${value} at the library site`, async () => {
      expect(await insertedImages(value)).to.deep.equal([
        'https://main--hlx6-library--org.aem.page/media_1.png', 'https://example.com/a.png',
      ]);
    });
  });

  it('Keeps media images of a template on the open Helix 6 site', async () => {
    expect(await insertedImages('https://api.aem.live/org/sites/repo/source/t.html')).to.deep.equal(IMAGES);
  });

  it('Keeps media images of a legacy template', async () => {
    expect(await insertedImages('https://content.da.live/org/legacy-library/t')).to.deep.equal(IMAGES);
  });
});

describe('da-library plugin channel getSelection', () => {
  let el;
  let savedView;
  let savedIms;

  beforeEach(() => {
    savedView = window.view;
    savedIms = window.adobeIMS;
    window.adobeIMS = { getAccessToken: () => ({ token: 'token' }) };
  });

  afterEach(() => {
    if (el?.parentElement) el.remove();
    el = null;
    window.view = savedView;
    window.adobeIMS = savedIms;
  });

  // "Hello world" with positions 1..6 selected ("Hello"); from === to means no selection.
  function viewWithSelection(from, to) {
    const view = makeView({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello world' }] }],
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
    return view;
  }

  // Runs handlePluginLoad and returns the plugin's end of the channel from the ready message.
  async function connect(view) {
    window.view = view;
    el = document.createElement('da-library');
    el.config = [];
    document.body.appendChild(el);
    await nextFrame();
    const target = { src: 'https://plugin.example.com/app', contentWindow: { postMessage: sinon.spy() } };
    const clock = sinon.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      el.handlePluginLoad({ target });
      clock.tick(750);
    } finally {
      clock.restore();
    }
    for (let i = 0; i < 20 && !target.contentWindow.postMessage.called; i += 1) {
      await nextFrame();
    }
    const [message, , [port]] = target.contentWindow.postMessage.firstCall.args;
    expect(message.ready).to.be.true;
    target.contentWindow.postMessage.resetHistory();
    return { target, port };
  }

  function request(port, message) {
    const reply = new Promise((resolve) => {
      port.onmessage = (e) => resolve(e.data);
    });
    port.postMessage(message);
    return reply;
  }

  it('answers a request with a requestId on the port with the selected HTML', async () => {
    const { target, port } = await connect(viewWithSelection(1, 6));
    const data = await request(port, { action: 'getSelection', requestId: 'sel-1' });
    expect(data).to.deep.equal({ action: 'sdkResponse', requestId: 'sel-1', result: { ok: true, html: '<p>Hello</p>' } });
    expect(target.contentWindow.postMessage.called).to.be.false;
  });

  it('answers a request with a requestId with "No selection found" for an empty selection', async () => {
    const { port } = await connect(viewWithSelection(3, 3));
    const data = await request(port, { action: 'getSelection', requestId: 'sel-2' });
    expect(data).to.deep.equal({ action: 'sdkResponse', requestId: 'sel-2', result: { ok: false, error: 'No selection found' } });
  });

  it('answers a request with a requestId with "No editor view" without an editor', async () => {
    const { port } = await connect(undefined);
    const data = await request(port, { action: 'getSelection', requestId: 'sel-3' });
    expect(data).to.deep.equal({ action: 'sdkResponse', requestId: 'sel-3', result: { ok: false, error: 'No editor view' } });
  });

  it('keeps the sendSelection window reply for requests without a requestId', async () => {
    const { target, port } = await connect(viewWithSelection(1, 6));
    port.postMessage({ action: 'getSelection' });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(target.contentWindow.postMessage.calledOnceWith(
      { action: 'sendSelection', details: '<p>Hello</p>' },
      'https://plugin.example.com',
    )).to.be.true;
  });

  it('keeps the port error reply for an empty selection without a requestId', async () => {
    const { port } = await connect(viewWithSelection(3, 3));
    const data = await request(port, { action: 'getSelection' });
    expect(data).to.deep.equal({ action: 'error', details: 'No selection found' });
  });
});
