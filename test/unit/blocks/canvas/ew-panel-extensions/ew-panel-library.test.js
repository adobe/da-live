import { expect } from '@esm-bundle/chai';
import { spy, stub } from 'sinon';
import { NodeSelection, TextSelection } from 'da-y-wrapper';
import { setNx, getNx } from '../../../../../scripts/utils.js';
import { getExtensionsBridge } from '../../../../../blocks/canvas/editor-utils/extensions-bridge.js';
import { makeView, makeRealView } from '../test-helpers.js';
import { canvasBus } from '../../../../../blocks/canvas/utils/canvas-bus.js';
import { setDaConfigs } from '../../../../fixtures/nx/utils/daConfig.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

await import('../../../../../blocks/canvas/ew-panel-extensions/ew-panel-library.js');

describe('Ew panel library block insertion', () => {
  const paragraph = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  const table = (name, body) => ({
    type: 'table',
    content: [
      { type: 'table_row', content: [{ type: 'table_cell', content: [paragraph(name)] }] },
      { type: 'table_row', content: [{ type: 'table_cell', content: [paragraph(body)] }] },
    ],
  });
  let view;
  let el;
  let dom;
  let savedView;

  beforeEach(() => {
    savedView = getExtensionsBridge().view;
    view = makeRealView({
      type: 'doc',
      content: [
        paragraph('Intro'), table('Cards', 'Original'), paragraph('Outro'), table('Other', 'Keep'),
      ],
    });
    getExtensionsBridge().view = view;
    el = document.createElement('ew-panel-library');
    dom = document.createElement('table');
    dom.innerHTML = '<tbody><tr><td><p>New</p></td></tr><tr><td><p>Replacement</p></td></tr></tbody>';
  });

  afterEach(() => {
    getExtensionsBridge().view = savedView;
    const mount = view.dom.parentElement;
    view.destroy();
    mount.remove();
  });

  const contents = () => {
    const result = [];
    view.state.doc.forEach((node) => result.push([node.type.name, node.textContent]));
    return result;
  };
  const selectBody = () => {
    let caret;
    view.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === 'Original') caret = pos + 1;
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, caret)));
  };
  const addBlocks = (...names) => names.forEach((name) => {
    const block = document.createElement('table');
    block.innerHTML = `<tbody><tr><td><p>${name}</p></td></tr></tbody>`;
    el._insertBlock({ dom: block });
  });
  const blocks = () => contents().filter(([type]) => type === 'table').map(([, text]) => text);

  it('replaces the enclosing block for a caret inside a block cell', () => {
    selectBody();
    el._insertBlock({ dom });
    expect(contents()).to.deep.equal([
      ['paragraph', 'Intro'], ['table', 'NewReplacement'],
      ['paragraph', 'Outro'], ['table', 'OtherKeep'],
    ]);
  });

  it('replaces an explicitly selected block without nesting a table', () => {
    const pos = view.state.doc.firstChild.nodeSize;
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
    el._insertBlock({ dom });
    expect(contents()).to.deep.equal([
      ['paragraph', 'Intro'], ['table', 'NewReplacement'],
      ['paragraph', 'Outro'], ['table', 'OtherKeep'],
    ]);
  });

  ['plugin', 'slash menu'].forEach((source) => {
    it(`replaces the enclosing block through the ${source} modal using a protected library`, async () => {
      const { extensionToPanelView, resetBlockLibraryCache } = await import('../../../../../blocks/canvas/ew-panel-extensions/helpers.js');
      const { hashChange } = await import(`${getNx()}/utils/utils.js`);
      const savedFetch = window.fetch;
      const savedIMS = window.adobeIMS;
      // Other test pages share localStorage; keep this sign-in state local to this page.
      const storage = stub(Storage.prototype, 'getItem').callThrough();
      storage.withArgs('nx-ims').returns('true');
      window.adobeIMS = { getAccessToken: () => ({ token: 'test-token' }) };
      hashChange._set({ org: 'org', site: 'site' });
      setDaConfigs([{ library: { data: [{ title: 'Blocks', path: '/blocks.json' }] } }]);
      resetBlockLibraryCache();
      const admin = 'https://admin.da.live/source/org/site';
      const responses = new Map([
        [`${admin}/blocks.json`, JSON.stringify([{ name: 'New', path: 'https://main--site--org.aem.live/blocks/new' }])],
        [`${admin}/blocks/new.html`, '<body><div><div class="New"><div><div><p>Replacement</p></div></div></div></div></body>'],
      ]);
      const calls = [];
      window.fetch = async (url, options) => {
        if (url.startsWith('/') || url.startsWith(window.location.origin)) {
          return savedFetch(url, options);
        }
        calls.push({ url, options });
        if (!responses.has(url)) throw new Error(`Unexpected library request: ${url}`);
        return new Response(responses.get(url));
      };
      try {
        selectBody();
        if (source === 'plugin') {
          await extensionToPanelView({ name: 'blocks', ootb: true }, 'Library').openModal();
        } else {
          const { COMMAND_BY_ID } = await import('../../../../../blocks/canvas/editor-utils/command-defs.js');
          await COMMAND_BY_ID.get('open-library').apply(view);
        }
        for (let attempt = 0; attempt < 50 && !document.querySelector('ew-block-library-modal'); attempt += 1) {
          await new Promise((resolve) => { setTimeout(resolve, 10); });
        }
        const modal = document.querySelector('ew-block-library-modal');
        expect(modal).to.exist;
        expect(modal.blocks).to.have.lengthOf(1);
        const variants = await modal.blocks[0].loadVariants;
        expect(variants).to.have.lengthOf(1);
        modal.onInsert(variants[0].dom);
        expect(contents()).to.deep.equal([
          ['paragraph', 'Intro'], ['table', 'NewReplacement'],
          ['paragraph', 'Outro'], ['table', 'OtherKeep'],
        ]);
        expect(calls.map(({ url }) => url)).to.deep.equal([...responses.keys()]);
        expect(calls.every(({ options }) => options.credentials === undefined)).to.equal(true);
        expect(calls[0].options.headers.Authorization).to.equal('Bearer test-token');
      } finally {
        document.querySelector('ew-block-library-modal')?.remove();
        window.fetch = savedFetch;
        if (savedIMS === undefined) delete window.adobeIMS; else window.adobeIMS = savedIMS;
        storage.restore();
        setDaConfigs([]);
        hashChange._set({});
        resetBlockLibraryCache();
      }
    });
  });

  it('replaces the enclosing block through a slash-library entry', async () => {
    const { ingestBlocks, insertBlockItem, resetBlockLibrary } = await import('../../../../../blocks/canvas/editor-utils/block-slash.js');
    try {
      await ingestBlocks([{
        name: 'New',
        path: '/new',
        loadVariants: Promise.resolve([{ name: 'New', dom }]),
      }]);
      selectBody();
      await insertBlockItem(view, 'block:0');
      expect(contents()).to.deep.equal([
        ['paragraph', 'Intro'], ['table', 'NewReplacement'],
        ['paragraph', 'Outro'], ['table', 'OtherKeep'],
      ]);
    } finally {
      resetBlockLibrary();
    }
  });

  it('inserts outside a block without replacing the current paragraph', () => {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)));
    el._insertBlock({ dom });
    expect(contents().filter(([type]) => type === 'table')).to.deep.equal([
      ['table', 'NewReplacement'], ['table', 'CardsOriginal'], ['table', 'OtherKeep'],
    ]);
    expect(view.state.doc.textContent.replace('NewReplacement', '')).to.include('Intro');
  });

  it('keeps blocks added one after another on a new page', () => {
    const { schema, doc, tr } = view.state;
    tr.replaceWith(0, doc.content.size, schema.nodes.paragraph.create());
    // The caret of a page nobody clicked into is in front of the first paragraph.
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, 0)));
    addBlocks('One', 'Two', 'Three');
    expect(blocks()).to.deep.equal(['One', 'Two', 'Three']);
    expect(view.state.selection.$from.index(0)).to.equal(view.state.doc.childCount - 1);
    expect(contents().at(-1)).to.deep.equal(['paragraph', '']);
  });

  it('keeps blocks added one after another in front of a heading', () => {
    const { schema, doc, tr } = view.state;
    tr.replaceWith(0, doc.firstChild.nodeSize, schema.nodes.heading.create({ level: 1 }, schema.text('Title')));
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, 0)));
    addBlocks('One');
    const headings = () => contents().filter(([type]) => type === 'heading');
    const afterFirst = headings();
    addBlocks('Two', 'Three');
    expect(blocks()).to.deep.equal(['One', 'Two', 'Three', 'CardsOriginal', 'OtherKeep']);
    expect(headings()).to.deep.equal(afterFirst);
  });

  it('keeps blocks added one after another in the middle of text', () => {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 3)));
    addBlocks('One', 'Two', 'Three');
    expect(contents().filter(([, text]) => text)).to.deep.equal([
      ['paragraph', 'In'], ['table', 'One'], ['table', 'Two'], ['table', 'Three'], ['paragraph', 'tro'],
      ['table', 'CardsOriginal'], ['paragraph', 'Outro'], ['table', 'OtherKeep'],
    ]);
  });

  it('keeps blocks added one after another right above a block', () => {
    const { schema, doc, tr } = view.state;
    tr.replaceWith(0, doc.firstChild.nodeSize, schema.nodes.horizontal_rule.create());
    view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, 0)));
    addBlocks('One', 'Two', 'Three');
    expect(blocks()).to.deep.equal(['One', 'Two', 'Three', 'CardsOriginal', 'OtherKeep']);
  });

  it('keeps insertion for selections spanning more than one target', () => {
    selectBody();
    const { from } = view.state.selection;
    const end = view.state.doc.firstChild.nodeSize + view.state.doc.child(1).nodeSize;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, end + 2)));
    el._insertBlock({ dom });
    expect(view.state.doc.textContent).to.include('Replacement');
    expect(view.state.doc.lastChild.textContent).to.equal('OtherKeep');
  });

  it('keeps insertion for library groups with multiple content nodes', () => {
    selectBody();
    const group = document.createElement('div');
    group.append(dom, document.createElement('p'));
    group.lastChild.textContent = 'Grouped text';
    el._insertBlock({ dom: group });
    expect(view.state.doc.textContent).to.include('Replacement');
    expect(view.state.doc.textContent).to.include('Grouped text');
  });
});

