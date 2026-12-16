import { expect } from '@esm-bundle/chai';
import showToolsWhileEditing from '../../../../../blocks/form/tool-panel/show-while-editing.js';

const mutations = () => new Promise((resolve) => { setTimeout(resolve); });

function setup({ restore = false, open = false, editing = false } = {}) {
  const editor = document.createElement('div');
  editor.toggleAttribute('editing', editing);
  const calls = [];
  const remembered = [];
  let notify;
  showToolsWhileEditing(editor, {
    restore,
    remember: (reopen) => remembered.push(reopen),
    subscribe: (callback) => { notify = callback; callback(open); },
    open: () => { calls.push('open'); notify(true); },
    close: () => { calls.push('close'); notify(false); },
  });
  const setEditing = async (value) => {
    editor.toggleAttribute('editing', value);
    await mutations();
  };
  return { calls, remembered, setEditing, setOpen: (value) => notify(value) };
}

describe('showToolsWhileEditing', () => {
  it('restores a panel left open once a form loads, not before', async () => {
    const { calls, setEditing } = setup({ restore: true });
    expect(calls).to.deep.equal([]);

    await setEditing(true);

    expect(calls).to.deep.equal(['open']);
  });

  it('closes an open panel when the form unloads and reopens it with the next form', async () => {
    const { calls, remembered, setEditing } = setup({ open: true, editing: true });

    await setEditing(false);
    expect(calls).to.deep.equal(['close']);
    expect(remembered).to.deep.equal([true]);

    await setEditing(true);
    expect(calls).to.deep.equal(['close', 'open']);
    expect(remembered).to.deep.equal([true, false]);
  });

  it('closes a panel that opens while no form shows', () => {
    const { calls, setOpen } = setup();

    setOpen(true);

    expect(calls).to.deep.equal(['close']);
  });

  it('leaves a panel the author closed closed', async () => {
    const { calls, setEditing, setOpen } = setup({ open: true, editing: true });
    setOpen(false);

    await setEditing(false);
    await setEditing(true);

    expect(calls).to.deep.equal([]);
  });
});
