import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import '../../../../../blocks/form/views/array-menu.js';

const tick = () => new Promise((r) => { setTimeout(r); });
const settle = async (el) => {
  await el.updateComplete;
  await tick();
  await el.updateComplete;
};

const mounted = [];
afterEach(() => { while (mounted.length) mounted.pop().remove(); });

async function mountMenu(props) {
  const el = window.document.createElement('ew-form-array-menu');
  Object.assign(el, { pointer: '/data/items/1', index: 1, itemCount: 3, open: true, ...props });
  window.document.body.append(el);
  mounted.push(el);
  await settle(el);
  return el;
}

const menuItem = (el, action) => el.shadowRoot.querySelector(`.menu-item[data-action="${action}"]`);
const query = (el, selector) => el.shadowRoot.querySelector(selector);

function recordEvents(el, ...types) {
  const events = [];
  types.forEach((type) => el.addEventListener(type, (event) => events.push([type, event.detail])));
  return events;
}

// Remove has no minItems floor: below-min is flagged by validation, not blocked (mirrors
// the SDK). Remove is disabled only when readonly or empty.
describe('ew-form-array-menu remove gating', () => {
  it('keeps remove enabled on an array at or below its minItems', async () => {
    const el = await mountMenu({ itemCount: 1, index: 0 });
    expect(menuItem(el, 'remove').disabled).to.equal(false);
  });

  it('disables remove only when there are no rows to remove', async () => {
    const el = await mountMenu({ itemCount: 0, index: 0 });
    expect(menuItem(el, 'remove').disabled).to.equal(true);
  });

  it('never allows remove when readonly', async () => {
    const el = await mountMenu({ readonly: true });
    expect(menuItem(el, 'remove').disabled).to.equal(true);
  });
});

describe('ew-form-array-menu add and move gating', () => {
  it('disables move up on the first item', async () => {
    const el = await mountMenu({ index: 0 });
    expect(menuItem(el, 'move-up').disabled).to.equal(true);
  });

  it('disables move down on the last item', async () => {
    const el = await mountMenu({ index: 2 });
    expect(menuItem(el, 'move-down').disabled).to.equal(true);
  });

  it('disables add above and add below when maxItems is reached', async () => {
    const el = await mountMenu({ maxItems: 3 });
    expect([menuItem(el, 'add-above').disabled, menuItem(el, 'add-below').disabled])
      .to.deep.equal([true, true]);
  });
});

describe('ew-form-array-menu actions', () => {
  it('emits array-insert after the item for add below', async () => {
    const el = await mountMenu();
    const events = recordEvents(el, 'array-insert');
    menuItem(el, 'add-below').click();
    expect(events).to.deep.equal([['array-insert', { pointer: '/data/items/1', index: 1, position: 'after' }]]);
  });

  it('emits array-move one position up for move up', async () => {
    const el = await mountMenu();
    const events = recordEvents(el, 'array-move');
    menuItem(el, 'move-up').click();
    expect(events).to.deep.equal([['array-move', { pointer: '/data/items/1', index: 1, offset: -1 }]]);
  });
});

describe('ew-form-array-menu removal dialog', () => {
  it('asks for confirmation before it removes the item', async () => {
    const el = await mountMenu();
    const events = recordEvents(el, 'array-remove');
    menuItem(el, 'remove').click();
    await settle(el);
    const dialog = query(el, 'nx-dialog');
    expect([dialog.title, dialog.textContent.includes('The item will be removed from this list.'), events.length])
      .to.deep.equal(['Remove item?', true, 0]);
  });

  it('removes the item when the removal is confirmed', async () => {
    const el = await mountMenu();
    menuItem(el, 'remove').click();
    await settle(el);
    const events = recordEvents(el, 'array-remove');
    query(el, '.array-remove-confirm').click();
    await settle(el);
    expect([events.length, query(el, 'nx-dialog')]).to.deep.equal([1, null]);
  });

  it('keeps the item and closes the menu when the removal is cancelled', async () => {
    const el = await mountMenu();
    menuItem(el, 'remove').click();
    await settle(el);
    const events = recordEvents(el, 'array-remove', 'array-menu-toggle');
    query(el, '.nx-form-btn-secondary').click();
    await settle(el);
    expect(events.map(([type]) => type)).to.deep.equal(['array-menu-toggle']);
  });
});