describe('Ew panel library _insertTemplate', () => {
  let savedFetch;
  let savedExtensionsBridge;

  beforeEach(() => {
    savedFetch = window.fetch;
    savedExtensionsBridge = getExtensionsBridge().view;
  });

  afterEach(() => {
    window.fetch = savedFetch;
    getExtensionsBridge().view = savedExtensionsBridge;
  });

  it('should not fetch when there is no editor view', async () => {
    getExtensionsBridge().view = null;
    let fetched = false;
    window.fetch = () => {
      fetched = true;
      return Promise.resolve(new Response('', { status: 404 }));
    };

    const el = document.createElement('ew-panel-library');
    await el._insertTemplate({ key: 'home', value: 'https://content.da.live/org/site/home' });

    expect(fetched).to.be.false;
  });

  it('should fetch item.value when an editor view is present', async () => {
    getExtensionsBridge().view = {};
    let fetchedUrl;
    window.fetch = (url) => {
      fetchedUrl = url;
      return Promise.resolve(new Response('', { status: 404 }));
    };

    const el = document.createElement('ew-panel-library');
    await el._insertTemplate({ key: 'home', value: 'https://content.da.live/org/site/home' });

    expect(fetchedUrl).to.equal('https://content.da.live/org/site/home');
    expect(el._actionError).to.equal('Unable to load template (404).');
  });

  it('inserts a same-org template from Admin without persisting Admin image URLs', async () => {
    const view = makeView({ type: 'doc', content: [{ type: 'paragraph' }] });
    getExtensionsBridge().view = view;
    const calls = [];
    window.fetch = async (url, opts) => {
      calls.push({ url, opts });
      return new Response('<body><main><div><p>Template text</p><p><img src="./media.png" width="800" height="400"></p></div></main></body>');
    };
    const el = document.createElement('ew-panel-library');
    el._hashState = { org: 'org', site: 'site' };
    await el._insertTemplate({ path: 'https://main--site--org.aem.live/templates/home' });
    expect(calls[0].url).to.equal('https://admin.da.live/source/org/site/templates/home.html');
    expect(calls[0].opts.credentials).to.equal(undefined);
    expect(view.state.doc.textContent).to.include('Template text');
    const images = [];
    view.state.doc.descendants((node) => {
      if (node.type.name === 'image') images.push(node.attrs.src);
    });
    expect(images).to.deep.equal(['https://content.da.live/org/site/templates/media.png']);
    expect(el._actionError).to.equal(undefined);
  });

  it('loads a cross-org template from Admin and inserts its content', async () => {
    const view = makeView({ type: 'doc', content: [{ type: 'paragraph' }] });
    getExtensionsBridge().view = view;
    const calls = [];
    window.fetch = async (url, opts) => {
      calls.push({ url, opts });
      return new Response('<body><main><div><p>Shared template</p></div></main></body>');
    };
    const el = document.createElement('ew-panel-library');
    el._hashState = { org: 'org', site: 'site' };
    await el._insertTemplate({ path: 'https://main--shared--other.aem.live/templates/home' });
    expect(calls).to.have.lengthOf(1);
    expect(calls[0].url).to.equal('https://admin.da.live/source/other/shared/templates/home.html');
    expect(calls[0].opts.credentials).to.equal(undefined);
    expect(view.state.doc.textContent).to.include('Shared template');
  });

  it('preserves section metadata and section boundaries from raw template source', async () => {
    const view = makeView({ type: 'doc', content: [{ type: 'paragraph' }] });
    getExtensionsBridge().view = view;
    const calls = [];
    window.fetch = async (url) => {
      calls.push(url);
      return new Response(`<body><main>
        <div><p>First section</p>
          <div class="section-metadata"><div><div>Style</div><div>dark</div></div></div>
        </div>
        <div><p>Second section</p>
          <div class="section-metadata"><div><div>Style</div><div>light</div></div></div>
          <div class="template-metadata"><div><div>Title</div><div>Template title</div></div></div>
        </div>
      </main></body>`);
    };
    const el = document.createElement('ew-panel-library');
    el._hashState = { org: 'org', site: 'site' };
    await el._insertTemplate({ path: 'https://main--site--org.aem.live/templates/home' });
    expect(el._actionError).to.equal(undefined);
    expect(calls).to.deep.equal(['https://admin.da.live/source/org/site/templates/home.html']);
    const tables = [];
    let sections = 0;
    view.state.doc.descendants((node) => {
      if (node.type.name === 'table') tables.push(node.textContent);
      if (node.type.name === 'horizontal_rule') sections += 1;
    });
    expect(tables).to.deep.equal([
      'section-metadataStyledark', 'section-metadataStylelight', 'metadataTitleTemplate title',
    ]);
    expect(sections).to.equal(1);
  });

  it('inserts an AEM-only fallback template using public AEM image URLs', async () => {
    const view = makeView({ type: 'doc', content: [{ type: 'paragraph' }] });
    getExtensionsBridge().view = view;
    const calls = [];
    window.fetch = async (url, opts) => {
      calls.push({ url, opts });
      if (url.startsWith('https://admin.da.live/')) return new Response('', { status: 404 });
      return new Response('<body><main><div><p>External template</p><p><img src="./media_hero.png"></p></div></main></body>');
    };
    const el = document.createElement('ew-panel-library');
    el._hashState = { org: 'org', site: 'site' };
    await el._insertTemplate({ path: 'https://feat--site--org.aem.live/templates/home' });
    expect(el._actionError).to.equal(undefined);
    expect(calls.map(({ url }) => url)).to.deep.equal([
      'https://admin.da.live/source/org/site/templates/home.html',
      'https://feat--site--org.aem.live/templates/home',
    ]);
    expect(calls.every(({ opts }) => opts.credentials === undefined)).to.be.true;
    const images = [];
    view.state.doc.descendants((node) => {
      if (node.type.name === 'image') images.push(node.attrs.src);
    });
    expect(images).to.deep.equal(['https://feat--site--org.aem.live/media_hero.png']);
  });

  [
    {
      name: 'same-org AEM templates',
      source: 'https://feat--site--org.aem.live/templates/home',
      fetched: 'https://admin.da.live/source/org/site/templates/home.html',
      publicDocument: 'https://content.da.live/org/site/templates/home',
      contentRoot: 'https://content.da.live/org/site',
    },
    {
      name: 'cross-org AEM templates',
      source: 'https://feat--shared--other.aem.page/templates/home',
      fetched: 'https://admin.da.live/source/other/shared/templates/home.html',
      publicDocument: 'https://content.da.live/other/shared/templates/home',
      contentRoot: 'https://content.da.live/other/shared',
    },
    {
      name: 'proxied DA-content templates',
      source: 'https://content.da.live/org/site/templates/home',
      fetched: 'https://admin.da.live/source/org/site/templates/home.html',
      publicDocument: 'https://content.da.live/org/site/templates/home',
      contentRoot: 'https://content.da.live/org/site',
    },
    {
      name: 'cross-org DA-content templates',
      source: 'https://content.da.live/other/shared/templates/home',
      fetched: 'https://admin.da.live/source/other/shared/templates/home.html',
      publicDocument: 'https://content.da.live/other/shared/templates/home',
      contentRoot: 'https://content.da.live/other/shared',
    },
    {
      name: 'DA-content templates without editor org context',
      source: 'https://content.da.live/org/site/templates/home',
      fetched: 'https://admin.da.live/source/org/site/templates/home.html',
      publicDocument: 'https://content.da.live/org/site/templates/home',
      contentRoot: 'https://content.da.live/org/site',
      context: {},
    },
    {
      name: 'relative same-org template sources',
      source: '/templates/home',
      fetched: 'https://admin.da.live/source/org/site/templates/home.html',
      publicDocument: 'https://content.da.live/org/site/templates/home',
      contentRoot: 'https://content.da.live/org/site',
    },
    {
      name: 'already-proxied templates',
      source: 'https://main--site--org.stage-preview.da.live/templates/home',
      fetched: 'https://admin.da.live/source/org/site/templates/home.html',
      publicDocument: 'https://content.da.live/org/site/templates/home',
      contentRoot: 'https://content.da.live/org/site',
    },
    {
      name: 'unrecognized public template hosts',
      source: 'https://example.com/library/templates/home',
      publicDocument: 'https://example.com/library/templates/home',
    },
    {
      name: 'cross-org already-proxied templates',
      source: 'https://feat--shared--other.preview.da.live/templates/home',
      fetched: 'https://admin.da.live/source/other/shared/templates/home.html',
      publicDocument: 'https://content.da.live/other/shared/templates/home',
      contentRoot: 'https://content.da.live/other/shared',
    },
    {
      name: 'already-proxied templates without editor org context',
      source: 'https://main--site--org.stage-preview.da.live/templates/home',
      fetched: 'https://admin.da.live/source/org/site/templates/home.html',
      publicDocument: 'https://content.da.live/org/site/templates/home',
      contentRoot: 'https://content.da.live/org/site',
      context: {},
    },
    {
      name: 'explicit AEM HTML resources',
      source: 'https://feat--site--org.aem.page/templates/home.html',
      fetched: 'https://admin.da.live/source/org/site/templates/home.html',
      publicDocument: 'https://content.da.live/org/site/templates/home.html',
      contentRoot: 'https://content.da.live/org/site',
    },
    {
      name: 'stage DA-content templates',
      source: 'https://stage-content.da.live/org/site/templates/home',
      fetched: 'https://admin.da.live/source/org/site/templates/home.html',
      publicDocument: 'https://stage-content.da.live/org/site/templates/home',
      contentRoot: 'https://stage-content.da.live/org/site',
    },
    ...['content.da.live', 'stage-content.da.live'].flatMap((host) => ['.html', '.plain.html'].map((suffix) => ({
      name: `${host} ${suffix} resources`,
      source: `https://${host}/org/site/templates/home${suffix}`,
      fetched: 'https://admin.da.live/source/org/site/templates/home.html',
      publicDocument: `https://${host}/org/site/templates/home.html`,
      contentRoot: `https://${host}/org/site`,
    }))),
    {
      name: 'unproxied cross-org DA-content HTML',
      source: 'https://content.da.live/other/shared/templates/home.html',
      fetched: 'https://admin.da.live/source/other/shared/templates/home.html',
      publicDocument: 'https://content.da.live/other/shared/templates/home.html',
      contentRoot: 'https://content.da.live/other/shared',
    },
  ].forEach(({
    name, source, fetched, publicDocument, rootMedia, contentRoot, credentials, context,
  }) => {
    it(`preserves saved image paths and URL components for ${name}`, async () => {
      const view = makeView({ type: 'doc', content: [{ type: 'paragraph' }] });
      getExtensionsBridge().view = view;
      const paths = [
        './images/logo.png?size=2#logo',
        './media_abc123.png?width=800#hero',
        '../shared/banner.png',
        '/assets/logo.svg',
        'https://cdn.example.com/photo.png?size=3#photo',
      ];
      const calls = [];
      window.fetch = async (url, opts) => {
        calls.push({ url, opts });
        const images = paths.map((src) => `<p><img src="${src}" alt="Template image" width="800" height="400"></p>`).join('');
        return new Response(`<body><main><div>${images}</div></main></body>`);
      };
      const el = document.createElement('ew-panel-library');
      el._hashState = context || { org: 'org', site: 'site' };
      await el._insertTemplate({ path: source });
      expect(el._actionError).to.equal(undefined);
      expect(calls).to.have.lengthOf(1);
      expect(calls[0].url).to.equal(fetched || source);
      expect(calls[0].opts.credentials).to.equal(credentials);
      const images = [];
      view.state.doc.descendants((node) => {
        if (node.type.name === 'image') images.push(node.attrs);
      });
      const expected = paths.map((path, index) => {
        if (contentRoot && path.startsWith('/')) return `${contentRoot}${path}`;
        if (contentRoot && index === 1) {
          const [, org, site] = new URL(contentRoot).pathname.split('/');
          if (!context && org === 'org' && site === 'site') return path;
          return `https://main--${site}--${org}.aem.page/${path.slice(2)}`;
        }
        const base = index === 1 && rootMedia ? `${new URL(publicDocument).origin}/` : publicDocument;
        return new URL(path, base).href;
      });
      expect(images.map((img) => img.src)).to.deep.equal(expected);
      expect(images.every((img) => img.alt === 'Template image')).to.be.true;
      expect(images.some((img) => img.src.includes('preview.da.live'))).to.be.false;
    });
  });

  it('restores the stored content host for root-relative images in a proxied template', async () => {
    const view = makeView({ type: 'doc', content: [{ type: 'paragraph' }] });
    getExtensionsBridge().view = view;
    window.fetch = async () => new Response('<body><main><div><p><img src="/library/templates/.home/img.png?width=800#hero" data-da-img-host="stage-content.da.live"></p></div></main></body>');
    const el = document.createElement('ew-panel-library');
    el._hashState = { org: 'org', site: 'site' };
    await el._insertTemplate({ path: 'https://feat--site--org.preview.da.live/templates/home' });
    expect(el._actionError).to.equal(undefined);
    const images = [];
    view.state.doc.descendants((node) => {
      if (node.type.name === 'image') images.push(node.attrs.src);
    });
    expect(images).to.deep.equal(['https://stage-content.da.live/org/site/library/templates/.home/img.png?width=800#hero']);
  });

  ['content.da.live', 'stage-content.da.live'].forEach((host) => {
    it(`restores HTTPS and removes a local port when an image records ${host}`, async () => {
      const view = makeView({ type: 'doc', content: [{ type: 'paragraph' }] });
      getExtensionsBridge().view = view;
      window.fetch = async () => new Response(`<body><main><div><p><img src="/library/.hero/img.png?width=800#hero" data-da-img-host="${host}"></p><p><img src="./images/logo.png" data-da-img-host="${host}"></p></div></main></body>`);
      const el = document.createElement('ew-panel-library');
      el._hashState = { org: 'org', site: 'site' };
      // Exercise the same HTTP/port base used by CON_ORIGIN in local development.
      await el._insertTemplate({ path: 'http://content.da.live:8788/org/site/templates/home' });
      expect(el._actionError).to.equal(undefined);
      const images = [];
      view.state.doc.descendants((node) => {
        if (node.type.name === 'image') images.push(node.attrs.src);
      });
      expect(images).to.deep.equal([
        `https://${host}/org/site/library/.hero/img.png?width=800#hero`,
        `https://${host}/org/site/templates/images/logo.png`,
      ]);
    });
  });
});

