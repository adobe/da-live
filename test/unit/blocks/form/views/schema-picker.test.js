import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { sendKeys } from '@web/test-runner-commands';
import '../../../setup-nx.js';
import '../../../../../blocks/form/views/schema-picker.js';

const SCHEMA_EDITOR_HREF = 'https://da.live/app/schema-editor#/adobe/demo';

const SCHEMAS = {
  demo: { title: 'Demo' },
  'product-card': { title: 'Product Card', description: 'A teaser for one product' },
  article: { title: 'Article' },
};

const mounted = [];

afterEach(() => {
  while (mounted.length) mounted.pop().remove();
  sinon.restore();
});

async function mountPicker(props = {}) {
  const el = document.createElement('ew-form-schema-picker');
  Object.assign(el, { schemas: SCHEMAS, schemaEditorHref: SCHEMA_EDITOR_HREF, ...props });
  document.body.append(el);
  mounted.push(el);
  await el.updateComplete;
  return el;
}

const $ = (el, selector) => el.shadowRoot.querySelector(selector);

const optionIds = (el) => [...el.shadowRoot.querySelectorAll('.ew-form-schema-option')]
  .map((option) => option.dataset.id);

const createButton = (el) => $(el, '.ew-form-schema-create');

const text = (node) => node.textContent.replace(/\s+/g, ' ').trim();

async function search(el, value) {
  const field = $(el, 'nx-search');
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  await el.updateComplete;
}

async function select(el, id) {
  $(el, `[data-id="${id}"]`).click();
  await el.updateComplete;
}

const keydown = (target, key) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true }));

