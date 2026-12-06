import { expect } from '@esm-bundle/chai';
import { EditorState, EditorView, columnResizing } from 'da-y-wrapper';
import { getSchema } from 'da-parser';
import { setNx } from '../../../../../scripts/utils.js';
import { getDiffClass } from '../../../../../blocks/edit/prose/diff/diff-utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { getInstrumentedHTML, parseSections } = await import('../../../../../blocks/canvas/editor-utils/editor-utils.js');
const { createReviewNodeViews, createReviewPlugin } = await import('../../../../../blocks/canvas/editor-utils/diff-review-view.js');
const { loadDiffEngine } = await import('../../../../../blocks/edit/prose/diff/diff-engine.js');

const schema = getSchema();
const para = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const deleted = (text) => ({ type: 'diff_deleted', content: [para(text)] });
const added = (text) => ({ type: 'diff_added', content: [para(text)] });
const cell = (text) => ({ type: 'table_cell', content: [para(text)] });
const row = (text) => ({ type: 'table_row', content: [cell(text)] });
const block = (name, text) => ({ type: 'table', content: [row(name), row(text)] });
const addedBlock = (name, text) => ({ type: 'diff_added', content: [block(name, text)] });
const deletedBlock = (name, text) => ({ type: 'diff_deleted', content: [block(name, text)] });

function makeDiffView(content) {
  const doc = schema.nodeFromJSON({ type: 'doc', content });
  const dom = document.createElement('div');
  document.body.appendChild(dom);
  const view = new EditorView(dom, {
    state: EditorState.create({ schema, doc, plugins: [columnResizing()] }),
    nodeViews: {
      diff_added(node, v, getPos) {
        const View = getDiffClass('da-diff-added', () => schema, () => {}, { isUpstream: false });
        return new View(node, v, getPos);
      },
      diff_deleted(node, v, getPos) {
        const View = getDiffClass('da-diff-deleted', () => schema, () => {}, { isUpstream: true });
        return new View(node, v, getPos);
      },
    },
  });
  const cleanup = () => {
    view.destroy();
    dom.remove();
  };
  return { view, cleanup };
}

const outlineOf = (view) => parseSections(getInstrumentedHTML(view)).flatMap((s) => s.items);

describe('getInstrumentedHTML with merge conflicts', () => {
  it('lists conflicts as default content with the local text, not as blocks', () => {
    const { view, cleanup } = makeDiffView([
      para('intro'),
      deleted('first upstream'), added('first local'),
      deleted('second upstream'), added('second local'),
    ]);
    try {
      const items = outlineOf(view);
      expect(items.filter((i) => i.type === 'block')).to.deep.equal([]);
      const text = items.map((i) => i.innerText).join(' ');
      expect(text).to.include('first local');
      expect(text).to.include('second local');
      expect(text).to.not.include('upstream');
      expect(text).to.not.include('Local');
    } finally {
      cleanup();
    }
  });

  it('lists a lone conflict node as default content', () => {
    const { view, cleanup } = makeDiffView([para('intro'), added('only local')]);
    try {
      const items = outlineOf(view);
      expect(items.filter((i) => i.type === 'block')).to.deep.equal([]);
      expect(items.map((i) => i.innerText).join(' ')).to.include('only local');
    } finally {
      cleanup();
    }
  });

  it('renders a block inside a lone conflict node as that block', () => {
    const { view, cleanup } = makeDiffView([
      block('hero (small)', 'shared headline'),
      addedBlock('hero (small)', 'local headline'),
    ]);
    try {
      const html = getInstrumentedHTML(view);
      expect(html).to.not.include('block-marker');
      expect(html).to.not.include('<table');
      const blocks = html.match(/<div class="hero small"[^>]*>/g) || [];
      expect(blocks).to.have.length(2);
      expect(blocks[1]).to.match(/data-block-index="\d+"/);
      expect(html).to.include('local headline');
    } finally {
      cleanup();
    }
  });

  it('renders the local block of a conflict pair as that block', () => {
    const { view, cleanup } = makeDiffView([
      para('intro'),
      deletedBlock('hero (small)', 'upstream headline'),
      addedBlock('hero (small)', 'local headline'),
    ]);
    try {
      const html = getInstrumentedHTML(view);
      expect(html).to.not.include('block-marker');
      expect(html).to.not.include('<table');
      expect(html.match(/<div class="hero small"[^>]*>/g) || []).to.have.length(1);
      expect(html).to.include('local headline');
      expect(html).to.not.include('upstream headline');
    } finally {
      cleanup();
    }
  });
});