describe('Ew panel library icons: preview + search', () => {
  let el;

  beforeEach(async () => {
    el = document.createElement('ew-panel-library');
    document.body.append(el);
    el.extension = { name: 'icons', ootb: true, sources: [] };
    await el.updateComplete;
    await el._loadItems();
    el._items = [
      { key: 'search', icon: 'https://content.da.live/adobe/da-live/icons/search.svg', text: ':search:' },
      {
        key: 'financial-services',
        icon: 'https://content.da.live/adobe/da-live/icons/financial-services.svg',
        text: ':financial-services:',
      },
    ];
    await el.updateComplete;
  });

  afterEach(() => el.remove());

  it('shows branch-unavailable feedback without loading a guessed preview iframe', async () => {
    el._hashState = { org: 'org', site: 'site', path: 'page' };
    canvasBus.branchState.emit({ org: 'org', site: 'site', path: '/org/site/page', status: 'pending' });
    await el._openPreview({ name: 'Hero', path: 'https://content.da.live/org/site/blocks/hero' });
    await el.updateComplete;
    expect(el.shadowRoot.textContent).to.include('Preview branch unavailable.');
    expect(el.shadowRoot.querySelector('iframe')).to.equal(null);
    canvasBus.branchState.emit({ path: null, status: 'pending' });
    await el.updateComplete;
    expect(el._preview).to.equal(undefined);
  });

  it('renders an icon preview image per item using the sheet-configured icon URL', () => {
    const imgs = el.shadowRoot.querySelectorAll('.ext-item-icon');
    expect(imgs.length).to.equal(2);
    expect(imgs[0].src).to.equal('https://content.da.live/adobe/da-live/icons/search.svg');
  });

  it('filters items by the search box', async () => {
    const input = el.shadowRoot.querySelector('.ext-search input');
    input.value = 'financial';
    input.dispatchEvent(new Event('input'));
    await el.updateComplete;

    const names = [...el.shadowRoot.querySelectorAll('.ext-item-name')].map((n) => n.textContent);
    expect(names).to.deep.equal(['financial-services']);
  });

  it('hides a broken icon image on load error', async () => {
    const img = el.shadowRoot.querySelector('.ext-item-icon');
    img.dispatchEvent(new Event('error'));
    await el.updateComplete;

    expect(img.style.display).to.equal('none');
  });
});

