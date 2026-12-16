import { expect } from '@esm-bundle/chai';
import { EditorState, NodeSelection, TextSelection } from 'da-y-wrapper';
import { getSchema } from 'da-parser';
import {
  applyLink,
  getLinkInfoInSelection,
  selectionHasLink,
  canComment,
  requestComment,
} from '../../../../../blocks/canvas/editor-utils/command-helpers.js';
import { setCommentsController } from '../../../../../blocks/canvas/editor-utils/comments-bridge.js';
import { setNx } from '../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

const schema = getSchema();

function stateWithLink({ href = 'https://example.com', text = 'hello', cursorPos = 3 } = {}) {
  const linkMark = schema.marks.link.create({ href });
  const textNode = schema.text(text, [linkMark]);
  const para = schema.nodes.paragraph.create(null, textNode);
  const doc = schema.nodes.doc.create(null, para);
  const sel = TextSelection.create(doc, cursorPos);
  return EditorState.create({ schema, doc, selection: sel });
}

function stateWithPlainText({ cursorPos = 3 } = {}) {
  const textNode = schema.text('hello');
  const para = schema.nodes.paragraph.create(null, textNode);
  const doc = schema.nodes.doc.create(null, para);
  const sel = TextSelection.create(doc, cursorPos);
  return EditorState.create({ schema, doc, selection: sel });
}

describe('getLinkInfoInSelection — empty selection inside link', () => {
  it('returns link info when cursor is in the middle of a link', () => {
    const state = stateWithLink({ href: 'https://example.com', text: 'hello', cursorPos: 3 });
    const info = getLinkInfoInSelection(state);
    expect(info).to.not.be.null;
    expect(info.href).to.equal('https://example.com');
    expect(info.text).to.equal('hello');
  });

  it('returns link info when cursor is at the start of a link (pos 1)', () => {
    const state = stateWithLink({ href: 'https://start.com', text: 'hello', cursorPos: 1 });
    const info = getLinkInfoInSelection(state);
    expect(info).to.not.be.null;
    expect(info.href).to.equal('https://start.com');
  });

  it('returns null when cursor is on plain text (no link)', () => {
    const state = stateWithPlainText({ cursorPos: 3 });
    const info = getLinkInfoInSelection(state);
    expect(info).to.be.null;
  });

  it('selectionHasLink returns true for empty selection inside a link', () => {
    const state = stateWithLink({ cursorPos: 2 });
    expect(selectionHasLink(state)).to.be.true;
  });

  it('selectionHasLink returns false for empty selection outside a link', () => {
    const state = stateWithPlainText({ cursorPos: 2 });
    expect(selectionHasLink(state)).to.be.false;
  });

  it('returns null when cursor is immediately after the link', () => {
    // "hello" has 5 chars, paragraph opens at pos 0, text occupies [1,6), pos 6 is outside
    const state = stateWithLink({ text: 'hello', cursorPos: 6 });
    expect(getLinkInfoInSelection(state)).to.be.null;
  });
});

describe('canComment', () => {
  function stateWithRange(from, to) {
    const para = schema.nodes.paragraph.create(null, schema.text('hello world'));
    const doc = schema.nodes.doc.create(null, para);
    return EditorState.create({ schema, doc, selection: TextSelection.create(doc, from, to) });
  }

  it('is false for an empty (collapsed) selection', () => {
    expect(canComment(stateWithRange(3, 3))).to.equal(false);
  });

  it('is true for a non-empty text selection', () => {
    expect(canComment(stateWithRange(1, 6))).to.equal(true);
  });

  it('is false when comments are disabled for the document', () => {
    setCommentsController({ available: false });
    try {
      expect(canComment(stateWithRange(1, 6))).to.equal(false);
    } finally {
      setCommentsController(null);
    }
  });
});

describe('requestComment', () => {
  afterEach(() => setCommentsController(null));

  it('does not start a comment or open the panel when comments are disabled', async () => {
    let composed = 0;
    let opened = 0;
    const onOpen = () => { opened += 1; };
    document.addEventListener('nx-panel-open', onOpen);
    setCommentsController({ available: false, requestCompose() { composed += 1; } });
    await requestComment();
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    document.removeEventListener('nx-panel-open', onOpen);
    expect(composed).to.equal(0);
    expect(opened).to.equal(0);
  });
});

describe('applyLink - title', () => {
  function viewFrom(state) {
    const view = { state };
    view.dispatch = (tr) => { view.state = view.state.apply(tr); };
    return view;
  }

  function stateWithSelection(from, to) {
    const para = schema.nodes.paragraph.create(null, schema.text('hello'));
    const doc = schema.nodes.doc.create(null, para);
    return EditorState.create({ schema, doc, selection: TextSelection.create(doc, from, to) });
  }

  function linkMarkOf(state) {
    let mark = null;
    state.doc.descendants((node) => {
      const m = schema.marks.link.isInSet(node.marks);
      if (m) mark = m;
    });
    return mark;
  }

  it('writes a trimmed title onto the link mark', () => {
    const view = viewFrom(stateWithSelection(1, 6));
    applyLink(view, { href: 'https://x.com', text: 'hello', title: '  Tip  ' });
    const mark = linkMarkOf(view.state);
    expect(mark.attrs.href).to.equal('https://x.com');
    expect(mark.attrs.title).to.equal('Tip');
  });

  it('writes null title when the title is empty', () => {
    const view = viewFrom(stateWithSelection(1, 6));
    applyLink(view, { href: 'https://x.com', text: 'hello', title: '' });
    expect(linkMarkOf(view.state).attrs.title).to.equal(null);
  });

  it('writes null title when the title is omitted (backward compatible)', () => {
    const view = viewFrom(stateWithSelection(1, 6));
    applyLink(view, { href: 'https://x.com', text: 'hello' });
    expect(linkMarkOf(view.state).attrs.title).to.equal(null);
  });

  it('writes and clears the title on a selected image', () => {
    const image = schema.nodes.image.create({ src: '/x.png', href: 'https://old.com' });
    const para = schema.nodes.paragraph.create(null, image);
    const doc = schema.nodes.doc.create(null, para);
    const state = EditorState.create({
      schema,
      doc,
      selection: NodeSelection.create(doc, 1),
    });
    const view = viewFrom(state);

    applyLink(view, { href: 'https://x.com', title: '  Tip  ' });
    expect(view.state.selection.node.attrs.title).to.equal('Tip');

    applyLink(view, { href: 'https://x.com', title: '' });
    expect(view.state.selection.node.attrs.title).to.equal(null);
  });
});
