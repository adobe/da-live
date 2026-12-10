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

function track(node) {
  mounted.push(node);
  return node;
}

async function mountPicker(props = {}) {
  const el = document.createElement('ew-form-schema-picker');
  Object.assign(el, { schemas: SCHEMAS, schemaEditorHref: SCHEMA_EDITOR_HREF, ...props });
  document.body.append(track(el));
  await el.updateComplete;
  return el;
}

function createHeaderTarget() {
  const target = document.createElement('div');
  document.body.prepend(track(target));
  return target;
}

const optionIds = (el) => [...el.shadowRoot.querySelectorAll('.ew-form-schema-option')]
  .map((option) => option.dataset.id);

/** The element the toolbar renders into: the header, or the picker itself. */
const toolbarRoot = (el) => el.headerTarget ?? el.shadowRoot;

const continueButton = (el) => toolbarRoot(el).querySelector('.ew-form-schema-start');

async function search(el, value) {
  const field = toolbarRoot(el).querySelector('nx-search');
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  await el.updateComplete;
}

const keydown = (target, key) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true }));

describe('ew-form-schema-picker', () => {
  it('renders the schemas in a Browse-style table with its toolbar', async () => {
    const el = await mountPicker();
    const root = el.shadowRoot;
    const field = root.querySelector('.ew-form-schema-toolbar nx-search');
    expect(field.getAttribute('variant')).to.equal('field');
    expect(field.getAttribute('size')).to.equal('m');
    expect(root.querySelector('.ew-form-schema-heading').textContent).to.equal('Select schema');
    expect(optionIds(el)).to.deep.equal(['article', 'demo', 'product-card']);
    expect([...root.querySelectorAll('thead th')].map((cell) => cell.textContent.trim()))
      .to.deep.equal(['Select', 'Title', 'Name', 'Description']);
    const card = root.querySelector('[data-id="product-card"]');
    expect(card.querySelector('.ew-form-schema-option-id').textContent).to.equal('product-card');
    expect(card.querySelector('.ew-form-schema-option-description').textContent.trim())
      .to.equal('A teaser for one product');
    expect(continueButton(el).disabled).to.be.true;
  });

  it('filters schemas by title, file name and description', async () => {
    const el = await mountPicker();
    await search(el, 'ARTI');
    expect(optionIds(el)).to.deep.equal(['article']);
    await search(el, 'product-');
    expect(optionIds(el)).to.deep.equal(['product-card']);
    await search(el, 'teaser');
    expect(optionIds(el)).to.deep.equal(['product-card']);
  });

  it('links to the schema editor below the toolbar, aligned with the Title column', async () => {
    const el = await mountPicker();
    const root = el.shadowRoot;
    const intro = root.querySelector('.ew-form-schema-intro');
    const link = intro.querySelector('a');
    expect(intro.previousElementSibling.classList.contains('ew-form-schema-toolbar')).to.be.true;
    expect(root.querySelector('.ew-form-schema-results').contains(intro)).to.be.false;
    expect(intro.textContent.replace(/\s+/g, ' ').trim())
      .to.equal('Select the schema that defines this document\'s structure. To add a schema, use Schema Editor (opens in a new tab).');
    expect(link.href).to.equal(SCHEMA_EDITOR_HREF);
    expect(link.target).to.equal('_blank');
    expect(link.relList.contains('noopener')).to.be.true;
    expect(link.relList.contains('noreferrer')).to.be.true;
    for (const width of [1000, 280]) {
      el.style.width = `${width}px`;
      const textStart = intro.getBoundingClientRect().left
        + parseFloat(getComputedStyle(intro).paddingInlineStart);
      const titleStart = root.querySelector('.ew-form-schema-option-title').getBoundingClientRect().left;
      expect(textStart).to.equal(titleStart);
      expect(intro.scrollWidth).to.be.at.most(intro.clientWidth);
      expect(link.getClientRects()).to.have.lengthOf(1);
    }

    el.headerTarget = createHeaderTarget();
    await el.updateComplete;
    expect(root.querySelector('.ew-form-schema-browser').firstElementChild).to.equal(intro);
    expect(el.headerTarget.querySelector('.ew-form-schema-intro')).to.not.exist;
  });

  it('sorts Title and Name naturally in both directions and keeps focus on the heading', async () => {
    const el = await mountPicker({
      schemas: {
        schema10: { title: 'article 10' },
        schema2: { title: 'Article 2' },
        alpha: { title: 'Zulu' },
      },
    });
    const root = el.shadowRoot;
    const title = root.querySelector('button[data-column="title"]');
    const name = root.querySelector('button[data-column="id"]');
    expect(optionIds(el)).to.deep.equal(['schema2', 'schema10', 'alpha']);
    title.focus();
    await sendKeys({ press: 'Enter' });
    await el.updateComplete;
    expect(optionIds(el)).to.deep.equal(['alpha', 'schema10', 'schema2']);
    expect(title.closest('th').getAttribute('aria-sort')).to.equal('descending');
    expect(root.activeElement).to.equal(title);
    await sendKeys({ press: 'Enter' });
    await el.updateComplete;
    expect(optionIds(el)).to.deep.equal(['schema2', 'schema10', 'alpha']);
    expect(title.closest('th').getAttribute('aria-sort')).to.equal('ascending');
    name.click();
    await el.updateComplete;
    expect(optionIds(el)).to.deep.equal(['alpha', 'schema2', 'schema10']);
    expect(name.closest('th').getAttribute('aria-sort')).to.equal('ascending');
    expect(title.closest('th').hasAttribute('aria-sort')).to.be.false;
    name.click();
    await el.updateComplete;
    expect(optionIds(el)).to.deep.equal(['schema10', 'schema2', 'alpha']);
    expect(root.querySelectorAll('th[aria-sort]')).to.have.lengthOf(1);
    expect(name.closest('th').getAttribute('aria-sort')).to.equal('descending');
  });

  it('moves existing rows on sort without changing the selection, including after filtering', async () => {
    const el = await mountPicker();
    const root = el.shadowRoot;
    const article = root.querySelector('[data-id="article"]');
    article.click();
    await el.updateComplete;
    root.querySelector('button[data-column="id"]').click();
    await el.updateComplete;
    root.querySelector('button[data-column="id"]').click();
    await el.updateComplete;
    expect(root.querySelector('[data-id="article"]')).to.equal(article);
    expect(article.querySelector('input').checked).to.be.true;
    expect(optionIds(el)).to.deep.equal(['product-card', 'demo', 'article']);
    await search(el, 'card');
    expect(optionIds(el)).to.deep.equal(['product-card']);
    expect(continueButton(el).disabled).to.be.false;
    await search(el, '');
    expect(optionIds(el)).to.deep.equal(['product-card', 'demo', 'article']);
    expect(root.querySelector('[data-id="article"] input').checked).to.be.true;
  });

  it('offers the same sorting in narrow panes and announces the new order once', async () => {
    const el = await mountPicker();
    el.style.width = '360px';
    const root = el.shadowRoot;
    expect(getComputedStyle(root.querySelector('.ew-form-schema-sort')).display).to.equal('flex');
    const select = root.querySelector('.ew-form-schema-sort select');
    expect(getComputedStyle(select).fontSize).to.equal('14px');
    select.value = 'id:descending';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await el.updateComplete;
    expect(optionIds(el)).to.deep.equal(['product-card', 'demo', 'article']);
    expect(root.querySelector('th[aria-sort]').getAttribute('aria-sort')).to.equal('descending');
    expect(root.querySelector('.ew-form-schema-sort-status').textContent.trim())
      .to.equal('Sorted by name, descending.');
    expect(root.querySelector('table').hasAttribute('aria-live')).to.be.false;
  });

  it('distinguishes duplicate titles by file name even after filtering', async () => {
    const el = await mountPicker({ schemas: { article: { title: 'Article' }, 'article-v2': { title: 'Article' } } });
    const ids = () => [...el.shadowRoot.querySelectorAll('.ew-form-schema-option-id')]
      .map((node) => node.textContent);
    expect(ids()).to.deep.equal(['article', 'article-v2']);
    await search(el, 'v2');
    expect(ids()).to.deep.equal(['article-v2']);
  });

  it('uses editor typography instead of inheriting the surrounding page size', async () => {
    const el = await mountPicker();
    el.style.fontSize = '32px';
    const root = el.shadowRoot;
    expect(getComputedStyle(root.querySelector('.ew-form-schema-heading')).fontSize)
      .to.equal(el.clientWidth < 640 ? '14px' : '16px');
    expect(getComputedStyle(root.querySelector('.ew-form-schema-option')).fontSize).to.equal('14px');
    expect(getComputedStyle(root.querySelector('.ew-form-schema-option-description')).fontSize)
      .to.equal('14px');
  });

  it('renders its toolbar into the header target and moves it when the target changes', async () => {
    const el = await mountPicker();
    const first = createHeaderTarget();
    el.headerTarget = first;
    await el.updateComplete;
    expect(first.hidden).to.be.false;
    expect(first.querySelector('.ew-form-schema-heading').textContent).to.equal('Select schema');
    expect(el.shadowRoot.querySelector('.ew-form-schema-toolbar')).to.not.exist;

    const field = first.querySelector('nx-search');
    keydown(field, 'ArrowDown');
    expect(el.shadowRoot.activeElement?.value).to.equal('article');
    el.shadowRoot.querySelector('[data-id="article"]').click();
    await el.updateComplete;
    expect(first.querySelector('.ew-form-schema-start').disabled).to.be.false;

    const second = createHeaderTarget();
    el.headerTarget = second;
    await el.updateComplete;
    expect(first.textContent.trim()).to.equal('');
    expect(first.hidden).to.be.true;
    expect(second.querySelector('.ew-form-schema-start').hasAttribute('disabled')).to.be.false;

    el.remove();
    expect(second.textContent.trim()).to.equal('');
    expect(second.hidden).to.be.true;
  });

  it('fills the available pane and scrolls the table without moving the actions', async () => {
    const pane = track(document.createElement('div'));
    pane.style.cssText = 'width: 1000px; height: 500px;';
    document.body.append(pane);
    const el = document.createElement('ew-form-schema-picker');
    el.schemas = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [
      `schema-${index}`, { title: `Schema ${index}` },
    ]));
    pane.append(el);
    await el.updateComplete;
    const root = el.shadowRoot;
    const browser = root.querySelector('.ew-form-schema-browser');
    const results = root.querySelector('.ew-form-schema-results');
    const action = root.querySelector('.ew-form-schema-start');
    const header = root.querySelector('thead');
    const view = browser.getBoundingClientRect();
    expect(view.width).to.equal(1000);
    expect(view.height).to.equal(500);
    const field = root.querySelector('nx-search').getBoundingClientRect();
    expect(field.width).to.equal(240);
    expect(field.left + field.width / 2).to.equal(view.left + view.width / 2);
    expect(el.scrollHeight).to.equal(el.clientHeight);
    expect(results.scrollHeight).to.be.greaterThan(results.clientHeight);
    const rows = root.querySelectorAll('.ew-form-schema-option');
    const first = rows[0].getBoundingClientRect();
    expect(first.height).to.equal(56);
    expect(rows[1].getBoundingClientRect().top - first.top).to.equal(55);
    const actionTop = action.getBoundingClientRect().top;
    const headerTop = header.getBoundingClientRect().top;
    results.scrollTop = 500;
    expect(action.getBoundingClientRect().top).to.equal(actionTop);
    expect(header.getBoundingClientRect().top).to.equal(headerTop);
    expect(results.getBoundingClientRect().bottom).to.equal(view.bottom);
  });

  it('keeps long schema names inside a narrow picker without shifting on selection', async () => {
    const id = 'a-very-long-schema-file-name'.repeat(5);
    const el = await mountPicker({ schemas: { [id]: { title: 'A very long schema title '.repeat(5) } } });
    el.style.width = '280px';
    const option = el.shadowRoot.querySelector('.ew-form-schema-option');
    const title = option.querySelector('.ew-form-schema-option-title');
    const before = title.getBoundingClientRect();
    expect(option.scrollWidth).to.be.at.most(option.clientWidth);
    option.click();
    await el.updateComplete;
    const after = title.getBoundingClientRect();
    expect(after.x).to.equal(before.x);
    expect(after.width).to.equal(before.width);
    expect(after.height).to.equal(before.height);
  });

  it('selects a schema from its row and reports it on Continue', async () => {
    const el = await mountPicker();
    const onApply = sinon.spy();
    el.addEventListener('schema-apply', onApply);
    el.shadowRoot.querySelector('[data-id="article"]').click();
    await el.updateComplete;
    const option = el.shadowRoot.querySelector('[data-id="article"]');
    expect(option.querySelector('input').checked).to.be.true;
    expect(el.shadowRoot.activeElement).to.equal(option.querySelector('input'));
    continueButton(el).click();
    expect(onApply.calledOnce).to.be.true;
    const [event] = onApply.firstCall.args;
    expect(event.detail).to.deep.equal({ id: 'article' });
    expect(event.bubbles && event.composed).to.be.true;
  });

  it('keeps the selection explicit and usable while it is filtered out', async () => {
    const el = await mountPicker();
    const onApply = sinon.spy();
    el.addEventListener('schema-apply', onApply);
    const selection = () => el.shadowRoot.querySelector('.ew-form-schema-selection');
    el.shadowRoot.querySelector('[data-id="article"]').click();
    await search(el, 'product');
    expect(continueButton(el).disabled).to.be.false;
    expect(selection().textContent).to.contain('Article');
    expect(selection().textContent).to.contain('Not in current results.');
    expect(selection().classList.contains('ew-form-visually-hidden')).to.be.false;
    await search(el, '');
    expect(selection().textContent).to.not.contain('Not in current results.');
    expect(selection().classList.contains('ew-form-visually-hidden')).to.be.true;
    await search(el, 'no results');
    continueButton(el).click();
    expect(onApply.firstCall.args[0].detail.id).to.equal('article');
  });

  it('uses native single selection with the arrow keys without continuing', async () => {
    const el = await mountPicker();
    const onApply = sinon.spy();
    el.addEventListener('schema-apply', onApply);
    const focused = () => el.shadowRoot.activeElement?.value;
    keydown(el.shadowRoot.querySelector('nx-search'), 'ArrowDown');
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
    expect(el.shadowRoot.querySelector('.ew-form-schema-selection').textContent)
      .to.contain('Product Card');
  });

  it('clears an empty search and returns focus to the search field', async () => {
    const el = await mountPicker();
    await search(el, 'nothing like this');
    expect(el.shadowRoot.querySelector('.ew-form-schema-table')).to.not.exist;
    const empty = el.shadowRoot.querySelector('.ew-form-schema-empty');
    expect(empty.textContent).to.contain('No schemas match your search.');
    expect(empty.querySelector('a')).to.not.exist;
    const focus = sinon.spy(el.shadowRoot.querySelector('nx-search'), 'focus');
    empty.querySelector('.ew-form-schema-clear').click();
    await el.updateComplete;
    expect(optionIds(el)).to.deep.equal(['article', 'demo', 'product-card']);
    expect(focus.calledOnce).to.be.true;
  });

  it('starts over when it gets other schemas', async () => {
    const el = await mountPicker();
    el.shadowRoot.querySelector('[data-id="article"]').click();
    el.shadowRoot.querySelector('button[data-column="id"]').click();
    await search(el, 'art');
    el.schemas = { ...SCHEMAS };
    await el.updateComplete;
    expect(optionIds(el)).to.deep.equal(['article', 'demo', 'product-card']);
    expect(toolbarRoot(el).querySelector('nx-search').value).to.equal('');
    expect(el.shadowRoot.querySelector('input:checked')).to.not.exist;
    expect(continueButton(el).disabled).to.be.true;
  });
});
