import { expect } from '@esm-bundle/chai';
import '../../../../setup-nx.js';
import { setNx } from '../../../../../../scripts/utils.js';
import { getDiffClass } from '../../../../../../blocks/edit/prose/diff/diff-utils.js';
import { hasDiffEngineFailed } from '../../../../../../blocks/edit/prose/diff/diff-engine.js';
import { showGlobalDialog, hideGlobalDialog } from '../../../../../../blocks/edit/prose/diff/diff-global-dialog.js';
import { createTestEditor, destroyEditor } from '../test-helpers.js';

const missingNx = () => setNx('/test/fixtures/missing', { hostname: 'example.com' });
const normalNx = () => setNx('/test/fixtures/nx', { hostname: 'example.com' });

function waitForAlert(container) {
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      const alert = container.querySelector('[role="alert"]');
      if (alert) {
        observer.disconnect();
        resolve(alert);
      }
    });
    observer.observe(container, { childList: true, subtree: true });
  });
}

describe('classic merge tool load failure', () => {
  let editor;

  beforeEach(async () => {
    normalNx();
    editor = await createTestEditor();
  });

  afterEach(() => {
    hideGlobalDialog();
    destroyEditor(editor);
    normalNx();
  });

  async function nodeView(pair, empty = false) {
    const { view } = editor;
    const { schema } = view.state;
    const paragraph = (text) => schema.nodes.paragraph.create(null, text && schema.text(text));
    const deleted = schema.nodes.diff_deleted.create({}, paragraph(empty ? '' : 'Source'));
    const added = schema.nodes.diff_added.create({}, paragraph(empty ? '' : 'Local'));
    const pos = view.state.doc.content.size;
    view.dispatch(view.state.tr.insert(pos, pair ? [deleted, added] : deleted));
    const NodeView = getDiffClass('da-loc-deleted', () => schema, () => {}, { isUpstream: true });
    const instance = new NodeView(view.state.doc.nodeAt(pos), view, () => pos);
    view.dom.parentNode.append(instance.dom);
    return instance;
  }

  [false, true].forEach((pair) => {
    it(`shows an alert and preserves ${pair ? 'paired' : 'single'} content when loading fails`, async () => {
      const instance = await nodeView(pair);
      const before = editor.view.state.doc.toJSON();
      missingNx();
      if (pair) await instance.handleKeepDeleted();
      else await instance.handleKeepSingleNode();
      const alert = instance.dom.querySelector('[role="alert"]');
      expect(alert).to.exist;
      expect(alert.textContent).to.include('Could not complete the merge action');
      expect(alert.textContent).to.include('reload');
      if (pair) await instance.handleKeepDeleted();
      else await instance.handleKeepSingleNode();
      expect(instance.dom.querySelectorAll('[role="alert"]')).to.have.length(1);
      expect(editor.view.state.doc.toJSON()).to.deep.equal(before);
      instance.destroy();
    });
  });

  it('keeps paired action buttons clickable after an error', async () => {
    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = '/blocks/edit/prose/diff/diff-utils.css';
    const loaded = new Promise((resolve) => { stylesheet.onload = resolve; });
    document.head.append(stylesheet);
    await loaded;
    const instance = await nodeView(true);
    instance.dom.style.width = '600px';
    while (!instance.dom.querySelector('.diff-action-buttons button')) {
      await new Promise((resolve) => { setTimeout(resolve, 0); });
    }
    missingNx();
    await instance.handleKeepDeleted();
    const button = instance.dom.querySelector('.diff-action-buttons .confirm-btn');
    const bounds = button.getBoundingClientRect();
    const x = bounds.left + bounds.width / 2;
    const y = bounds.top + bounds.height / 2;
    const hit = document.elementFromPoint(x, y);
    expect(button.contains(hit)).to.be.true;
    instance.destroy();
    stylesheet.remove();
  });

  it('keeps empty single-node action buttons clickable after an error', async () => {
    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = '/blocks/edit/prose/diff/diff-utils.css';
    const loaded = new Promise((resolve) => { stylesheet.onload = resolve; });
    document.head.append(stylesheet);
    await loaded;
    const instance = await nodeView(false, true);
    instance.dom.style.width = '600px';
    while (instance.dom.querySelectorAll('.loc-lang-overlay button').length < 2) {
      await new Promise((resolve) => { setTimeout(resolve, 0); });
    }
    missingNx();
    await instance.handleKeepSingleNode();
    const buttons = instance.dom.querySelectorAll('.loc-lang-overlay button');
    buttons.forEach((button) => {
      const bounds = button.getBoundingClientRect();
      const x = bounds.left + bounds.width / 2;
      const y = bounds.top + bounds.height / 2;
      const hit = document.elementFromPoint(x, y);
      expect(button.contains(hit), `${button.className}: ${hit?.className} at ${x}, ${y}`).to.be.true;
    });
    instance.destroy();
    stylesheet.remove();
  });

  it('shows an alert and keeps the global controls when loading fails', async () => {
    const { view } = editor;
    const container = view.dom.parentNode;
    showGlobalDialog(view, new Set([view]));
    const button = container.querySelector('.da-regional-edits-overlay button');
    missingNx();
    const alert = waitForAlert(container);
    button.click();
    expect((await alert).textContent).to.include('Could not complete the merge action');
    expect(container.querySelector('.da-regional-edits-overlay button')).to.exist;
  });

  it('clears the failure after an action succeeds on retry', async () => {
    const instance = await nodeView(false);
    missingNx();
    await instance.handleKeepSingleNode();
    expect(instance.dom.querySelector('[role="alert"]')).to.exist;
    expect(hasDiffEngineFailed()).to.be.true;
    normalNx();
    await instance.handleKeepSingleNode();
    expect(instance.dom.querySelector('[role="alert"]')).not.to.exist;
    expect(hasDiffEngineFailed()).to.be.false;
    instance.destroy();
  });
});