describe('Ew panel library blocks sidebar', () => {
  let el;
  let savedView;

  beforeEach(async () => {
    savedView = getExtensionsBridge().view;
    getExtensionsBridge().view = { editable: true };
    el = document.createElement('ew-panel-library');
    el.extension = { name: 'blocks', ootb: true, sources: [] };
    document.body.append(el);
    await el.updateComplete;
    await el._loadItems();
    const dom = document.createElement('table');
    dom.innerHTML = '<tr><td>Hero</td></tr>';
    const variants = new Map([
      ['/hero', [{ name: 'Hero', variants: 'dark', description: 'Full bleed', dom }]],
      ['/cards', [{ name: 'Cards', variants: 'grid', dom }]],
    ]);
    el._blockVariants = variants;
    el._items = [{ name: 'Hero', path: '/hero' }, { name: 'Cards', path: '/cards' }]
      .map((block) => ({ ...block, loadVariants: Promise.resolve(variants.get(block.path)) }));
    await el.updateComplete;
  });

  afterEach(() => {
    getExtensionsBridge().view = savedView;
    el.remove();
    document.querySelector('ew-block-library-modal')?.remove();
  });

  it('offers browsing only to read-only users (#1808)', async () => {
    getExtensionsBridge().view = { editable: false };
    canvasBus.editorHtmlState.emit('<body></body>');
    el._expandedBlock = '/hero';
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('[aria-label="Add Hero to page"]')).to.equal(null);
    expect(el.shadowRoot.querySelector('.ext-variant-title').disabled).to.be.true;

    await el._openBlockLibrary(el._items[0]);
    const modal = document.querySelector('ew-block-library-modal');
    await modal.updateComplete;
    expect(modal.onInsert).to.equal(undefined);
  });

  it('restores add controls when a writable editor replaces a read-only one', async () => {
    el._expandedBlock = '/hero';
    getExtensionsBridge().view = { editable: false };
    canvasBus.editorHtmlState.emit('');
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('[aria-label="Add Hero to page"]')).to.equal(null);

    getExtensionsBridge().view = { editable: true };
    canvasBus.editorHtmlState.emit('<body></body>');
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('[aria-label="Add Hero to page"]')).to.exist;
    expect(el.shadowRoot.querySelector('.ext-variant-title').disabled).to.be.false;
  });

  it('expands groups and filters automatically expanded variants by metadata', async () => {
    el.shadowRoot.querySelector('.ext-group-title').click();
    await el.updateComplete;
    expect(el.shadowRoot.querySelectorAll('.ext-variant-item')).to.have.lengthOf(1);
    const input = el.shadowRoot.querySelector('input');
    input.value = 'full dark';
    input.dispatchEvent(new Event('input'));
    await el.updateComplete;
    expect(el.shadowRoot.querySelectorAll('.ext-group')).to.have.lengthOf(1);
    expect(el.shadowRoot.querySelector('.ext-variant-subtitle').textContent).to.equal('dark');
    expect(el.shadowRoot.querySelector('.ext-group-title').getAttribute('aria-expanded')).to.equal('true');
    el.shadowRoot.querySelector('.ext-search-clear').click();
    await el.updateComplete;
    expect(el.shadowRoot.querySelectorAll('.ext-group')).to.have.lengthOf(2);
  });

  it('shows feedback when no blocks or variants match', async () => {
    el._search = 'missing';
    await el.updateComplete;
    expect(el.shadowRoot.textContent).to.include('No matching blocks.');
    expect(el.shadowRoot.querySelectorAll('.ext-group')).to.have.lengthOf(0);
  });

  it('keeps the selected block highlighted when collapsing its variants', async () => {
    const button = el.shadowRoot.querySelector('.ext-group-title');
    button.click();
    await el.updateComplete;
    expect(button.closest('.ext-group-header').classList.contains('is-selected')).to.be.true;
    expect(el.shadowRoot.querySelector('.ext-expand-icon').classList.contains('is-expanded')).to.be.true;
    button.click();
    await el.updateComplete;
    expect(button.closest('.ext-group-header').classList.contains('is-selected')).to.be.true;
    expect(button.getAttribute('aria-expanded')).to.equal('false');
    expect(el.shadowRoot.querySelector('.ext-variant-list')).to.equal(null);
  });

  it('opens the full library at the chosen block without filtering out other blocks', async () => {
    el._search = 'cards';
    await el.updateComplete;
    const insert = stub(el, '_insertBlock');
    const open = spy(el, '_openBlockLibrary');
    const button = el.shadowRoot.querySelector('.ext-block-preview');
    expect(button.querySelector('use').getAttribute('href'))
      .to.equal('/img/icons/s2-icon-experiencepreview-20-n.svg#icon');
    button.click();
    await open.firstCall.returnValue;
    const modal = document.querySelector('ew-block-library-modal');
    expect(modal).to.exist;
    await modal.updateComplete;
    await modal.updateComplete;
    expect(modal.shadowRoot.querySelectorAll('.modal-tree-block')).to.have.lengthOf(2);
    expect(modal.shadowRoot.querySelector('.is-selected').textContent.trim()).to.equal('Cards');
    expect(modal.shadowRoot.querySelectorAll('.modal-tree-block')[1].getAttribute('aria-expanded'))
      .to.equal('true');
    expect(el.shadowRoot.querySelector('.ext-preview-dialog')).to.equal(null);
    modal.shadowRoot.querySelector('.modal-tree-add').click();
    expect(insert.calledOnceWithExactly({ dom: el._blockVariants.get('/cards')[0].dom })).to.be.true;
  });

  it('inserts a variant only from the add button, not the variant title', async () => {
    const insert = stub(el, '_insertBlock');
    el._expandedBlock = '/hero';
    await el.updateComplete;

    el.shadowRoot.querySelector('.ext-variant-title').click();
    expect(insert.called).to.be.false;

    el.shadowRoot.querySelector('[aria-label="Add Hero to page"]').click();
    expect(insert.calledOnceWithExactly(el._blockVariants.get('/hero')[0])).to.be.true;
  });

  it('starts a host drop session only after moving beyond the drag threshold', async () => {
    const previous = getExtensionsBridge().view;
    const view = makeRealView({ type: 'doc', content: [{ type: 'paragraph' }] });
    getExtensionsBridge().view = view;
    try {
      el._expandedBlock = '/hero';
      await el.updateComplete;
      const button = el.shadowRoot.querySelector('.ext-variant-title');
      button.dispatchEvent(new PointerEvent('pointerdown', { button: 0, clientX: 10, clientY: 10 }));
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 12, clientY: 10 }));
      expect(el._dragSession).to.equal(undefined);
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 25, clientY: 10 }));
      expect(el._dragSession).to.exist;
      el.remove();
      expect(document.querySelector('[style*="2147483646"]')).to.equal(null);
    } finally {
      getExtensionsBridge().view = previous;
      const mount = view.dom.parentElement;
      view.destroy();
      mount.remove();
    }
  });
});