describe('getInstrumentedHTML with grouped merge conflicts', () => {
  const g = (type, side, kind, content) => ({
    type,
    attrs: { diffGroup: 'g1', diffSide: side, diffKind: kind, diffReason: 'both-changed' },
    content,
  });
  const base = (text) => ({ type: 'diff_base', attrs: { diffGroup: 'g1' }, content: [para(text)] });

  before(() => loadDiffEngine());

  function makeGroupedView(content) {
    const doc = schema.nodeFromJSON({ type: 'doc', content });
    const dom = document.createElement('div');
    document.body.appendChild(dom);
    const fallback = {
      diff_added(node, v, getPos) {
        const View = getDiffClass('da-diff-added', () => schema, () => {}, { isUpstream: false });
        return new View(node, v, getPos);
      },
      diff_deleted(node, v, getPos) {
        const View = getDiffClass('da-diff-deleted', () => schema, () => {}, { isUpstream: true });
        return new View(node, v, getPos);
      },
    };
    const view = new EditorView(dom, {
      state: EditorState.create({ schema, doc, plugins: [columnResizing(), createReviewPlugin()] }),
      nodeViews: createReviewNodeViews(fallback),
    });
    const cleanup = () => {
      view.destroy();
      dom.remove();
    };
    return { view, cleanup };
  }

  it('keeps only the local side of a group and drops the card and the base', () => {
    const { view, cleanup } = makeGroupedView([
      para('intro'),
      base('original text'),
      g('diff_deleted', 'source', 'changed', [para('upstream text')]),
      g('diff_added', 'local', 'changed', [para('local text')]),
    ]);
    try {
      const html = getInstrumentedHTML(view);
      expect(html).to.include('local text');
      expect(html).to.not.include('upstream text');
      expect(html).to.not.include('original text');
      expect(html).to.not.include('Preserve Local');
      expect(html).to.not.include('diff-group');
    } finally {
      cleanup();
    }
  });

  it('renders the local block of a group as that block', () => {
    const { view, cleanup } = makeGroupedView([
      para('intro'),
      g('diff_deleted', 'source', 'changed', [block('hero (small)', 'upstream headline')]),
      g('diff_added', 'local', 'changed', [block('hero (small)', 'local headline')]),
    ]);
    try {
      const html = getInstrumentedHTML(view);
      expect(html).to.not.include('<table');
      expect(html.match(/<div class="hero small"[^>]*>/g) || []).to.have.length(1);
      expect(html).to.include('local headline');
      expect(html).to.not.include('upstream headline');
    } finally {
      cleanup();
    }
  });

  it('serializes a group whose sides sit in separate list items', () => {
    const li = (...content) => ({ type: 'list_item', content });
    const { view, cleanup } = makeGroupedView([
      para('intro'),
      {
        type: 'bullet_list',
        content: [
          li(g('diff_deleted', 'source', 'changed', [para('upstream item')])),
          li(g('diff_added', 'local', 'changed', [para('local item')])),
        ],
      },
    ]);
    try {
      const html = getInstrumentedHTML(view);
      expect(html).to.include('local item');
      expect(html).to.not.include('upstream item');
      expect((html.match(/<li/g) || [])).to.have.length(1);
    } finally {
      cleanup();
    }
  });

  it('keeps one list item per local member of a group', () => {
    const li = (...content) => ({ type: 'list_item', content });
    const member = (id, type, side, text) => ({
      type,
      attrs: { diffGroup: id, diffSide: side, diffKind: 'changed', diffReason: 'both-changed' },
      content: [para(text)],
    });
    const { view, cleanup } = makeGroupedView([
      {
        type: 'ordered_list',
        content: [
          li(para('One')),
          li(para('Two')),
          li(member('g1', 'diff_deleted', 'source', 'S3')),
          li(member('g1', 'diff_added', 'local', 'L3')),
          li(member('g1', 'diff_deleted', 'source', 'S4')),
          li(member('g1', 'diff_added', 'local', 'L4')),
        ],
      },
    ]);
    try {
      const html = getInstrumentedHTML(view);
      expect(html).to.include('L3');
      expect(html).to.include('L4');
      expect(html).to.not.include('S3');
      expect(html).to.not.include('S4');
      expect((html.match(/<li/g) || [])).to.have.length(4);
    } finally {
      cleanup();
    }
  });

  it('keeps each local member at its own place when members sit in different containers', () => {
    const li = (...content) => ({ type: 'list_item', content });
    const member = (type, side, text) => ({
      type,
      attrs: { diffGroup: 'g1', diffSide: side, diffKind: 'changed', diffReason: 'both-changed' },
      content: [para(text)],
    });
    const { view, cleanup } = makeGroupedView([
      {
        type: 'ordered_list',
        content: [li(para('One')), li(member('diff_deleted', 'source', 'S2'))],
      },
      para('between'),
      member('diff_added', 'local', 'L2'),
    ]);
    try {
      const html = getInstrumentedHTML(view);
      expect(html).to.not.include('S2');
      expect(html.indexOf('between')).to.be.below(html.indexOf('L2'));
      expect((html.match(/<li/g) || [])).to.have.length(1);
    } finally {
      cleanup();
    }
  });

  it('drops lists left empty when a source-only marker was their only content', () => {
    const marker = (type, side, id, text) => ({
      type,
      attrs: { diffGroup: id, diffSide: side, diffKind: 'removed', diffReason: 'source-removed' },
      content: [para(text)],
    });
    const li = (...content) => ({ type: 'list_item', content });
    const { view, cleanup } = makeGroupedView([
      para('Keep'),
      {
        type: 'bullet_list',
        content: [li(marker('diff_deleted', 'source', 'g1', 'Gone'), {
          type: 'bullet_list',
          content: [li(marker('diff_deleted', 'source', 'g2', 'Also gone'))],
        })],
      },
    ]);
    try {
      const html = getInstrumentedHTML(view);
      expect(html).to.include('Keep');
      expect(html).to.not.include('<ul');
      expect(html).to.not.include('<li');
    } finally {
      cleanup();
    }
  });

  it('wraps list items of a section-level local marker in a list', () => {
    const { view, cleanup } = makeGroupedView([
      para('Lead'),
      {
        type: 'diff_added',
        attrs: { diffGroup: 'g1', diffSide: 'local', diffKind: 'changed', diffReason: 'both-changed' },
        content: [
          { type: 'list_item', content: [para('Loose one')] },
          { type: 'list_item', content: [para('Loose two')] },
        ],
      },
    ]);
    try {
      const html = getInstrumentedHTML(view);
      expect(html).to.match(/<ul>\s*<li>[\s\S]*Loose one[\s\S]*Loose two[\s\S]*<\/ul>/);
      expect((html.match(/<ul/g) || [])).to.have.length(1);
    } finally {
      cleanup();
    }
  });

  it('drops a source-only group', () => {
    const { view, cleanup } = makeGroupedView([
      para('intro'),
      g('diff_deleted', 'source', 'added', [para('new upstream text')]),
    ]);
    try {
      const html = getInstrumentedHTML(view);
      expect(html).to.include('intro');
      expect(html).to.not.include('new upstream text');
      expect(html).to.not.include('Accept Upstream');
    } finally {
      cleanup();
    }
  });
});
