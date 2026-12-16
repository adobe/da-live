import { expect } from '@esm-bundle/chai';
import { setNx } from '../../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

describe('ew-link-picker', () => {
  let schema;
  let getHeadingTree;
  let el;

  before(async () => {
    ({ getSchema: schema } = await import('da-parser'));
    schema = schema();
    ({ getHeadingTree } = await import('../../../../../blocks/canvas/ew-link-picker/ew-link-picker.js'));
  });

  afterEach(() => { el?.remove(); });

  const h = (level, text) => schema.nodes.heading
    .create({ level }, text ? schema.text(text) : null);
  const docOf = (...nodes) => schema.nodes.doc.create(null, nodes);
  const outline = (items) => items.map(({ level, id, children }) => (
    children.length ? [level, id, outline(children)] : [level, id]));

  it('nests headings by level with pipeline anchor ids', () => {
    const doc = docOf(
      h(1, 'Intro'),
      h(2, 'Setup'),
      h(3, '1. Install'),
      h(2, 'Setup'),
      h(2, ''),
      h(1, 'Next'),
      h(3, 'Deep'),
    );
    expect(outline(getHeadingTree(doc))).to.deep.equal([
      [1, 'intro', [[2, 'setup', [[3, 'install']]], [2, 'setup-1']]],
      [1, 'next', [[3, 'deep']]],
    ]);
  });

  async function mount(doc, href) {
    el = document.createElement('ew-link-picker');
    const picked = [];
    el.doc = doc;
    el.href = href;
    el.onPick = (url) => picked.push(url);
    document.body.append(el);
    await el.updateComplete;
    return picked;
  }

  async function showHeadings() {
    el.shadowRoot.querySelector('nx-segmented-btn')
      .dispatchEvent(new CustomEvent('change', { detail: { value: 'headings' } }));
    await el.updateComplete;
  }

  it('shows the page tree first and picks a heading as an anchor link', async () => {
    const picked = await mount(docOf(h(2, 'Getting started'), h(3, 'Install')));
    expect(el.shadowRoot.querySelector('ew-file-explorer').onPick).to.equal(el.onPick);
    await showHeadings();
    expect(el.shadowRoot.querySelector('ew-file-explorer')).to.be.null;
    const buttons = [...el.shadowRoot.querySelectorAll('.heading')];
    expect(buttons.map((b) => b.textContent.replace(/\s+/g, ' ').trim()))
      .to.deep.equal(['H2 Getting started', 'H3 Install']);
    expect(el.shadowRoot.querySelector('.label').textContent)
      .to.equal('Pick a heading from the current page:');
    buttons[1].click();
    expect(picked).to.deep.equal(['#install']);
  });

  it('opens on the linked heading for a #anchor link', async () => {
    await mount(docOf(h(2, 'Getting started'), h(3, 'Install')), '#install');
    const selected = el.shadowRoot.querySelector('.heading.selected');
    expect(selected.textContent).to.include('Install');
    expect(selected.getAttribute('aria-current')).to.equal('true');
    expect(el.shadowRoot.activeElement).to.equal(selected);
    expect(el.shadowRoot.querySelectorAll('.heading.selected')).to.have.length(1);
  });

  it('passes a page link on to the tree', async () => {
    await mount(docOf(h(2, 'A')), '/docs/page');
    expect(el.shadowRoot.querySelector('ew-file-explorer').pickTarget).to.equal('/docs/page');
    expect(el.shadowRoot.querySelector('.headings')).to.be.null;
  });

  it('says so when the page has no headings', async () => {
    await mount(docOf(schema.nodes.paragraph.create(null, schema.text('x'))));
    await showHeadings();
    expect(el.shadowRoot.querySelector('.notice').textContent).to.equal('This page has no headings.');
  });
});
