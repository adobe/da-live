import { expect } from '@esm-bundle/chai';
import { readFile } from '@web/test-runner-commands';
import { setNx } from '../../../../scripts/utils.js';
import { canvasBus } from '../../../../blocks/canvas/utils/canvas-bus.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });
let comparison;
const page = { org: 'example', site: 'site', path: 'page' };

before(async () => {
  comparison = await import('../../../../blocks/canvas/ew-comparison/comparison.js');
  await import('../../../../blocks/shared/version/ew-canvas-compare.js');
});

describe('comparison renderer ownership', () => {
  it('loads the renderer from the comparison module', async () => {
    await import('../../../../blocks/shared/version/ew-canvas-compare.js');
    expect(customElements.get('ew-canvas-compare')).to.be.a('function');
  });

  it('makes version history consume the shared renderer', async () => {
    const source = await readFile({ path: '../../../../blocks/shared/version/ew-canvas-versions.js' });
    expect(source).to.include("import './ew-canvas-compare.js';");
  });

  it('keeps the comparison component and renderer independent of version history', async () => {
    const source = await readFile({ path: '../../../../blocks/canvas/ew-comparison/ew-comparison.js' });
    expect(source).to.include("import '../../shared/version/ew-canvas-compare.js';");
    expect(source).not.to.include('ew-canvas-versions');
    const renderer = await readFile({ path: '../../../../blocks/shared/version/ew-canvas-compare.js' });
    expect(renderer).not.to.include('ew-canvas-versions');
    const stylesheet = await fetch('/blocks/shared/version/ew-canvas-compare.css');
    expect(stylesheet.ok).to.equal(true);
  });
});

describe('compare popover area', () => {
  let element;
  let anchors;
  let popoverPrototype;
  let originalShow;

  beforeEach(() => {
    popoverPrototype = customElements.get('nx-popover').prototype;
    originalShow = popoverPrototype.show;
    popoverPrototype.show = () => {};
  });

  afterEach(() => {
    element?.remove();
    anchors?.forEach((anchor) => anchor.remove());
    if (originalShow) popoverPrototype.show = originalShow;
    else delete popoverPrototype.show;
  });

  it('covers every element of the area the host passes', async () => {
    anchors = ['left: 10px; top: 20px; width: 100px; height: 50px', 'left: 200px; top: 5px; width: 40px; height: 30px']
      .map((css) => {
        const anchor = document.createElement('div');
        anchor.style.cssText = `position: fixed; ${css}`;
        document.body.append(anchor);
        return anchor;
      });
    element = document.createElement('ew-canvas-compare');
    element.getArea = () => [...anchors, null];
    element.dom = document.createElement('div');
    document.body.append(element);
    await element.updateComplete;
    const { style } = element.shadowRoot.querySelector('nx-popover');
    expect([style.left, style.top, style.width, style.height])
      .to.deep.equal(['10px', '5px', '230px', '65px']);
  });
});

describe('compare popover styles', () => {
  let element;

  beforeEach(() => {
    element = document.createElement('ew-canvas-compare');
    element.dom = document.createElement('div');
  });

  afterEach(() => element.remove());

  it('adds the host editor styles after its own', async () => {
    document.body.append(element);
    await element.updateComplete;
    const own = [...element.shadowRoot.adoptedStyleSheets];
    const editorStyle = new CSSStyleSheet();
    element.styles = [editorStyle];
    await element.updateComplete;
    expect(element.shadowRoot.adoptedStyleSheets).to.deep.equal([...own, editorStyle]);
  });

  it('keeps the host editor styles when it is attached again', async () => {
    const editorStyle = new CSSStyleSheet();
    element.styles = [editorStyle];
    document.body.append(element);
    await element.updateComplete;
    element.remove();
    document.body.append(element);
    await element.updateComplete;
    expect(element.shadowRoot.adoptedStyleSheets.at(-1)).to.equal(editorStyle);
  });
});

