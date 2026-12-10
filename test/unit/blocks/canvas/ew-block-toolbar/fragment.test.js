import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { EditorState, NodeSelection } from 'da-y-wrapper';
import { getSchema } from 'da-parser';
import { setNx } from '../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

const { getFragmentHref } = await import('../../../../../blocks/canvas/editor-utils/blocks.js');
const { fragmentPath } = await import('../../../../../blocks/canvas/ew-block-toolbar/ew-block-toolbar.js');
const { resolveNodeSelectPos } = await import('../../../../../blocks/canvas/ew-editor-wysiwyg/utils/handlers.js');
const { selectedNodePayload } = await import('../../../../../blocks/canvas/ew-editor-doc/utils/selection.js');
const { selectedBlockDescriptor } = await import('../../../../../blocks/canvas/editor-utils/selection-toolbar.js');
const { canvasBus } = await import('../../../../../blocks/canvas/utils/canvas-bus.js');

const schema = getSchema();
const link = (href, text = 'fragment link') => schema.text(text, [schema.marks.link.create({ href })]);
const para = (...content) => schema.nodes.paragraph.create(null, content);
const cell = (content) => schema.nodes.table_cell.create(null, para(content));
const table = (name, body) => schema.nodes.table.create(null, [
  schema.nodes.table_row.create(null, [cell(schema.text(name))]),
  schema.nodes.table_row.create(null, [cell(body)]),
]);

function stateWith(node) {
  const doc = schema.nodes.doc.create(null, [para(schema.text('intro')), node]);
  const pos = doc.firstChild.nodeSize;
  const selection = NodeSelection.create(doc, pos);
  return { doc, pos, state: EditorState.create({ doc, selection }) };
}

describe('getFragmentHref', () => {
  it('reads the link of a fragment block', () => {
    expect(getFragmentHref(table('fragment', link('/fragments/promo')))).to.equal('/fragments/promo');
  });

  it('falls back to the text of a fragment block without a link', () => {
    expect(getFragmentHref(table('Fragment', schema.text('/fragments/promo')))).to.equal('/fragments/promo');
  });

  it('reads a paragraph holding a fragment link', () => {
    expect(getFragmentHref(para(link('/fragments/promo')))).to.equal('/fragments/promo');
  });

  it('ignores other blocks and paragraphs', () => {
    expect(getFragmentHref(table('cards', link('/fragments/promo')))).to.equal(null);
    expect(getFragmentHref(para(link('/about')))).to.equal(null);
    expect(getFragmentHref(para(schema.text('plain')))).to.equal(null);
    expect(getFragmentHref(null)).to.equal(null);
  });
});

describe('fragmentPath', () => {
  const site = { org: 'adobe', site: 'bacom' };

  it('keeps relative paths', () => {
    expect(fragmentPath({ href: '/fragments/promo', ...site })).to.equal('/fragments/promo');
  });

  it('strips the host and extension of same-site links', () => {
    expect(fragmentPath({ href: 'https://main--bacom--adobe.aem.live/fragments/promo.html', ...site }))
      .to.equal('/fragments/promo');
  });

  it('returns null for another site or without a site', () => {
    expect(fragmentPath({ href: 'https://www.example.com/fragments/promo', ...site })).to.equal(null);
    expect(fragmentPath({ href: '/fragments/promo', org: 'adobe' })).to.equal(null);
  });
});

describe('fragment link paragraph selection', () => {
  it('resolves an iframe table anchor to a fragment paragraph', () => {
    const { doc, pos } = stateWith(para(link('/fragments/promo')));
    expect(resolveNodeSelectPos({ anchorType: 'table', proseIndex: pos + 1 }, doc)).to.equal(pos);
  });

  it('does not resolve a table anchor to an ordinary paragraph', () => {
    const { doc, pos } = stateWith(para(schema.text('plain')));
    expect(resolveNodeSelectPos({ anchorType: 'table', proseIndex: pos + 1 }, doc)).to.equal(null);
  });

  it('echoes a selected fragment paragraph back as a table anchor', () => {
    const { state, pos } = stateWith(para(link('/fragments/promo')));
    expect(selectedNodePayload({ state })).to.deep.equal({ anchorType: 'table', proseIndex: pos + 1 });
  });

  it('describes a selected fragment paragraph as a fragment block', () => {
    const { state } = stateWith(para(link('/fragments/promo')));
    expect(selectedBlockDescriptor(state)).to.deep.equal({ name: 'fragment', variant: '' });
  });
});

describe('ew-block-toolbar fragment actions', () => {
  let toolbar;

  async function showFor(node, { org = 'adobe', site = 'bacom' } = {}) {
    toolbar = document.createElement('ew-block-toolbar');
    toolbar.view = { state: stateWith(node).state, editable: true };
    toolbar.org = org;
    toolbar.site = site;
    document.body.append(toolbar);
    toolbar.show('fragment');
    await toolbar.updateComplete;
  }

  const button = (cls) => toolbar.shadowRoot.querySelector(cls);

  afterEach(() => {
    toolbar.remove();
    sinon.restore();
  });

  it('shows the fragment path and turns Edit into Edit fragment', async () => {
    await showFor(table('fragment', link('/fragments/promo')));
    expect(button('.fragment-path').textContent.trim()).to.equal('/fragments/promo');
    expect(button('.block-edit').getAttribute('aria-label')).to.equal('Edit fragment /fragments/promo');
  });

  it('offers Edit fragment for a fragment link paragraph', async () => {
    await showFor(para(link('/fragments/promo')));
    expect(button('.block-edit').getAttribute('aria-label')).to.equal('Edit fragment /fragments/promo');
  });

  it('keeps the block editor for a fragment block on another site', async () => {
    await showFor(table('fragment', link('https://www.example.com/fragments/promo')));
    expect(button('.fragment-path')).to.equal(null);
    expect(button('.block-edit').getAttribute('aria-label')).to.equal('Edit block');
  });

  it('has no Edit button for a link paragraph to another site', async () => {
    await showFor(para(link('https://www.example.com/fragments/promo')));
    expect(button('.block-edit')).to.equal(null);
  });

  it('opens the fragment in a new tab instead of the block editor and re-renders on return', async () => {
    const open = sinon.stub(window, 'open');
    const rerenders = [];
    const blockEdits = [];
    const unsubscribe = canvasBus.wysiwygRerenderRequest.subscribe(() => rerenders.push(1));
    const unsubscribeEdit = canvasBus.blockEditRequest.subscribe((d) => blockEdits.push(d));
    try {
      await showFor(table('fragment', link('/fragments/promo')));
      button('.block-edit').click();
      expect(blockEdits).to.deep.equal([]);
      const { origin, pathname, search } = window.location;
      expect(open.calledOnceWith(`${origin}${pathname}${search}#/adobe/bacom/fragments/promo`, '_blank')).to.equal(true);
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('focus'));
      expect(rerenders).to.have.length(1);
    } finally {
      unsubscribe();
      unsubscribeEdit();
    }
  });
});
