import { expect } from '@esm-bundle/chai';

const { setNx } = await import('../../../../scripts/utils.js');
const nx = setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { loadStyle } = await import(`${nx}/utils/utils.js`);
const sheet = new CSSStyleSheet();
sheet.replaceSync(await (await fetch('/blocks/start/start.css')).text());
loadStyle._set(new URL('../../../../blocks/start/start.js', import.meta.url).href, sheet);

const { default: init } = await import('../../../../blocks/start/start.js');

describe('authored Start page', () => {
  let originalSheets;
  let originalTitle;
  let container;
  let surface;
  let entry;

  beforeEach(() => {
    originalSheets = [...document.adoptedStyleSheets];
    originalTitle = document.title;
    container = document.createElement('div');
    container.innerHTML = `<div class="block-content">
      <div class="start"><div><div></div></div></div>
      <da-greeting class="greeting">Welcome</da-greeting>
      <div class="add-site">Add a site</div>
      <div class="content">Additional authored content</div>
      <div class="nx-cards bordered">
        <div>One</div><div>Two</div><div>Three</div><div>Four</div>
      </div>
    </div>`;
    document.body.append(container);
    surface = container.firstElementChild;
    entry = surface.querySelector('div.start');
  });

  afterEach(() => {
    container.remove();
    document.adoptedStyleSheets = originalSheets;
    document.title = originalTitle;
  });

  it('initializes the page surface without replacing its authored blocks', () => {
    const blocks = [...surface.children];
    init(entry);

    expect(surface.classList.contains('start-page')).to.be.true;
    expect(entry.hidden).to.be.true;
    expect(surface.querySelector('da-start')).to.be.null;
    expect([...document.adoptedStyleSheets]).to.include(sheet);
    expect(surface.children.length).to.equal(blocks.length);
    blocks.forEach((block, index) => {
      expect(surface.children[index]).to.equal(block);
    });
  });

  it('initializes independently of the child blocks', () => {
    surface.replaceChildren(entry);
    init(entry);

    expect(surface.classList.contains('start-page')).to.be.true;
    expect(entry.hidden).to.be.true;
  });

  it('supports section-level content without a block-content wrapper', () => {
    surface.className = 'section';
    init(entry);

    expect(surface.classList.contains('start-page')).to.be.true;
  });

  it('preserves the content-authored page title', () => {
    document.title = 'Content-authored start title';
    init(entry);

    expect(document.title).to.equal('Content-authored start title');
  });

  it('keeps authored content hidden until the section finishes loading', () => {
    const meta = document.createElement('meta');
    meta.content = 'edge-delivery';
    const shared = new CSSStyleSheet();
    shared.replaceSync(`html:has(meta[content="edge-delivery"]) {
      main > div, div[data-status] { display: none; }
      .section { display: block; }
    }`);
    document.adoptedStyleSheets.push(shared);
    container.className = 'app-frame';
    surface.className = 'section';
    surface.dataset.status = 'decorated';
    surface.querySelector('da-greeting').replaceWith(Object.assign(document.createElement('div'), {
      className: 'greeting',
      textContent: 'user Welcome, [firstname]',
    }));
    document.head.append(meta);

    try {
      init(entry);
      expect(getComputedStyle(surface).display).to.equal('none');
      expect(surface.querySelector('.greeting').getBoundingClientRect().height).to.equal(0);
      expect(surface.querySelector('.nx-cards').getBoundingClientRect().height).to.equal(0);

      delete surface.dataset.status;
      expect(getComputedStyle(surface).display).to.equal('flex');
      expect(surface.querySelector('.nx-cards').getBoundingClientRect().height).to.be.greaterThan(0);
    } finally {
      meta.remove();
    }
  });

  it('centers content despite the shared section rule and keeps overflowing content accessible', () => {
    const meta = document.createElement('meta');
    meta.content = 'edge-delivery';
    const shared = new CSSStyleSheet();
    shared.replaceSync('html:has(meta[content="edge-delivery"]) { .section { display: block; } }');
    document.adoptedStyleSheets.push(shared);
    container.className = 'app-frame';
    container.style.cssText = 'height: 600px; --s2-spacing-400: 24px';
    surface.className = 'section';
    const content = document.createElement('div');
    content.style.height = '80px';
    surface.replaceChildren(entry, content);
    document.head.append(meta);

    try {
      init(entry);
      expect(getComputedStyle(surface).display).to.equal('flex');
      const surfaceRect = surface.getBoundingClientRect();
      const contentRect = content.getBoundingClientRect();
      expect(surfaceRect.height).to.equal(600);
      expect(contentRect.top - surfaceRect.top)
        .to.be.closeTo(surfaceRect.bottom - contentRect.bottom, 1);

      container.style.height = '60px';
      expect(content.getBoundingClientRect().top - surface.getBoundingClientRect().top)
        .to.equal(24);
    } finally {
      meta.remove();
    }
  });

  it('inherits the application theme without changing unrelated pages', () => {
    container.style.cssText = `
      --s2-red-100: pink;
      --s2-pink-200: pink;
      --s2-blue-200: blue;
      --s2-gray-25: light-dark(white, black);
      --s2-gray-1000: light-dark(black, white);
      color: var(--s2-gray-1000);
    `;
    container.innerHTML = `<main><div class="section"><div class="block-content">
      <div class="start"></div>
    </div></div></main><main>Unrelated page</main>`;
    const [main, unrelated] = container.children;
    init(main.querySelector('.start'));

    ['light', 'dark'].forEach((scheme) => {
      container.style.colorScheme = scheme;
      const style = getComputedStyle(main);
      expect(style.colorScheme).to.equal(scheme);
      expect(style.backgroundImage).to.contain('radial-gradient');
      expect(style.backgroundColor).to.equal(scheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)');
      expect(style.color).to.equal(scheme === 'light' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)');
      expect(getComputedStyle(unrelated).colorScheme).to.equal(scheme);
      expect(getComputedStyle(unrelated).backgroundImage).to.equal('none');
    });
  });

  it('scopes the layout to the section when authored blocks have separate wrappers', () => {
    surface.className = 'section';
    surface.innerHTML = `<div class="block-content">
      <div class="start"><div><div></div></div></div>
      <da-greeting class="greeting">Welcome</da-greeting>
      <div class="add-site">Add a site</div>
    </div>
    <div class="default-content"><h4>Need to create a site?</h4></div>
    <div class="block-content"><div class="nx-cards bordered">Cards</div></div>`;
    entry = surface.querySelector('div.start');
    const intro = surface.querySelector('.default-content');
    const cards = surface.querySelector('.nx-cards');
    init(entry);

    expect(surface.classList.contains('start-page')).to.be.true;
    expect(entry.parentElement.classList.contains('start-page')).to.be.false;
    expect(entry.hidden).to.be.true;
    const panel = surface.querySelector('.start-cards-panel');
    expect([...panel.children]).to.deep.equal([intro, cards]);
    init(entry);
    expect(surface.querySelectorAll('.start-cards-panel').length).to.equal(1);
  });

  it('keeps cards alone when no introduction is authored', () => {
    surface.className = 'section';
    surface.innerHTML = `<div class="block-content">
      <div class="start"></div><div class="add-site"></div>
    </div><div class="block-content"><div class="nx-cards">Cards</div></div>`;
    entry = surface.querySelector('div.start');
    const cards = surface.querySelector('.nx-cards');
    init(entry);

    expect(surface.querySelector('.start-cards-panel')).to.be.null;
    expect(cards.parentElement.className).to.equal('block-content');
  });

  it('does not move unrelated authored content into the cards panel', () => {
    surface.className = 'section';
    surface.innerHTML = `<div class="block-content"><div class="start"></div></div>
      <div class="default-content"><h4>Other content</h4><ul><li>Keep here</li></ul></div>
      <div class="block-content"><div class="nx-cards bordered">Cards</div></div>`;
    entry = surface.querySelector('div.start');
    const intro = surface.querySelector('.default-content');
    init(entry);

    expect(surface.querySelector('.start-cards-panel')).to.be.null;
    expect(intro.parentElement).to.equal(surface);
  });

  it('adopts the Start stylesheet only once', () => {
    init(entry);
    const sheets = [...document.adoptedStyleSheets];
    init(entry);

    expect(document.adoptedStyleSheets).to.deep.equal(sheets);
  });
});