describe('version-history comparison consumer', () => {
  let versions;
  let popoverPrototype;
  let originalShow;

  let canvasVersionAdapter;

  before(async () => {
    await import('../../../../blocks/shared/version/ew-canvas-versions.js');
    ({ canvasVersionAdapter } = await import('../../../../blocks/canvas/ew-canvas-versions/canvas-version-adapter.js'));
  });

  beforeEach(() => {
    popoverPrototype = customElements.get('nx-popover').prototype;
    originalShow = popoverPrototype.show;
    popoverPrototype.show = () => {};
  });

  afterEach(() => {
    versions?.remove();
    if (originalShow) popoverPrototype.show = originalShow;
    else delete popoverPrototype.show;
  });

  it('keeps the version preview modal, split toggle, focus trap, and close cleanup', async () => {
    versions = document.createElement('ew-canvas-versions');
    versions.adapter = canvasVersionAdapter;
    document.body.append(versions);
    await versions.updateComplete;
    let cleaned = false;
    versions.path = '/example/site/page.html';
    versions._versions = [];
    versions._compareSplit = false;
    versions._compareCtx = {
      previewDom: new DOMParser().parseFromString('<p>Saved content</p>', 'text/html').body,
      diffDom: new DOMParser().parseFromString('<p><del>Saved content</del><ins>Current content</ins></p>', 'text/html').body,
      label: 'Saved version',
      entry: {},
      cleanup: () => { cleaned = true; },
    };
    await versions.updateComplete;
    const view = versions.shadowRoot.querySelector('ew-canvas-compare');
    await view.updateComplete;
    const popover = view.shadowRoot.querySelector('nx-popover');
    expect(popover.getAttribute('role')).to.equal('dialog');
    expect(popover.getAttribute('aria-modal')).to.equal('true');
    expect(popover.getAttribute('aria-label')).to.equal('Compare with Saved version');
    expect(popover.persistent).to.equal(true);
    expect(view.shadowRoot.querySelector('.ew-cc-body').textContent).to.include('Saved content');
    const close = view.shadowRoot.querySelector('.ew-cc-close-btn');
    expect(view.shadowRoot.activeElement).to.equal(close);
    const tab = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    document.dispatchEvent(tab);
    expect(tab.defaultPrevented).to.equal(true);
    const toggle = view.shadowRoot.querySelector('button[aria-pressed]');
    expect(view.shadowRoot.activeElement).to.equal(toggle);
    toggle.click();
    await versions.updateComplete;
    await view.updateComplete;
    expect(view.split).to.equal(true);
    expect([...view.shadowRoot.querySelectorAll('.ew-cc-pane')].map((pane) => pane.textContent))
      .to.deep.equal(['Saved content', 'Current content']);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await versions.updateComplete;
    expect(versions.shadowRoot.querySelector('ew-canvas-compare')).to.equal(null);
    expect(cleaned).to.equal(true);
  });
});

describe('embedded existing comparison view', () => {
  let element;
  afterEach(() => element?.remove());

  it('uses an inline region without a modal popover or focus trap', async () => {
    element = document.createElement('ew-canvas-compare');
    element.embedded = true;
    element.currentLabel = 'Live';
    element.label = 'Current document';
    element.split = true;
    element.diffDom = new DOMParser().parseFromString('<p><del>Old</del><ins>New</ins></p>', 'text/html').body;
    document.body.append(element);
    await element.updateComplete;
    expect(element.shadowRoot.querySelector('nx-popover') === null).to.equal(true);
    expect(!!element.shadowRoot.querySelector('[role="region"]')).to.equal(true);
    expect(element.shadowRoot.textContent).to.include('Live');
    const event = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).to.equal(false);
  });

  it('keeps both changes and labels in the embedded unified view', async () => {
    element = document.createElement('ew-canvas-compare');
    element.embedded = true;
    element.currentLabel = 'Live';
    element.label = 'Current document';
    element.split = false;
    element.dom = new DOMParser().parseFromString('<p>New</p>', 'text/html').body;
    element.diffDom = new DOMParser().parseFromString('<p><del class="diffdel">Old</del><ins class="diffins">New</ins></p>', 'text/html').body;
    document.body.append(element);
    await element.updateComplete;
    const body = element.shadowRoot.querySelector('.ew-cc-body');
    expect(body.querySelector('del')?.textContent).to.equal('Old');
    expect(body.querySelector('ins')?.textContent).to.equal('New');
    expect([...element.shadowRoot.querySelectorAll('.ew-cc-chip')].map((chip) => chip.textContent)).to.deep.equal(['Live', 'Current document']);
  });

  [true, false].forEach((embedded) => {
    it(`matches labels to change colors in ${embedded ? 'embedded' : 'version-history'} comparison`, async () => {
      element = document.createElement('ew-canvas-compare');
      element.embedded = embedded;
      element.split = true;
      element.currentLabel = 'Live';
      element.label = 'Preview';
      element.diffDom = new DOMParser().parseFromString('<p><del class="diffdel">Old</del><ins class="diffins">New</ins></p>', 'text/html').body;
      element.style.setProperty('--s2-green-200', '#d7f7e1');
      element.style.setProperty('--s2-red-200', '#ffebe8');
      element.style.setProperty('--s2-blue-200', '#e5f0fe');
      document.body.append(element);
      await element.updateComplete;
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(await (await fetch('/blocks/shared/version/ew-canvas-compare.css')).text());
      element.shadowRoot.adoptedStyleSheets = [sheet];
      const color = (selector) => getComputedStyle(
        element.shadowRoot.querySelector(selector),
      ).backgroundColor;
      expect(color('.ew-cc-chip:not(.is-neutral)')).to.equal(color('ins'));
      expect(color('.ew-cc-chip.is-neutral')).to.equal(color('del'));
    });
  });

  it('aligns unchanged table rows when the preceding live content is taller', async () => {
    const { normalizeComparisonHtml } = comparison;
    const { buildCompareDom } = await import('../../../../blocks/shared/version/compare.js');
    const live = `<h1>Journey</h1><p>Unchanged introduction</p><p>${'Older, longer description with a lot more text that spans several lines in the comparison pane. '.repeat(4)}</p><hr><table><tr><td>Cards</td></tr><tr><td>Omnichannel</td></tr><tr><td>Inventory</td></tr><tr><td>Store Ops</td></tr><tr><td>Employee Dev</td></tr></table>`;
    const current = '<h1>Journey</h1><p>Unchanged introduction</p><p>Short description.</p><div class="tableWrapper"><table><tr><td><p>cards</p></td></tr><tr><td><p>Omnichannel</p></td></tr><tr><td><p>Inventory</p></td></tr><tr><td><p>Store Ops</p></td></tr><tr><td><p>Employee Dev</p></td></tr></table></div>';
    const { dom } = await buildCompareDom({
      htmlA: normalizeComparisonHtml(live, page),
      htmlB: normalizeComparisonHtml(current, page),
      closeOnOutsideClick: false,
    });
    element = document.createElement('ew-canvas-compare');
    element.embedded = true;
    element.split = true;
    element.currentLabel = 'Live';
    element.label = 'Current document';
    element.diffDom = dom;
    element.style.cssText = 'width: 760px; height: 320px';
    document.body.append(element);
    await element.updateComplete;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(await (await fetch('/blocks/shared/version/ew-canvas-compare.css')).text());
    element.shadowRoot.adoptedStyleSheets = [sheet];

    const split = element.shadowRoot.querySelector('.ew-cc-split');
    const tables = [...split.querySelectorAll('table')];
    expect(tables).to.have.length(2);
    expect(tables.map((table) => [...table.querySelectorAll('tr')].map((row) => row.textContent.trim())))
      .to.deep.equal([
        ['cards', 'Omnichannel', 'Inventory', 'Store Ops', 'Employee Dev'],
        ['cards', 'Omnichannel', 'Inventory', 'Store Ops', 'Employee Dev'],
      ]);
    expect(tables.map((table) => table.querySelector('tr:nth-child(n+2) ins, tr:nth-child(n+2) del')))
      .to.deep.equal([null, null]);
    expect(Math.abs(tables[0].getBoundingClientRect().top - tables[1].getBoundingClientRect().top))
      .to.be.lessThan(2);
    expect(split.scrollHeight).to.be.greaterThan(split.clientHeight);
    split.scrollTop = 40;
    expect(split.scrollTop).to.equal(40);
    expect(Math.abs(tables[0].getBoundingClientRect().top - tables[1].getBoundingClientRect().top))
      .to.be.lessThan(2);
  });
});

