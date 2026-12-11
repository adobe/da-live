import { expect } from '@esm-bundle/chai';
import '../../../../setup-nx.js';
import { Y, yDocToProsemirror, yUndo } from 'da-y-wrapper';
import { aem2doc, getSchema } from 'da-parser';
import { initDaMetadata } from '../../../../../../blocks/edit/utils/helpers.js';
import { getDiffClass } from '../../../../../../blocks/edit/prose/diff/diff-utils.js';
import { showGlobalDialog, hideGlobalDialog } from '../../../../../../blocks/edit/prose/diff/diff-global-dialog.js';
import {
  applyResolution,
  finishMerge,
  getFinishState,
  hasSyncState,
  loadDiffEngine,
  resolveAndFinish,
} from '../../../../../../blocks/edit/prose/diff/diff-engine.js';
import { createTestEditor, destroyEditor } from '../test-helpers.js';

const waitFor = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const PAGE = `<body><header></header><main><div>
<da-diff-deleted><h2>Hello</h2></da-diff-deleted><h2 da-diff-added="">Welcome</h2>
<p>Middle</p>
<da-diff-deleted><p>One</p><p>Two</p></da-diff-deleted>
<ul><li>Keep</li><li><da-diff-deleted>Gone</da-diff-deleted></li></ul>
</div></main><footer></footer></body>`;

const isLocNode = (node) => ['diff_deleted', 'diff_added'].includes(node?.type?.name);

function markers(view) {
  const found = [];
  view.state.doc.descendants((node, pos) => {
    if (isLocNode(node)) {
      found.push({ node, pos });
      return false;
    }
    return true;
  });
  return found;
}

const hashOf = (engine, html) => engine.reviewHash(new DOMParser().parseFromString(html, 'text/html').body.firstElementChild);

describe('classic editor resolve with the da-merge bundle', () => {
  let editor;
  let engine;
  let container;

  const metadata = () => editor.ydoc.getMap('daMetadata');
  const stored = (key) => (metadata().get(key) || '').split(',').filter(Boolean);

  function nodeView(entry) {
    const name = entry.node.type.name === 'diff_deleted' ? 'da-diff-deleted' : 'da-diff-added';
    const NodeView = getDiffClass(name, getSchema, () => {}, { isUpstream: name === 'da-diff-deleted' });
    return new NodeView(entry.node, editor.view, () => entry.pos);
  }

  before(async () => {
    engine = await loadDiffEngine();
  });

  beforeEach(async () => {
    const ydoc = new Y.Doc();
    aem2doc(PAGE, ydoc);
    editor = await createTestEditor({ doc: yDocToProsemirror(getSchema(), ydoc), ydoc });
    container = document.createElement('div');
    container.className = 'da-prose-mirror';
    editor.view.dom.replaceWith(container);
    container.append(editor.view.dom);
    initDaMetadata(ydoc.getMap('daMetadata'));
    await waitFor(10);
  });

  afterEach(() => {
    hideGlobalDialog();
    container.remove();
    destroyEditor(editor);
  });

  it('keeps the local side of a pair and records both hashes', async () => {
    await nodeView(markers(editor.view)[0]).handleKeepAdded();
    const { textContent } = editor.view.state.doc;
    expect(textContent).to.include('Welcome');
    expect(textContent).to.not.include('Hello');
    expect(markers(editor.view)).to.have.length(2);
    expect(stored('acceptedHashes')).to.deep.equal([hashOf(engine, '<h2>Welcome</h2>')]);
    expect(stored('rejectedHashes')).to.deep.equal([hashOf(engine, '<h2>Hello</h2>')]);
  });

  it('drops a single marker with every unit hashed and its list item removed', async () => {
    const [, , multi, item] = markers(editor.view);
    await nodeView(item).handleDeleteSingleNode();
    await nodeView(multi).handleDeleteSingleNode();
    const { doc } = editor.view.state;
    expect(doc.textContent).to.not.include('Gone');
    expect(doc.textContent).to.not.include('One');
    expect(doc.textContent).to.include('Keep');
    expect(stored('rejectedHashes')).to.have.members([
      hashOf(engine, '<li>Gone</li>'),
      hashOf(engine, '<p>One</p>'),
      hashOf(engine, '<p>Two</p>'),
    ]);
  });

  it('keeps all upstream from the global dialog', async () => {
    showGlobalDialog(editor.view, new Set([editor.view]));
    container.querySelector('.da-diff-btn.is-upstream .confirm-btn').click();
    await waitFor(10);
    expect(markers(editor.view)).to.have.length(0);
    expect(editor.view.state.doc.textContent).to.include('Hello');
    expect(stored('rejectedHashes')).to.deep.equal([hashOf(engine, '<h2>Welcome</h2>')]);
    expect(container.querySelector('.da-regional-edits-overlay')).to.equal(null);
  });

  it('undoes a resolve and its recorded hashes in one step', async () => {
    await nodeView(markers(editor.view)[0]).handleKeepBoth();
    expect(stored('acceptedHashes')).to.have.length(2);
    expect(yUndo(editor.view.state)).to.equal(true);
    expect(markers(editor.view)).to.have.length(4);
    expect(metadata().get('acceptedHashes')).to.equal(undefined);
    expect(metadata().get('rejectedHashes')).to.equal(undefined);
  });
});