describe('ew-form-schema-picker', () => {
  it('lists the schemas by title and file name under a search field', async () => {
    const el = await mountPicker();
    expect(text($(el, '.ew-form-schema-heading'))).to.equal('Choose a schema');
    const field = $(el, '.ew-form-schema-search-row nx-search');
    expect(field.getAttribute('variant')).to.equal('field');
    expect(field.getAttribute('label')).to.equal('Search schemas');
    const count = $(el, '.ew-form-schema-count');
    expect(text(count)).to.equal('3 schemas');
    expect(count.classList.contains('ew-form-visually-hidden')).to.be.true;
    expect(optionIds(el)).to.deep.equal(['article', 'demo', 'product-card']);
    expect($(el, 'fieldset legend').textContent).to.equal('Schemas');
    const card = $(el, '[data-id="product-card"]');
    expect(text(card.querySelector('.ew-form-schema-option-title'))).to.equal('Product Card');
    expect(text(card.querySelector('.ew-form-schema-id'))).to.equal('product-card');
    expect(card.textContent).to.not.include('A teaser for one product');
    expect(text($(el, '.ew-form-schema-selection'))).to.equal('Select a schema to continue.');
    expect(createButton(el).disabled).to.be.true;
  });

  it('adds the file name to the selection only for schemas that share a title', async () => {
    const el = await mountPicker({
      schemas: {
        'article-campaign': { title: 'Article' },
        article: { title: 'article' },
        event: { title: 'Event' },
      },
    });
    expect(optionIds(el)).to.deep.equal(['article', 'article-campaign', 'event']);
    await select(el, 'article-campaign');
    expect(text($(el, '.ew-form-schema-selection'))).to.equal('Selected: Article article-campaign');
    await select(el, 'event');
    expect(text($(el, '.ew-form-schema-selection'))).to.equal('Selected: Event');
  });

  it('filters schemas by title and file name, and counts the results', async () => {
    const el = await mountPicker();
    await search(el, 'ARTI');
    expect(optionIds(el)).to.deep.equal(['article']);
    expect(text($(el, '.ew-form-schema-count'))).to.equal('1 of 3 schemas');
    await search(el, 'product-');
    expect(optionIds(el)).to.deep.equal(['product-card']);
    await search(el, 'teaser');
    expect(optionIds(el)).to.deep.equal([]);
    await search(el, '');
    expect(text($(el, '.ew-form-schema-count'))).to.equal('3 schemas');
  });

  it('counts a single schema in the singular', async () => {
    const el = await mountPicker({ schemas: { demo: SCHEMAS.demo } });
    expect(text($(el, '.ew-form-schema-count'))).to.equal('1 schema');
  });

  it('links to the schema editor in a new tab', async () => {
    const el = await mountPicker();
    const hint = $(el, '.ew-form-schema-hint');
    const link = hint.querySelector('a');
    expect(hint.previousElementSibling.classList.contains('ew-form-schema-footer')).to.be.true;
    expect(text(hint)).to.equal('To create a new schema, open Schema Editor (opens in a new tab).');
    expect(link.href).to.equal(SCHEMA_EDITOR_HREF);
    expect(link.target).to.equal('_blank');
    expect(link.relList.contains('noopener')).to.be.true;
    expect(link.relList.contains('noreferrer')).to.be.true;
  });

  it('orders titles naturally', async () => {
    const el = await mountPicker({
      schemas: {
        schema10: { title: 'article 10' },
        schema2: { title: 'Article 2' },
        alpha: { title: 'Zulu' },
      },
    });
    expect(optionIds(el)).to.deep.equal(['schema2', 'schema10', 'alpha']);
  });

  it('uses editor typography instead of inheriting the surrounding page size', async () => {
    const el = await mountPicker();
    el.style.fontSize = '32px';
    const size = (selector) => getComputedStyle($(el, selector)).fontSize;
    expect(size('.ew-form-schema-heading')).to.equal('18px');
    expect(size('.ew-form-schema-option-title')).to.equal('14px');
    expect(size('.ew-form-schema-option .ew-form-schema-id')).to.equal('12px');
  });

  it('keeps long schema names inside a narrow picker', async () => {
    const id = 'a-very-long-schema-file-name'.repeat(5);
    const title = 'A very long schema title '.repeat(5);
    const el = await mountPicker({ schemas: { [id]: { title }, [`${id}-2`]: { title } } });
    el.style.width = '280px';
    for (const option of el.shadowRoot.querySelectorAll('.ew-form-schema-option')) {
      expect(option.scrollWidth).to.be.at.most(option.clientWidth);
      expect(option.getBoundingClientRect().height).to.equal(56);
    }
    const footer = $(el, '.ew-form-schema-footer');
    await select(el, id);
    expect(footer.scrollWidth).to.be.at.most(footer.clientWidth);
  });

  it('gives every row the same height', async () => {
    const el = await mountPicker();
    const heights = [...el.shadowRoot.querySelectorAll('.ew-form-schema-option')]
      .map((option) => option.getBoundingClientRect().height);
    expect(heights).to.deep.equal([56, 56, 56]);
  });

  it('scrolls only the list when the schemas do not fit, keeping Create visible', async () => {
    const pane = document.createElement('div');
    pane.style.cssText = 'display: flex; height: 400px;';
    document.body.append(pane);
    mounted.push(pane);
    const el = document.createElement('ew-form-schema-picker');
    el.schemas = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [
      `schema-${index}`, { title: `Schema ${index}` },
    ]));
    pane.append(el);
    await el.updateComplete;
    const results = $(el, '.ew-form-schema-results');
    const paneBox = pane.getBoundingClientRect();
    expect(el.getBoundingClientRect().bottom).to.be.at.most(paneBox.bottom);
    expect(results.scrollHeight).to.be.greaterThan(results.clientHeight);
    const hint = $(el, '.ew-form-schema-hint').getBoundingClientRect();
    expect(hint.bottom).to.be.at.most(paneBox.bottom);
    const createTop = createButton(el).getBoundingClientRect().top;
    results.scrollTop = 500;
    expect(results.scrollTop).to.be.greaterThan(0);
    expect(createButton(el).getBoundingClientRect().top).to.equal(createTop);
  });

  it('keeps the footer in place while the search narrows the list', async () => {
    const el = await mountPicker();
    const footerTop = () => $(el, '.ew-form-schema-footer').getBoundingClientRect().top;
    const before = footerTop();
    await search(el, 'zzz');
    expect(footerTop()).to.equal(before);
    await search(el, 'product');
    expect(footerTop()).to.equal(before);
  });

  it('marks the selected row and reports it on Create', async () => {
    const el = await mountPicker();
    const onApply = sinon.spy();
    el.addEventListener('schema-apply', onApply);
    await select(el, 'article');
    const option = $(el, '[data-id="article"]');
    expect(option.querySelector('input').checked).to.be.true;
    expect(text($(el, '.ew-form-schema-selection'))).to.equal('Selected: Article');
    createButton(el).click();
    expect(onApply.calledOnce).to.be.true;
    const [event] = onApply.firstCall.args;
    expect(event.detail).to.deep.equal({ id: 'article' });
    expect(event.bubbles && event.composed).to.be.true;
  });

  it('keeps the selection usable while it is filtered out', async () => {
    const el = await mountPicker();
    const onApply = sinon.spy();
    el.addEventListener('schema-apply', onApply);
    const selection = () => text($(el, '.ew-form-schema-selection'));
    await select(el, 'article');
    await search(el, 'product');
    expect(createButton(el).disabled).to.be.false;
    expect(selection()).to.equal('Selected: Article Not in current results.');
    await search(el, '');
    expect(selection()).to.equal('Selected: Article');
    await search(el, 'no results');
    createButton(el).click();
    expect(onApply.firstCall.args[0].detail.id).to.equal('article');
  });

  it('uses native single selection with the arrow keys without creating', async () => {
    const el = await mountPicker();
    const onApply = sinon.spy();
    el.addEventListener('schema-apply', onApply);
    const focused = () => el.shadowRoot.activeElement?.value;
    keydown($(el, 'nx-search'), 'ArrowDown');
    expect(focused()).to.equal('article');
    await sendKeys({ press: 'ArrowDown' });
    await el.updateComplete;
    expect(focused()).to.equal('demo');
    await sendKeys({ press: 'ArrowDown' });
    await el.updateComplete;
    expect(focused()).to.equal('product-card');
    const checked = el.shadowRoot.querySelectorAll('input:checked');
    expect(checked).to.have.lengthOf(1);
    expect(checked[0].value).to.equal('product-card');
    expect(onApply.called).to.be.false;
    expect(text($(el, '.ew-form-schema-selection'))).to.equal('Selected: Product Card');
    keydown($(el, 'nx-search'), 'ArrowDown');
    expect(focused()).to.equal('product-card');
  });

  it('clears an empty search and returns focus to the search field', async () => {
    const el = await mountPicker();
    await search(el, 'nothing like this');
    expect($(el, '.ew-form-schema-list')).to.not.exist;
    expect(text($(el, '.ew-form-schema-count'))).to.equal('0 of 3 schemas');
    const empty = $(el, '.ew-form-schema-empty');
    expect(text(empty)).to.contain('No schemas match your search.');
    const focus = sinon.spy($(el, 'nx-search'), 'focus');
    empty.querySelector('.ew-form-schema-clear').click();
    await el.updateComplete;
    expect(optionIds(el)).to.deep.equal(['article', 'demo', 'product-card']);
    expect(focus.calledOnce).to.be.true;
  });

  it('drops a selection whose schema is gone', async () => {
    const el = await mountPicker();
    await select(el, 'article');
    el.schemas = { demo: SCHEMAS.demo };
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('input:checked')).to.not.exist;
    expect(createButton(el).disabled).to.be.true;
  });
});