describe('standalone workspace comparison', () => {
  let mountRoot;
  let editor;
  let rail;
  let controller;
  let context;
  let calls;
  let html;
  let saveDocument;
  let saveCalls;
  let serializeCalls;
  let sources;
  let sourceCalls;
  const candidatePath = '/candidate/site/.snapshots/change/folder/page.html';
  const baselinePath = '/baseline/site/folder/page.html';

  function operandText(surface, exclude) {
    const content = surface.diffDom.cloneNode(true);
    content.querySelectorAll(exclude).forEach((node) => node.remove());
    return content.textContent;
  }

  beforeEach(() => {
    expect(comparison.installComparison).to.be.a('function');
    context = { ...page };
    html = '<h1>Current document</h1><p>New author text</p>';
    calls = [];
    saveDocument = async () => ({ ok: true });
    saveCalls = 0;
    serializeCalls = 0;
    sources = new Map([
      [candidatePath, '<h1>Snapshot heading</h1><p>Proposed text</p><img src="./media.png">'],
      [baselinePath, '<h1>Original heading</h1><p>Original text</p><img src="./media.png">'],
    ]);
    sourceCalls = [];
    mountRoot = document.createElement('div');
    editor = document.createElement('textarea');
    editor.value = 'Editor state';
    rail = document.createElement('input');
    rail.value = 'Review note';
    mountRoot.append(editor);
    document.body.append(mountRoot, rail);
    controller = comparison.installComparison({
      mountRoot,
      getContext: () => context,
      getDocument: () => { serializeCalls += 1; return html; },
      saveDocument: () => { saveCalls += 1; return saveDocument(); },
      loadContent: async (partition) => {
        calls.push(partition);
        return { html: `<h1>${partition}</h1><p>${partition} content</p>` };
      },
      loadSource: async (target) => {
        sourceCalls.push(target);
        const content = sources.get(`/${target.org}/${target.site}${target.path}`);
        if (content instanceof Error) throw content;
        if (typeof content !== 'string') throw new Error('Source not found (404).');
        return { html: content };
      },
    });
  });
  afterEach(() => {
    controller?.destroy();
    mountRoot?.remove();
    rail?.remove();
  });

  it('compares current document to live without fetching or updating preview', async () => {
    expect(await controller.open({ candidate: 'document', baseline: 'live' })).to.deep.equal({ ok: true });
    expect(calls).to.deep.equal(['live']);
    const surface = mountRoot.querySelector('ew-comparison');
    await surface.updateComplete;
    const view = surface.shadowRoot.querySelector('ew-canvas-compare');
    await view.updateComplete;
    expect(view.shadowRoot.textContent).to.include('New author text');
    expect(editor.isConnected).to.equal(true);
    expect(editor.inert).to.equal(true);
    expect(rail.inert).to.equal(false);
    rail.focus();
    expect(document.activeElement === rail).to.equal(true);
    controller.close();
    expect(editor.inert).to.equal(false);
    expect(editor.value).to.equal('Editor state');
    expect(rail.value).to.equal('Review note');
  });

  it('compares preview/live without consulting the editor document', async () => {
    html = undefined;
    expect((await controller.open({ candidate: 'preview', baseline: 'live' })).ok).to.equal(true);
    expect(calls).to.have.members(['preview', 'live']);
  });

  it('compares and labels saved sources with their own URL contexts, without saving the editor', async () => {
    html = undefined;
    saveDocument = async () => { throw new Error('Source comparison must not save'); };
    expect(await controller.open({ candidate: candidatePath, baseline: baselinePath }))
      .to.deep.equal({ ok: true });
    expect(sourceCalls).to.deep.equal([
      { org: 'baseline', site: 'site', path: '/folder/page.html' },
      { org: 'candidate', site: 'site', path: '/.snapshots/change/folder/page.html' },
    ]);
    expect(calls).to.deep.equal([]);
    expect(saveCalls).to.equal(0);
    expect(serializeCalls).to.equal(0);
    const surface = mountRoot.querySelector('ew-comparison');
    await surface.updateComplete;
    const view = surface.shadowRoot.querySelector('ew-canvas-compare');
    await view.updateComplete;
    expect(view.currentLabel).to.equal(baselinePath);
    expect(view.label).to.equal(candidatePath);
    expect(view.canWrite).to.equal(false);
    expect(operandText(surface, 'del')).to.include('Proposed text');
    expect(operandText(surface, 'ins')).to.include('Original text');
    expect(surface.diffDom.innerHTML).to.include('https://main--site--baseline.aem.live/folder/media.png');
    expect(surface.diffDom.innerHTML).to.include('https://main--site--candidate.aem.live/.snapshots/change/folder/media.png');
    expect(editor.value).to.equal('Editor state');
    expect(rail.value).to.equal('Review note');
  });

  [
    { candidate: 'document', baseline: baselinePath, partitions: [], saves: 1, serializations: 1 },
    { candidate: 'preview', baseline: baselinePath, partitions: ['preview'], saves: 1, serializations: 0 },
    { candidate: candidatePath, baseline: 'live', partitions: ['live'], saves: 0, serializations: 0 },
  ].forEach(({ candidate, baseline, partitions, saves, serializations }) => {
    it(`supports mixed source/named operands ${candidate} versus ${baseline}`, async () => {
      expect(await controller.open({ candidate, baseline })).to.deep.equal({ ok: true });
      expect(calls).to.deep.equal(partitions);
      expect(sourceCalls).to.have.length(1);
      expect(saveCalls).to.equal(saves);
      expect(serializeCalls).to.equal(serializations);
    });
  });

  it('rereads both sources on refresh and does not mark saved-source comparisons stale on editor changes', async () => {
    await controller.open({ candidate: candidatePath, baseline: baselinePath });
    canvasBus.editorHtmlState.emit('<p>Unsaved editor edit</p>');
    const surface = mountRoot.querySelector('ew-comparison');
    expect(surface.stale).not.to.equal(true);
    sources.set(candidatePath, '<p>Updated snapshot text</p>');
    sources.set(baselinePath, '<p>Updated original text</p>');
    await surface.onRefresh();
    expect(sourceCalls).to.have.length(4);
    const refreshed = mountRoot.querySelector('ew-comparison');
    expect(operandText(refreshed, 'del')).to.include('Updated snapshot text');
    expect(operandText(refreshed, 'ins')).to.include('Updated original text');
    expect(saveCalls).to.equal(0);
  });

  it('shows source permission and missing-document errors instead of treating them as empty baselines', async () => {
    for (const [path, status] of [[baselinePath, 403], [candidatePath, 404]]) {
      sources.set(path, new Error(`Could not load source (${status}).`));
      // eslint-disable-next-line no-await-in-loop
      expect(await controller.open({ candidate: candidatePath, baseline: baselinePath }))
        .to.deep.equal({ ok: false, error: `Could not load source (${status}).` });
      const surface = mountRoot.querySelector('ew-comparison');
      expect(surface.error).to.include(`${status}`);
      expect(surface.missingLive).not.to.equal(true);
      sources.set(path, '<p>Readable source</p>');
    }
    expect(saveCalls).to.equal(0);
  });

  it('rejects invalid source paths in either operand before reading content or saving', async () => {
    for (const path of ['/org/site', '/org/site/../page', '/org/site/%2e%2e/page', '/org/site/page?x=1', '/org/site/a b']) {
      // eslint-disable-next-line no-await-in-loop
      expect(await controller.open({ candidate: path, baseline: baselinePath }))
        .to.deep.equal({ ok: false, error: 'invalid-comparison' });
      // eslint-disable-next-line no-await-in-loop
      expect(await controller.open({ candidate: candidatePath, baseline: path }))
        .to.deep.equal({ ok: false, error: 'invalid-comparison' });
    }
    expect(sourceCalls).to.deep.equal([]);
    expect(saveCalls).to.equal(0);
    expect(mountRoot.querySelector('ew-comparison')).to.equal(null);
  });

  it('discards delayed source comparisons when the host page changes', async () => {
    controller.destroy();
    let started;
    let complete;
    const loading = new Promise((resolve) => { started = resolve; });
    const pendingSource = new Promise((resolve) => { complete = resolve; });
    controller = comparison.installComparison({
      mountRoot,
      getContext: () => context,
      loadSource: () => { started(); return pendingSource; },
    });
    const pending = controller.open({ candidate: candidatePath, baseline: baselinePath });
    await loading;
    context = { ...page, path: 'next' };
    controller.contextChanged();
    complete({ html: '<p>Old source response</p>' });
    expect(await pending).to.deep.equal({ ok: false, error: 'stale-context' });
    expect(mountRoot.querySelector('ew-comparison')).to.equal(null);
    expect(editor.inert).to.equal(false);
  });

  ['document', 'preview'].forEach((candidate) => {
    it(`awaits the host save before serializing or loading ${candidate} comparison`, async () => {
      let complete;
      const saving = new Promise((resolve) => { complete = resolve; });
      saveDocument = () => saving;
      const pending = controller.open({ candidate, baseline: 'live' });
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      const duringSave = { saveCalls, serializeCalls, calls: [...calls] };
      html = '<p>Edits received while saving</p>';
      complete({ ok: true });
      expect(await pending).to.deep.equal({ ok: true });
      expect(duringSave).to.deep.equal({ saveCalls: 1, serializeCalls: 0, calls: [] });
      expect(calls).to.deep.equal(candidate === 'document' ? ['live'] : ['live', 'preview']);
      expect(serializeCalls).to.equal(candidate === 'document' ? 1 : 0);
      const surface = mountRoot.querySelector('ew-comparison');
      expect(surface.diffDom.textContent).to.include(candidate === 'document'
        ? 'Edits received while saving' : 'preview content');
    });

    it(`opens ${candidate} comparison when the host cannot write the document`, async () => {
      saveDocument = async () => ({ ok: false, error: 'not-writable' });
      expect(await controller.open({ candidate, baseline: 'live' })).to.deep.equal({ ok: true });
      expect(saveCalls).to.equal(1);
      expect(calls).to.deep.equal(candidate === 'document' ? ['live'] : ['live', 'preview']);
      expect(mountRoot.querySelector('ew-comparison').error).to.equal(undefined);
    });

    ['no-document', 'stale-context', 'Save transport failed'].forEach((error) => {
      [false, true].forEach((reject) => {
        it(`shows ${reject ? 'rejected' : 'returned'} ${error} without reading ${candidate} content`, async () => {
          saveDocument = async () => {
            if (reject) throw new Error(error);
            return { ok: false, error };
          };
          expect(await controller.open({ candidate, baseline: 'live' }))
            .to.deep.equal({ ok: false, error });
          expect(saveCalls).to.equal(1);
          expect(serializeCalls).to.equal(0);
          expect(calls).to.deep.equal([]);
          const surface = mountRoot.querySelector('ew-comparison');
          await surface.updateComplete;
          expect(surface.shadowRoot.textContent).to.include(error);
          expect(surface.loading).to.equal(false);
          expect(surface.diffDom).to.equal(undefined);
        });
      });
    });

    it(`does not interpret a rejected not-writable error as permission to open ${candidate}`, async () => {
      saveDocument = async () => { throw new Error('not-writable'); };
      expect(await controller.open({ candidate, baseline: 'live' }))
        .to.deep.equal({ ok: false, error: 'not-writable' });
      expect(calls).to.deep.equal([]);
      expect(serializeCalls).to.equal(0);
      const surface = mountRoot.querySelector('ew-comparison');
      await surface.updateComplete;
      expect(surface.shadowRoot.textContent).to.include('not-writable');
    });

    ['close', 'navigation', 'silent context change', 'replacement'].forEach((change) => {
      it(`discards stale ${candidate} work after ${change} during save`, async () => {
        let complete;
        const saving = new Promise((resolve) => { complete = resolve; });
        saveDocument = () => saving;
        const pending = controller.open({ candidate, baseline: 'live' });
        await new Promise((resolve) => { setTimeout(resolve, 20); });
        const duringSave = { saveCalls, serializeCalls, calls: [...calls] };
        if (change === 'close') controller.close();
        else if (change === 'replacement') {
          saveDocument = async () => ({ ok: true });
          await controller.open({ candidate, baseline: 'live' });
        } else {
          context = { ...page, path: 'next' };
          if (change === 'navigation') controller.contextChanged();
        }
        const beforeCompletion = { serializeCalls, calls: [...calls] };
        const surface = mountRoot.querySelector('ew-comparison');
        const diffDom = surface?.diffDom;
        complete({ ok: true });
        expect(await pending).to.deep.equal({ ok: false, error: 'stale-context' });
        expect(duringSave).to.deep.equal({ saveCalls: 1, serializeCalls: 0, calls: [] });
        expect({ serializeCalls, calls }).to.deep.equal(beforeCompletion);
        expect(mountRoot.querySelector('ew-comparison')).to.equal(surface);
        expect(surface?.diffDom).to.equal(diffDom);
        if (change === 'close' || change === 'navigation') expect(editor.inert).to.equal(false);
      });
    });
  });

  it('does not load content when an installed host save has no result', async () => {
    saveDocument = async () => undefined;
    expect((await controller.open({ candidate: 'document', baseline: 'live' })).ok).to.equal(false);
    expect(calls).to.deep.equal([]);
    expect(serializeCalls).to.equal(0);
    const surface = mountRoot.querySelector('ew-comparison');
    await surface.updateComplete;
    expect(surface.error).to.be.a('string').and.not.equal('');
    expect(surface.shadowRoot.textContent).to.include(surface.error);
  });

  it('switches between split and unified diffs without losing changes', async () => {
    await controller.open({ candidate: 'document', baseline: 'live' });
    const surface = mountRoot.querySelector('ew-comparison');
    await surface.updateComplete;
    const view = surface.shadowRoot.querySelector('ew-canvas-compare');
    await view.updateComplete;
    const diff = surface.diffDom.innerHTML;
    for (const split of [false, true, false]) {
      view.shadowRoot.querySelector('button[aria-pressed]').click();
      // eslint-disable-next-line no-await-in-loop
      await surface.updateComplete;
      // eslint-disable-next-line no-await-in-loop
      await view.updateComplete;
      expect(view.split).to.equal(split);
      expect(view.shadowRoot.querySelector('button[aria-pressed]').getAttribute('aria-pressed')).to.equal(String(split));
      const body = view.shadowRoot.querySelector(split ? '.ew-cc-split' : '.ew-cc-body');
      expect(body.querySelectorAll('ins').length).to.be.greaterThan(0);
      expect(body.querySelectorAll('del').length).to.be.greaterThan(0);
      expect(surface.diffDom.innerHTML).to.equal(diff);
    }
  });

  ['document', 'preview'].forEach((candidate) => {
    it(`shows only the comparison timestamp for ${candidate}`, async () => {
      await controller.open({ candidate, baseline: 'live' });
      const surface = mountRoot.querySelector('ew-comparison');
      await surface.updateComplete;
      expect(surface.shadowRoot.querySelector('.status').textContent.trim()).to.equal(`Compared at ${surface.loadedAt}.`);
    });
  });

  it('rejects arbitrary inputs and stale plugin page contexts', async () => {
    expect((await controller.open({ candidate: 'url', baseline: 'live' })).ok).to.equal(false);
    const result = await new Promise((resolve) => {
      canvasBus.comparisonRequest.emit({
        action: 'openComparison',
        details: { candidate: 'document', baseline: 'live' },
        context: { ...page, path: 'another-page' },
        resolve,
      });
    });
    expect(result).to.deep.equal({ ok: false, error: 'stale-context' });
    expect(calls).to.have.length(0);
  });

  it('closes and discards a delayed response when page context changes', async () => {
    controller.destroy();
    let complete;
    let started;
    const loading = new Promise((resolve) => { started = resolve; });
    controller = comparison.installComparison({
      mountRoot,
      getContext: () => context,
      getDocument: () => html,
      loadContent: () => new Promise((resolve) => {
        complete = resolve;
        started();
      }),
    });
    const pending = controller.open({ candidate: 'document', baseline: 'live' });
    await loading;
    context = { ...page, path: 'next' };
    controller.contextChanged();
    complete({ html: '<p>Old page response</p>' });
    expect((await pending).ok).to.equal(false);
    expect(mountRoot.querySelector('ew-comparison') === null).to.equal(true);
    expect(editor.inert).to.equal(false);
  });

  it('marks an open document comparison stale after editor changes', async () => {
    await controller.open({ candidate: 'document', baseline: 'live' });
    canvasBus.editorHtmlState.emit('<p>Later edit</p>');
    const surface = mountRoot.querySelector('ew-comparison');
    await surface.updateComplete;
    expect(surface.shadowRoot.textContent).to.include('changed');
  });

  it('broadcasts when a comparison is shown and when it closes, but not while it refreshes', async () => {
    const states = [];
    const unsubscribe = canvasBus.comparisonState.subscribe((state) => states.push(state));
    try {
      controller.close();
      await controller.open({ candidate: 'document', baseline: 'live' });
      await controller.open({ candidate: 'document', baseline: 'live' });
      controller.close();
      controller.close();
    } finally {
      unsubscribe();
    }
    expect(states).to.deep.equal([{ open: true }, { open: true }, { open: false }]);
  });

  it('broadcasts a close when the page changes under an open comparison', async () => {
    await controller.open({ candidate: 'preview', baseline: 'live' });
    const states = [];
    const unsubscribe = canvasBus.comparisonState.subscribe((state) => states.push(state));
    try {
      context = { ...page, path: 'next' };
      controller.contextChanged();
    } finally {
      unsubscribe();
    }
    expect(states).to.deep.equal([{ open: false }]);
  });

  it('preserves the separately acknowledged save handshake without opening comparison', async () => {
    const result = await new Promise((resolve) => {
      canvasBus.comparisonRequest.emit({ action: 'saveDocument', context: page, resolve });
    });
    expect(result).to.deep.equal({ ok: true });
    expect(saveCalls).to.equal(1);
    expect(calls).to.have.length(0);
    expect(mountRoot.querySelector('ew-comparison')).to.equal(null);
  });
});