describe('finish merge with the da-merge bundle', () => {
  const SYNC_STATE = '1|/org/site/page.html|v2,v1|316884cf42fb;#g1;df4895ef2fd9;#g2|g1=37fb48bca8de@1>2bf89ad4091d;g2=efe074647046@1>b5fe185d54a7';
  const SYNCED = `<body><header></header><main><div>
<da-diff-deleted data-mdast="ignore" data-diff-group="g1" data-diff-side="source" data-diff-kind="changed" data-diff-reason="both-changed"><p>Alpha upstream</p></da-diff-deleted><p da-diff-added="" data-diff-group="g1" data-diff-side="local" data-diff-kind="changed">Alpha local</p>
<p>Bravo</p>
<da-diff-deleted data-mdast="ignore" data-diff-group="g2" data-diff-side="source" data-diff-kind="changed" data-diff-reason="both-changed"><p>Charlie upstream</p></da-diff-deleted><p da-diff-added="" data-diff-group="g2" data-diff-side="local" data-diff-kind="changed">Charlie local</p>
</div></main><div class="da-metadata"><div><div>syncstate</div><div>${SYNC_STATE.replaceAll('>', '&gt;')}</div></div></div><footer></footer></body>`;

  let editor;
  let engine;
  const metadata = () => editor.ydoc.getMap('daMetadata');
  const pending = () => Object.keys(engine.parseSyncState(metadata().get('syncstate')).pending);

  before(async () => {
    engine = await loadDiffEngine();
  });

  beforeEach(async () => {
    const ydoc = new Y.Doc();
    aem2doc(SYNCED, ydoc);
    editor = await createTestEditor({ doc: yDocToProsemirror(getSchema(), ydoc), ydoc });
    initDaMetadata(ydoc.getMap('daMetadata'));
  });

  afterEach(() => destroyEditor(editor));

  const resolveBoth = () => {
    applyResolution(editor.view, 'resolve', { groupId: 'g1', choice: engine.CHOICE.mine });
    applyResolution(editor.view, 'resolve', { groupId: 'g2', choice: engine.CHOICE.source });
  };

  it('records no review hashes on a page with a sync state', () => {
    resolveBoth();
    expect(metadata().get('acceptedHashes')).to.equal(undefined);
    expect(metadata().get('rejectedHashes')).to.equal(undefined);
    expect(metadata().get('syncstate')).to.equal(SYNC_STATE);
  });

  it('is ready to finish only once no pending group has markers', () => {
    expect(hasSyncState(editor.view.state)).to.equal(true);
    expect(getFinishState(editor.view.state)).to.equal(null);
    applyResolution(editor.view, 'resolve', { groupId: 'g1', choice: engine.CHOICE.mine });
    expect(getFinishState(editor.view.state)).to.equal(null);
    applyResolution(editor.view, 'resolve', { groupId: 'g2', choice: engine.CHOICE.source });
    expect(getFinishState(editor.view.state)).to.deep.equal({ value: SYNC_STATE, pending: ['g1', 'g2'] });
  });

  it('commits the review in one transaction and undoes it in one step', () => {
    resolveBoth();
    let transactions = 0;
    const count = () => { transactions += 1; };
    editor.ydoc.on('afterTransaction', count);
    expect(finishMerge(editor.view)).to.deep.equal({ committed: ['g1', 'g2'], pending: [] });
    editor.ydoc.off('afterTransaction', count);
    expect(transactions).to.equal(1);
    expect(pending()).to.deep.equal([]);
    expect(getFinishState(editor.view.state)).to.equal(null);
    const { textContent } = editor.view.state.doc;
    expect(yUndo(editor.view.state)).to.equal(true);
    expect(pending()).to.deep.equal(['g1', 'g2']);
    expect(editor.view.state.doc.textContent).to.equal(textContent);
  });

  it('reports groups whose neighbors changed as still pending', () => {
    resolveBoth();
    let bravo;
    editor.view.state.doc.descendants((node, pos) => {
      if (node.type.name === 'paragraph' && node.textContent === 'Bravo') bravo = pos;
      return bravo === undefined;
    });
    editor.view.dispatch(editor.view.state.tr.insertText(' edited', bravo + 6));
    const result = finishMerge(editor.view);
    expect(result.committed).to.deep.equal([]);
    expect(result.pending.map(({ group, reason }) => [group, reason])).to.deep.equal([
      ['g1', engine.COMMIT_REASON.neighborChanged],
      ['g2', engine.COMMIT_REASON.neighborChanged],
    ]);
    expect(pending()).to.deep.equal(['g1', 'g2']);
  });

  it('finishes the merge in the classic editor when the last group is resolved', () => {
    resolveAndFinish(editor.view, 'resolve', { groupId: 'g1', choice: engine.CHOICE.mine });
    expect(pending()).to.deep.equal(['g1', 'g2']);
    resolveAndFinish(editor.view, 'resolve', { groupId: 'g2', choice: engine.CHOICE.source });
    expect(pending()).to.deep.equal([]);
    expect(getFinishState(editor.view.state)).to.equal(null);
  });
});

