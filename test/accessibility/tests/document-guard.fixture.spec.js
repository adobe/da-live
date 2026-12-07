import { test, expect } from '@playwright/test';
import { protectDocument } from '../helpers/document-guard.js';

async function fixture({ page, context }) {
  await context.route('**/*', (route) => route.abort());
  await page.setContent('<ew-editor-doc></ew-editor-doc><ew-selection-toolbar></ew-selection-toolbar>');
  await page.locator('ew-editor-doc').evaluate((host) => {
    host.attachShadow({ mode: 'open' }).innerHTML = '<div class="ProseMirror" contenteditable="true"><p>Existing text</p></div>';
    const dom = host.shadowRoot.querySelector('.ProseMirror');
    const doc = (text) => ({ text, eq(other) { return this.text === other.text; } });
    // A small public-view contract fixture, not a backend or a second editor bundle.
    const view = {
      dom,
      state: { doc: doc(dom.textContent) },
      calls: 0,
      dispatch(transaction) {
        this.calls += 1;
        if (transaction.docChanged || transaction.appendText) {
          this.state.doc = doc(transaction.text || transaction.appendText);
          dom.querySelector('p').textContent = this.state.doc.text;
        }
      },
    };
    document.querySelector('ew-selection-toolbar').view = view;
    window.fixtureDispatch = view.dispatch;
  });
  const editor = page.locator('ew-editor-doc .ProseMirror');
  const guard = await protectDocument({ page, editor });
  return { editor, guard };
}

test('document guard allows selection/focus and restores the public dispatcher on disposal', async ({ page, context }) => {
  const { editor, guard } = await fixture({ page, context });
  await guard.run('selection-only transaction', () => page.locator('ew-selection-toolbar').evaluate((host) => {
    host.view.dispatch({ docChanged: false });
  }));
  await editor.focus();
  // Presentation-only DOM changes are not model/document edits.
  await editor.evaluate((element) => element.classList.add('ProseMirror-focused'));
  await guard.check('focus decoration');
  await guard.dispose();
  expect(await page.locator('ew-selection-toolbar').evaluate((host) => (
    host.view.calls === 1 && host.view.dispatch === window.fixtureDispatch
  ))).toBe(true);
});

test('document guard blocks content transactions before dispatch and latches the attempt', async ({ page, context }) => {
  const { editor, guard } = await fixture({ page, context });
  let continued = false;
  await expect(guard.run('accidental formatting command', async () => {
    await page.locator('ew-selection-toolbar').evaluate((host) => {
      host.view.dispatch({ docChanged: true, text: 'Must not be applied' });
    });
  }).then(() => { continued = true; })).rejects.toThrow(/Document must remain unchanged/);
  expect(continued).toBe(false);
  await expect(editor).toHaveText('Existing text');
  expect(await page.locator('ew-selection-toolbar').evaluate((host) => host.view.calls)).toBe(0);
  await expect(guard.check('later checkpoint')).rejects.toThrow(/blockedTransactions/);
  await guard.dispose();
});

test('document guard prevents native editing, paste, and drop events', async ({ page, context }) => {
  const { editor, guard } = await fixture({ page, context });
  await editor.focus();
  await page.keyboard.press('x');
  await expect(editor).toHaveText('Existing text');
  const canceled = await editor.evaluate((element) => ['paste', 'drop'].map((type) => (
    !element.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }))
  )));
  expect(canceled).toEqual([true, true]);
  await expect(guard.check('native editing attempt')).rejects.toThrow(/blockedInputs/);
  await guard.dispose();
});

test('document guard remembers a model change even if another transaction restores the text', async ({ page, context }) => {
  const { editor, guard } = await fixture({ page, context });
  await page.locator('ew-selection-toolbar').evaluate((host) => {
    host.view.dispatch({ docChanged: false, appendText: 'Unexpected appended change' });
    host.view.dispatch({ docChanged: false, appendText: 'Existing text' });
  });
  await expect(editor).toHaveText('Existing text');
  await expect(guard.check('restored content is still an unsafe journey')).rejects.toThrow(/changed/);
  await guard.dispose();
});

test('document guard accepts collaborator changes applied through Y.js', async ({ page, context }) => {
  const { editor, guard } = await fixture({ page, context });
  await page.locator('ew-selection-toolbar').evaluate((host) => {
    const meta = { 'y-sync$': { isChangeOrigin: true } };
    host.view.dispatch({ docChanged: true, text: 'Remote edit', getMeta: (key) => meta[key] });
  });
  await expect(editor).toHaveText('Remote edit');
  await guard.check('after a remote change');
  await expect(guard.run('local edit after a remote change', () => page.locator('ew-selection-toolbar')
    .evaluate((host) => host.view.dispatch({ docChanged: true, text: 'Local edit' }))))
    .rejects.toThrow(/blockedTransactions/);
  await expect(editor).toHaveText('Remote edit');
  await guard.dispose();
});

test('document guard fails closed if the view or dispatcher is replaced', async ({ page, context }) => {
  const { guard } = await fixture({ page, context });
  await page.locator('ew-selection-toolbar').evaluate((host) => {
    host.view.dispatch = () => {};
    host.view = { ...host.view };
  });
  await expect(guard.check('replaced view')).rejects.toThrow(/guardRemoved/);
  await guard.dispose();
});

test('document guard refuses a view belonging to a different editor', async ({ page, context }) => {
  const { editor, guard } = await fixture({ page, context });
  await guard.dispose();
  await page.locator('ew-selection-toolbar').evaluate((host) => {
    host.view.dom = document.createElement('div');
  });
  await expect(protectDocument({ page, editor })).rejects.toThrow(/different or unsupported editor/);
});
