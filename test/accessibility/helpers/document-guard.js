import { expect } from '@playwright/test';

export async function protectDocument({ page, editor }) {
  const host = page.locator('ew-selection-toolbar');
  await expect.poll(
    () => host.evaluate((element) => Boolean(element.view?.state?.doc)),
    { message: 'A document guard requires the toolbar’s public ProseMirror view' },
  ).toBe(true);
  await host.evaluate((element, editorElement) => {
    const { view } = element;
    if (view.dom !== editorElement || typeof view.state.doc.eq !== 'function') {
      throw new Error('Cannot install document guard on a different or unsupported editor.');
    }
    const key = Symbol.for('da-live.accessibility.document-guard');
    if (element[key]) throw new Error('A document guard is already installed.');
    const originalDispatch = view.dispatch;
    let baseline = view.state.doc;
    let blockedTransactions = 0;
    let blockedInputs = 0;
    let changed = false;
    const observe = () => { changed ||= !view.state.doc.eq(baseline); };
    // Intercept the public dispatch method before a command reaches Y.js. Keep
    // the attempt latched: a blocked edit must fail, not turn into a false pass.
    const dispatch = (transaction) => {
      observe();
      // y-prosemirror marks changes applied from the shared Y.Doc (another
      // client's edit). Accept them and move the baseline: they are not ours,
      // and dropping them would desynchronize the editor.
      const remote = transaction.getMeta?.('y-sync$')?.isChangeOrigin === true;
      if (transaction.docChanged && !remote) {
        blockedTransactions += 1;
        return;
      }
      try {
        originalDispatch.call(view, transaction);
      } finally {
        if (remote) baseline = view.state.doc;
        // Also detect changes from appended transactions or custom dispatchers.
        observe();
      }
    };
    const blockInput = (event) => {
      event.preventDefault();
      blockedInputs += 1;
    };
    view.dispatch = dispatch;
    const events = ['beforeinput', 'paste', 'drop'];
    events.forEach((type) => editorElement.addEventListener(type, blockInput, true));
    element[key] = {
      check() {
        observe();
        return {
          blockedTransactions,
          blockedInputs,
          changed,
          replaced: !element.isConnected || !editorElement.isConnected
            || element.view !== view || view.dom !== editorElement || view.isDestroyed === true,
          guardRemoved: view.dispatch !== dispatch,
        };
      },
      dispose() {
        if (view.dispatch === dispatch) view.dispatch = originalDispatch;
        events.forEach((type) => editorElement.removeEventListener(type, blockInput, true));
        delete element[key];
      },
    };
  }, await editor.elementHandle());

  const check = async (checkpoint) => {
    const status = await host.evaluate((element) => element[
      Symbol.for('da-live.accessibility.document-guard')
    ]?.check());
    // Report counters/flags only, never document text or authentication data.
    expect(status, `Document must remain unchanged: ${checkpoint}`).toEqual({
      blockedTransactions: 0,
      blockedInputs: 0,
      changed: false,
      replaced: false,
      guardRemoved: false,
    });
  };
  return {
    check,
    async run(checkpoint, action) {
      await check(`before ${checkpoint}`);
      try {
        return await action();
      } finally {
        await check(`after ${checkpoint}`);
      }
    },
    async dispose() {
      await host.evaluate((element) => element[
        Symbol.for('da-live.accessibility.document-guard')
      ]?.dispose());
    },
  };
}