describe('Ew panel library access errors', () => {
  let el;

  beforeEach(async () => {
    el = document.createElement('ew-panel-library');
    document.body.append(el);
    el.extension = { name: 'icons', ootb: true, sources: [] };
    await el.updateComplete;
    await el._loadItems();
  });

  afterEach(() => el.remove());

  it('explains how to get access when the library refused the request', async () => {
    const items = [];
    items.authError = true;
    el._items = items;
    await el.updateComplete;
    const state = el.shadowRoot.querySelector('.ext-state').textContent;
    expect(state).to.include('signed in to Experience Workspace');
    expect(state).to.include('sign in with AEM Sidekick');
  });

  it('keeps the plain empty state otherwise', async () => {
    el._items = [];
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.ext-state').textContent).to.equal('No icons found.');
  });

  it('renders an insertion error instead of silently failing', async () => {
    el._actionError = 'Library access was denied.';
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('[role="alert"]').textContent).to.equal('Library access was denied.');
  });

  it('renders access guidance when variant HTML is denied', async () => {
    const variants = [];
    variants.authError = true;
    el.extension = { name: 'blocks', ootb: true, sources: [] };
    await el.updateComplete;
    await el._loadItems();
    el._items = [{ name: 'Hero', path: '/hero' }];
    el._expandedBlock = '/hero';
    el._blockVariants.set('/hero', variants);
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.ext-variants-loading').textContent).to.include('Library access was denied');
  });
});