describe('finish merge on a page with rolloutbase too', () => {
  const ROLLOUT_BASE = '/org/site/page.html|316884cf42fb,2bf89ad4091d,df4895ef2fd9,b5fe185d54a7';
  const STATE = '1|/org/site/page.html|v2,v1|316884cf42fb;#g1;df4895ef2fd9;#g2|g1=37fb48bca8de@1>2bf89ad4091d;g2=efe074647046@1>b5fe185d54a7';

  let editor;
  let engine;
  let syncState;
  const metadata = () => editor.ydoc.getMap('daMetadata');
  const stored = (key) => (metadata().get(key) || '').split(',').filter(Boolean);
  const parsed = () => engine.parseSyncState(metadata().get('syncstate'));

  before(async () => {
    engine = await loadDiffEngine();
    syncState = `${STATE}|${engine.getDiffHash(ROLLOUT_BASE)}`;
  });

  beforeEach(async () => {
    const page = `<body><header></header><main><div>
<da-diff-deleted data-mdast="ignore" data-diff-group="g1" data-diff-side="source" data-diff-kind="changed" data-diff-reason="both-changed"><p>Alpha upstream</p></da-diff-deleted><p da-diff-added="" data-diff-group="g1" data-diff-side="local" data-diff-kind="changed">Alpha local</p>
<p>Bravo</p>
<da-diff-deleted data-mdast="ignore" data-diff-group="g2" data-diff-side="source" data-diff-kind="changed" data-diff-reason="both-changed"><p>Charlie upstream</p></da-diff-deleted><p da-diff-added="" data-diff-group="g2" data-diff-side="local" data-diff-kind="changed">Charlie local</p>
</div></main><div class="da-metadata"><div><div>syncstate</div><div>${syncState.replaceAll('>', '&gt;')}</div></div><div><div>rolloutbase</div><div>${ROLLOUT_BASE}</div></div></div><footer></footer></body>`;
    const ydoc = new Y.Doc();
    aem2doc(page, ydoc);
    editor = await createTestEditor({ doc: yDocToProsemirror(getSchema(), ydoc), ydoc });
    initDaMetadata(ydoc.getMap('daMetadata'));
  });

  afterEach(() => destroyEditor(editor));

  it('records review hashes on resolve and still finishes the merge', () => {
    resolveAndFinish(editor.view, 'resolve', { groupId: 'g1', choice: engine.CHOICE.mine });
    expect(stored('acceptedHashes')).to.deep.equal([hashOf(engine, '<p>Alpha local</p>')]);
    expect(stored('rejectedHashes')).to.deep.equal([hashOf(engine, '<p>Alpha upstream</p>')]);
    expect(Object.keys(parsed().pending)).to.deep.equal(['g1', 'g2']);
    resolveAndFinish(editor.view, 'resolve', { groupId: 'g2', choice: engine.CHOICE.source });
    expect(stored('acceptedHashes')).to.have.members([
      hashOf(engine, '<p>Alpha local</p>'),
      hashOf(engine, '<p>Charlie upstream</p>'),
    ]);
    expect(Object.keys(parsed().pending)).to.deep.equal([]);
    expect(parsed().rolloutBaseHash).to.equal(engine.getDiffHash(ROLLOUT_BASE));
    expect(metadata().get('rolloutbase')).to.equal(ROLLOUT_BASE);
    expect(getFinishState(editor.view.state)).to.equal(null);
  });

  it('offers no finish once an app that knows only rolloutbase wrote the page', () => {
    applyResolution(editor.view, 'resolve', { groupId: 'g1', choice: engine.CHOICE.mine });
    applyResolution(editor.view, 'resolve', { groupId: 'g2', choice: engine.CHOICE.source });
    expect(getFinishState(editor.view.state)).to.deep.equal({ value: syncState, pending: ['g1', 'g2'] });
    metadata().set('rolloutbase', `${ROLLOUT_BASE},aaaaaaaaaaaa`);
    expect(getFinishState(editor.view.state)).to.equal(null);
    metadata().delete('rolloutbase');
    expect(getFinishState(editor.view.state)).to.equal(null);
  });
});