describe('comparison content normalization', () => {
  it('loads HTML source through the authenticated shared API with cache busting and optional HTML suffix', async () => {
    const requests = [];
    const api = {
      source: {
        get: async (args) => {
          requests.push(args);
          return new Response('<main><p>Saved HTML</p></main>');
        },
      },
    };
    for (const path of ['/.snapshots/change/page.html', '/.snapshots/change/page']) {
      // eslint-disable-next-line no-await-in-loop
      expect(await comparison.readSourceContent({ org: 'example', site: 'site', path }, { api }))
        .to.deep.equal({ html: '<p>Saved HTML</p>' });
    }
    expect(requests).to.deep.equal(Array(2).fill({ org: 'example', site: 'site', path: '/.snapshots/change/page.html', cachebust: true }));
    api.source.get = async () => new Response('', { status: 404 });
    let error;
    try {
      await comparison.readSourceContent({ ...page, path: '/missing.html' }, { api });
    } catch (caught) { error = caught; }
    expect(error?.message).to.include('/missing.html (404)');
  });

  it('converts source blocks into document tables so block changes are compared', async () => {
    const { buildCompareDom, docToHtml } = await import('../../../../blocks/shared/version/compare.js');
    const block = (name) => `<body><main><div><div class="${name}"><div><div><p>Card title</p></div></div></div><p>After</p></div></main></body>`;
    const sourceApi = (html) => ({ source: { get: async () => new Response(html) } });
    const read = async (html) => {
      const result = await comparison.readSourceContent(page, { api: sourceApi(html) });
      return result.html;
    };
    const diff = async (a, b) => (await buildCompareDom({
      htmlA: comparison.normalizeComparisonHtml(a, page),
      htmlB: comparison.normalizeComparisonHtml(b, page),
      closeOnOutsideClick: false,
    })).dom;

    const source = await read(block('cards dark'));
    expect(source).to.include('<table');
    expect(source).to.include('cards (dark)');

    const { aem2doc, getSchema, yDocToProsemirror } = await import('da-parser');
    const { Y } = await import('da-y-wrapper');
    const ydoc = new Y.Doc();
    aem2doc(block('cards dark'), ydoc);
    const schema = getSchema();
    const documentHtml = docToHtml({ state: { schema, doc: yDocToProsemirror(schema, ydoc) } });
    expect((await diff(source, documentHtml)).querySelector('ins, del')).to.equal(null);

    const renamed = await diff(source, await read(block('columns')));
    expect(renamed.querySelector('del')?.textContent).to.include('cards');
    expect(renamed.querySelector('ins')?.textContent).to.include('columns');
  });

  it('keeps top-level separators when serializing document blocks', async () => {
    const { stripEmptyTopLevelBlocks } = await import('../../../../blocks/shared/version/compare.js');
    const root = new DOMParser().parseFromString('<hr><p> </p><p>Content</p>', 'text/html').body;
    stripEmptyTopLevelBlocks(root);
    expect(root.innerHTML).to.equal('<hr><p>Content</p>');
  });

  it('normalizes editor wrappers and strips executable markup and attributes', () => {
    expect(comparison.normalizeComparisonHtml).to.be.a('function');
    const html = comparison.normalizeComparisonHtml('<div class="tableWrapper"><table><tr><td><p>A</p></td></tr></table></div><img src="javascript:bad" onerror="bad()"><script>bad()</script>', page);
    expect(html).not.to.match(/script|onerror|javascript:|tableWrapper/);
    expect(html).to.include('<table>');
  });

  it('leaves out content the publish pipeline ignores, such as the upstream side of a merge', () => {
    const html = comparison.normalizeComparisonHtml(
      '<da-diff-deleted data-mdast="ignore" contenteditable="false"><p>Upstream text</p></da-diff-deleted>'
      + '<p da-diff-added="">Local text</p>'
      + '<da-diff-deleted data-mdast="ignore" contenteditable="false"><table><tr><td><p>Upstream block</p></td></tr></table></da-diff-deleted>',
      page,
    );
    expect(html).to.include('<p>Local text</p>');
    expect(html).not.to.include('Upstream');
  });

  it('collapses single-paragraph table cells so editor rows match live rows', () => {
    const editorCell = comparison.normalizeComparisonHtml('<div class="tableWrapper"><table><tbody><tr><td><p>columns</p></td></tr><tr><td><p>Omnichannel</p></td></tr></tbody></table></div>', page);
    const liveCell = comparison.normalizeComparisonHtml('<table><tbody><tr><td>columns</td></tr><tr><td>Omnichannel</td></tr></tbody></table>', page);
    expect(editorCell).to.include('<td>Omnichannel</td>');
    expect(editorCell).to.equal(liveCell);
    // Multi-paragraph and non-paragraph cells are left untouched
    const multi = comparison.normalizeComparisonHtml('<table><tbody><tr><td><p>A</p><p>B</p></td><td><ul><li>C</li></ul></td></tr></tbody></table>', page);
    expect(multi).to.include('<td><p>A</p><p>B</p></td>');
    expect(multi).to.include('<td><ul><li>C</li></ul></td>');
  });

  it('matches editor list items with live list items', async () => {
    const { buildCompareDom } = await import('../../../../blocks/shared/version/compare.js');
    // Live markdown renders item text directly, with line breaks between the items
    const live = '<ul>\n<li><strong>4.8/5</strong> from reviews</li>\n<li>Returns</li>\n</ul>\n<ol>\n<li>First</li>\n</ol>';
    const editor = '<ul><li><p><strong>4.8/5</strong> from reviews</p></li><li><p>Returns</p></li></ul><ol><li><p>First</p></li></ol>';
    expect(comparison.normalizeComparisonHtml(editor, page)).to.include('<li><strong>4.8/5</strong> from reviews</li>');
    const { dom } = await buildCompareDom({
      htmlA: comparison.normalizeComparisonHtml(live, page),
      htmlB: comparison.normalizeComparisonHtml(editor, page),
      closeOnOutsideClick: false,
    });
    expect(dom.querySelectorAll('ins, del').length).to.equal(0);
    // Multi-paragraph items and items with nested lists are left untouched
    const multi = comparison.normalizeComparisonHtml('<ul><li><p>A</p><p>B</p></li><li><p>C</p><ul><li>D</li></ul></li></ul>', page);
    expect(multi).to.include('<li><p>A</p><p>B</p></li>');
    expect(multi).to.include('<li><p>C</p><ul><li>D</li></ul></li>');
  });

  it('matches editor block names and site URLs in text with live', async () => {
    const { buildCompareDom } = await import('../../../../blocks/shared/version/compare.js');
    // Live markdown title-cases block names and the markdown converter turns .aem.page into
    // .aem.live everywhere; the editor keeps the class names and the text as authored
    const live = '<p><a href="https://main--site--example.aem.page/other">https://main--site--example.aem.live/other</a></p><table><tbody><tr><td>Cards (tiles large)</td></tr><tr><td>Card one</td></tr></tbody></table><table><tbody><tr><td colspan="2">Section Metadata</td></tr><tr><td>Style</td><td>See https://main--site--example.aem.live/style</td></tr></tbody></table>';
    const editor = '<p><a href="https://main--site--example.aem.page/other">https://main--site--example.aem.page/other</a></p><div class="tableWrapper"><table><tbody><tr><td><p>cards (tiles-large)</p></td></tr><tr><td><p>Card one</p></td></tr></tbody></table></div><div class="tableWrapper"><table><tbody><tr><td colspan="2"><p>section-metadata</p></td></tr><tr><td><p>Style</p></td><td><p>See https://main--site--example.hlx.page/style</p></td></tr></tbody></table></div>';
    const normalized = comparison.normalizeComparisonHtml(editor, page);
    expect(normalized).to.include('<td>cards (tiles-large)</td>');
    expect(normalized).to.include('<td>Card one</td>');
    expect(normalized).to.include('<td colspan="2">section-metadata</td>');
    const { dom } = await buildCompareDom({
      htmlA: comparison.normalizeComparisonHtml(live, page),
      htmlB: normalized,
      closeOnOutsideClick: false,
    });
    expect(dom.querySelectorAll('ins, del').length).to.equal(0);
    // A renamed block still shows as changed
    const renamed = await buildCompareDom({
      htmlA: comparison.normalizeComparisonHtml('<table><tbody><tr><td>Cards</td></tr></tbody></table>', page),
      htmlB: comparison.normalizeComparisonHtml('<table><tbody><tr><td><p>columns</p></td></tr></tbody></table>', page),
      closeOnOutsideClick: false,
    });
    expect(renamed.dom.querySelector('del')?.textContent).to.include('cards');
    expect(renamed.dom.querySelector('ins')?.textContent).to.include('columns');
  });

  it('reads an editor block name the way saving does', async () => {
    const { buildCompareDom } = await import('../../../../blocks/shared/version/compare.js');
    // Saving keeps only the first text of the name row as the block's class
    const live = '<table><tbody><tr><td>Cards</td></tr><tr><td>Card one</td></tr></tbody></table>';
    const editor = '<div class="tableWrapper"><table><tbody><tr><td><p><strong>Cards</strong></p><p>tiles</p></td></tr><tr><td><p>Card one</p></td></tr></tbody></table></div>';
    const { dom } = await buildCompareDom({
      htmlA: comparison.normalizeComparisonHtml(live, page),
      htmlB: comparison.normalizeComparisonHtml(editor, page),
      closeOnOutsideClick: false,
    });
    expect(dom.querySelectorAll('ins, del').length).to.equal(0);
  });

  it('loads delivered markdown using the shared API and treats only live 404 as an empty baseline', async () => {
    expect(comparison.readDeliveredContent).to.be.a('function');
    const calls = [];
    const api = {
      aem: {
        getPublish: async (args) => { calls.push(args); return new Response('', { status: 404 }); },
        getPreview: async () => new Response('', { status: 403 }),
      },
    };
    expect(await comparison.readDeliveredContent('live', { ...page, path: 'page.html' }, { api })).to.deep.equal({ html: '', missing: true });
    expect(calls[0].path).to.equal('/page.md');
    let error;
    try {
      await comparison.readDeliveredContent('preview', page, { api });
    } catch (e) { error = e; }
    expect(error?.message).to.include('403');
  });
});
