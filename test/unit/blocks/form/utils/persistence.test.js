import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import { attachPersistence, htmlSerializer, serializeJson } from '../../../../../blocks/form/utils/persistence.js';
import { convertHtmlToJson, convertJsonToHtml, createEngine } from '../../../../../deps/da-sc-sdk/dist/index.js';
import { IMAGE_URL } from '../helpers/sdk-types.js';

// Minimal editor stub. `setValues(next, model)` simulates a real mutation by
// replacing `state.document` with a NEW reference — persistence uses
// reference equality on the document to detect mutations.
function makeEditor(initial = {}) {
  let state = {
    document: {
      metadata: { schemaName: 'demo' },
      data: initial,
    },
  };
  return {
    getState: () => state,
    setValues: (next, model) => {
      state = {
        document: {
          metadata: { schemaName: 'demo' },
          data: next,
        },
        model,
      };
    },
  };
}

// A controllable save stub. Returns a Promise that resolves only when the
// test calls `release(callIndex)`. Tracks every (path, body) call.
function makeSave() {
  const calls = [];
  const resolvers = [];
  const save = ({ path, body }) => new Promise((resolve, reject) => {
    calls.push({ path, body });
    resolvers.push({ resolve, reject });
  });
  return {
    save,
    calls,
    release: (callIndex = calls.length - 1, result = { ok: true }) => {
      resolvers[callIndex].resolve(result);
    },
    fail: (i = calls.length - 1, err = new Error('boom')) => resolvers[i].reject(err),
    settledCount: () => resolvers.length,
  };
}

const tick = () => new Promise((r) => { setTimeout(r, 0); });

describe('attachPersistence', () => {
  it('does not save when notify() is called with no mutation (same values reference)', async () => {
    const editor = makeEditor();
    const { save, calls } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });

    persistence.notify();
    persistence.notify();
    await tick();
    expect(calls).to.have.lengthOf(0);
    persistence.detach();
  });

  it('saves once after a mutation', async () => {
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });

    editor.setValues({ a: 1 });
    persistence.notify();
    await tick();
    expect(calls).to.have.lengthOf(1);
    expect(calls[0].path).to.equal('/x');
    expect(calls[0].body).to.include('demo');
    release();
    persistence.detach();
  });

  it('coalesces concurrent mutations during an in-flight save (single-flight + re-queue)', async () => {
    // Critical contract: mid-flight notifies don't fire concurrent saves;
    // they set `pending` so a SECOND save runs after the first settles, with
    // the LATEST values. Prevents out-of-order overwrites on slow networks.
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });

    editor.setValues({ a: 1 });
    persistence.notify(); // → save #1 starts (call 0)
    await tick();
    expect(calls).to.have.lengthOf(1);

    editor.setValues({ a: 2 });
    persistence.notify(); // mid-flight: should NOT start save #2 yet
    editor.setValues({ a: 3 });
    persistence.notify(); // still mid-flight: still pending
    await tick();
    expect(calls).to.have.lengthOf(1); // still one — no concurrent save

    release(0); // save #1 settles
    await tick();
    // After settle, the loop re-iterates because pending is true. The
    // second save reads the LATEST state — should serialize a:3, not a:2.
    expect(calls).to.have.lengthOf(2);
    expect(calls[1].body).to.include('>3<'); // latest value present
    expect(calls[1].body).to.not.include('>2<'); // intermediate never serialized
    release(1);
    await tick();

    // No further saves — pending was cleared at the second iteration.
    editor.setValues({ a: 4 });
    persistence.notify();
    await tick();
    expect(calls).to.have.lengthOf(3); // third save fires fresh
    release(2);
    persistence.detach();
  });

  it('detach() prevents subsequent saves', async () => {
    const editor = makeEditor();
    const { save, calls } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });

    persistence.detach();
    editor.setValues({ a: 1 });
    persistence.notify();
    await tick();
    expect(calls).to.have.lengthOf(0);
  });

  it('detach() mid-flight lets the current save settle without crashing', async () => {
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });

    editor.setValues({ a: 1 });
    persistence.notify();
    await tick();
    expect(calls).to.have.lengthOf(1);

    persistence.detach(); // detach while save in flight
    editor.setValues({ a: 2 });
    persistence.notify(); // ignored — detached
    release(0);
    await tick();
    // Only the in-flight save settles; no re-iteration because the detached
    // notify never set `pending`.
    expect(calls).to.have.lengthOf(1);
  });

  it('replace() holds saving the replacement state while an autosave is in flight', async () => {
    const editor = makeEditor();
    const { save, calls } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });
    const replacementState = { document: { metadata: { schemaName: 'demo' }, data: { restored: 'v1' } } };
    editor.setValues({ a: 1 });
    persistence.notify();
    editor.setValues({ a: 2 });
    persistence.notify();

    persistence.replace(replacementState);
    await tick();

    expect(calls).to.have.lengthOf(1);
    persistence.detach();
  });

  it('replace() saves the replacement state once the in-flight autosave settles', async () => {
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });
    const replacementState = { document: { metadata: { schemaName: 'demo' }, data: { restored: 'v1' } } };
    editor.setValues({ a: 1 });
    persistence.notify();
    editor.setValues({ a: 2 });
    persistence.notify();
    const replacing = persistence.replace(replacementState);
    await tick();

    release(0);
    await tick();
    release(1);

    expect(await replacing).to.be.true;
    expect(calls).to.have.lengthOf(2);
    expect(calls[1].body).to.include('v1');
  });

  it('replace() detaches on success so later edits are not saved', async () => {
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });
    const replacementState = { document: { metadata: { schemaName: 'demo' }, data: { restored: 'v1' } } };
    const replacing = persistence.replace(replacementState);
    await tick();
    release(0);
    await replacing;

    editor.setValues({ a: 3 });
    persistence.notify();
    await tick();

    expect(calls).to.have.lengthOf(1);
  });

  it('replace() rejects a concurrent replace call while one is in flight', async () => {
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });
    const firstState = { document: { metadata: { schemaName: 'demo' }, data: { version: 'first' } } };
    const secondState = { document: { metadata: { schemaName: 'demo' }, data: { version: 'second' } } };

    const firstReplace = persistence.replace(firstState);
    const secondReplace = persistence.replace(secondState);
    await tick();

    expect(await secondReplace).to.be.false;
    expect(calls).to.have.lengthOf(1);
    release(0);
    expect(await firstReplace).to.be.true;
  });

  it('replace() resumes held edits when saving the replacement state fails', async () => {
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });
    const replacementState = { document: { metadata: { schemaName: 'demo' }, data: { restored: 'v1' } } };

    const replacing = persistence.replace(replacementState);
    await tick();
    editor.setValues({ kept: 'draft' });
    persistence.notify();
    await tick();
    expect(calls).to.have.lengthOf(1);

    release(0, { error: 'Failed' });
    expect(await replacing).to.be.false;
    await tick();

    expect(calls).to.have.lengthOf(2);
    expect(calls[1].body).to.include('draft');
    release(1);
    persistence.detach();
  });

  it('replace() resumes held edits when serializing the replacement state throws', async () => {
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const serialize = (state) => {
      if (state.document.data.bad) {
        throw new Error('Cannot serialize');
      }
      return { body: JSON.stringify(state.document) };
    };
    const persistence = attachPersistence(editor, { path: '/x', serialize, save });

    editor.setValues({ a: 1 });
    persistence.notify();
    await tick();
    const replacing = persistence.replace({ document: { metadata: { schemaName: 'demo' }, data: { bad: true } } });
    editor.setValues({ kept: 'after' });
    persistence.notify();
    release(0);

    expect(await replacing).to.be.false;
    await tick();
    expect(calls).to.have.lengthOf(2);
    expect(calls[1].body).to.include('after');
    release(1);
    persistence.detach();
  });

  it('replace() skips saving when detached while waiting for the save in flight', async () => {
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });
    const replacementState = { document: { metadata: { schemaName: 'demo' }, data: { restored: 'v1' } } };

    editor.setValues({ a: 1 });
    persistence.notify();
    await tick();
    const replacing = persistence.replace(replacementState);
    persistence.detach();
    release(0);

    expect(await replacing).to.be.false;
    expect(calls).to.have.lengthOf(1);
  });

  it('replace() resumes held edits when serializing the replacement state returns an error', async () => {
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const serialize = (state) => {
      if (state.document.data.invalid) {
        return { error: 'Invalid document' };
      }
      return { body: JSON.stringify(state.document) };
    };
    const persistence = attachPersistence(editor, { path: '/x', serialize, save });

    editor.setValues({ a: 1 });
    persistence.notify();
    await tick();
    const replacing = persistence.replace({ document: { metadata: { schemaName: 'demo' }, data: { invalid: true } } });
    editor.setValues({ kept: 'draft' });
    persistence.notify();
    release(0);

    expect(await replacing).to.be.false;
    await tick();
    expect(calls).to.have.lengthOf(2);
    expect(calls[1].body).to.include('draft');
    release(1);
    persistence.detach();
  });

  it('replace() resumes held edits when save rejects', async () => {
    const editor = makeEditor();
    const { save, calls, fail, release } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });
    const replacementState = { document: { metadata: { schemaName: 'demo' }, data: { restored: 'v1' } } };

    const replacing = persistence.replace(replacementState);
    await tick();
    editor.setValues({ kept: 'draft' });
    persistence.notify();
    fail(0);

    expect(await replacing).to.be.false;
    await tick();
    expect(calls).to.have.lengthOf(2);
    expect(calls[1].body).to.include('draft');
    release(1);
    persistence.detach();
  });

  it('replace() does not trigger an extra save on failure when no edits were held', async () => {
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });
    const replacementState = { document: { metadata: { schemaName: 'demo' }, data: { restored: 'v1' } } };

    const replacing = persistence.replace(replacementState);
    await tick();
    release(0, { error: 'Failed' });

    expect(await replacing).to.be.false;
    await tick();
    expect(calls).to.have.lengthOf(1);
    persistence.detach();
  });

  it('replace() does not resume held edits when detached while the replacement save is in flight', async () => {
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });
    const replacementState = { document: { metadata: { schemaName: 'demo' }, data: { restored: 'v1' } } };

    const replacing = persistence.replace(replacementState);
    await tick();
    editor.setValues({ kept: 'draft' });
    persistence.notify();
    persistence.detach();
    release(0, { error: 'Failed' });

    expect(await replacing).to.be.false;
    await tick();
    expect(calls).to.have.lengthOf(1);
  });

  it('replace() still succeeds after an earlier autosave serializer throws', async () => {
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    let shouldThrow = true;
    const serialize = (state) => {
      if (shouldThrow) {
        shouldThrow = false;
        throw new Error('Serializer failed');
      }
      return { body: JSON.stringify(state.document) };
    };
    const persistence = attachPersistence(editor, { path: '/x', serialize, save });

    editor.setValues({ broken: true });
    persistence.notify();
    await tick();
    const replacing = persistence.replace({ document: { metadata: { schemaName: 'demo' }, data: { restored: 'v1' } } });
    await tick();
    release(0);

    expect(await replacing).to.be.true;
    expect(calls).to.have.lengthOf(1);
    expect(calls[0].body).to.include('v1');
  });

  it('does not crash when save throws — and stops the loop instead of retrying forever', async () => {
    const editor = makeEditor();
    const { save, calls, fail } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });

    editor.setValues({ a: 1 });
    persistence.notify();
    await tick();
    expect(calls).to.have.lengthOf(1);

    fail(0);
    await tick();
    // No retry — persistence intentionally swallows the error. Caller's next
    // mutation triggers a fresh save attempt.
    expect(calls).to.have.lengthOf(1);

    editor.setValues({ a: 2 });
    persistence.notify();
    await tick();
    expect(calls).to.have.lengthOf(2);
    persistence.detach();
  });

  it('skips the save when convertJsonToHtml returns an error (no schemaName)', async () => {
    // Document with no schemaName fails the SDK's convertJsonToHtml validation.
    // Persistence must NOT try to save — and must not loop forever waiting
    // for a fix. (`pending` is cleared even when convertJsonToHtml errors.)
    const editor = {
      _state: { document: { metadata: {}, data: { a: 1 } } },
      getState() { return this._state; },
      mutate(next) {
        this._state = { document: { metadata: {}, data: next } };
      },
    };
    const { save, calls } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });

    editor.mutate({ a: 2 });
    persistence.notify();
    await tick();
    expect(calls).to.have.lengthOf(0);

    // Mutating to a valid doc should now save normally.
    editor._state = { document: { metadata: { schemaName: 'demo' }, data: { a: 3 } } };
    persistence.notify();
    await tick();
    expect(calls).to.have.lengthOf(1);
    persistence.detach();
  });

  it('writes a rich-text value into a block of its own', async () => {
    const schema = {
      type: 'object',
      properties: { body: { type: 'string', 'x-semantic-type': 'rich-text' } },
    };
    const editor = createEngine({
      schema,
      document: { metadata: { schemaName: 'demo' }, data: {} },
    });
    const { save, calls, release } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });

    editor.setField('/data/body', '<p>Hello <strong>bold</strong></p>');
    persistence.notify();
    await tick();
    expect(calls[0].body).to.include('self://rich-text#body-1');
    expect(calls[0].body).to.include('<p>Hello <strong>bold</strong></p>');
    release();
    persistence.detach();
  });

  const assetSchema = {
    type: 'object',
    properties: { hero: { $ref: IMAGE_URL }, logo: { $ref: IMAGE_URL } },
  };
  // The model the engine builds for `data`, as the editor state carries it.
  const modelFor = (data) => createEngine({
    schema: assetSchema,
    document: { metadata: { schemaName: 'demo' }, data },
  }).getState().model;

  it('writes asset fields as images from the model in the editor state', async () => {
    const hero = 'https://content.da.live/org/site/hero.png';
    const data = { hero: { src: hero, alt: 'A hero' } };
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const persistence = attachPersistence(editor, { path: '/x', save });

    editor.setValues(data);
    persistence.notify();
    await tick();
    expect(calls[0].body).to.not.include('<img');
    release();
    await tick();

    editor.setValues({ ...data }, modelFor(data));
    persistence.notify();
    await tick();
    expect(calls[1].body).to.include(`<img src="${hero}" alt="A hero">`);
    persistence.detach();
  });

  it('reads the config on every save to write images from other hosts as links', async () => {
    const aem = 'https://delivery-p1-e1.adobeaemcloud.com/adobe/assets/urn:aaid:aem:1/as/hero.avif';
    const upload = 'https://content.da.live/org/site/hero.png';
    const data = { hero: { src: aem }, logo: { src: upload } };
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    let asLinks = false;
    const getConfig = () => ({ externalImagesAsLinks: asLinks });
    const persistence = attachPersistence(editor, { path: '/x', save, serialize: htmlSerializer(getConfig) });

    editor.setValues(data, modelFor(data));
    persistence.notify();
    await tick();
    expect(calls[0].body).to.include(`<img src="${aem}" alt="">`);
    release();
    await tick();

    asLinks = true;
    editor.setValues({ ...data }, modelFor(data));
    persistence.notify();
    await tick();
    expect(calls[1].body).to.include(`<a href="${aem}">${aem}</a>`);
    expect(calls[1].body).to.include(`<img src="${upload}" alt="">`);
    persistence.detach();
  });

  it('saves a .json document as is, { metadata, data }, without HTML', async () => {
    const editor = makeEditor();
    const calls = [];
    const save = async (args) => { calls.push(args); };
    const persistence = attachPersistence(editor, { path: '/x.json', serialize: serializeJson, save });

    editor.setValues({ name: 'Mug' });
    persistence.notify();
    await tick();
    expect(calls).to.deep.equal([{
      path: '/x.json',
      body: JSON.stringify({ metadata: { schemaName: 'demo' }, data: { name: 'Mug' } }),
    }]);
    persistence.detach();
  });
});

describe('serializeJson', () => {
  it('leaves out empty data values, as the HTML writer does', () => {
    const document = {
      metadata: { schemaName: 'demo', note: '' },
      data: {
        name: 'Mug',
        blank: ' ',
        none: null,
        count: 0,
        draft: false,
        tags: ['', 'red', { label: '' }],
        links: [{ label: '', url: '' }],
        hero: { src: '', alt: 'A mug' },
      },
    };
    expect(JSON.parse(serializeJson({ document }).body)).to.deep.equal({
      metadata: { schemaName: 'demo', note: '' },
      data: { name: 'Mug', count: 0, draft: false, tags: ['red'], hero: { alt: 'A mug' } },
    });
  });

  it('keeps an empty data object for a document without values', () => {
    const document = { metadata: { schemaName: 'demo' }, data: { rows: [{ label: '' }] } };
    expect(JSON.parse(serializeJson({ document }).body)).to.deep.equal({ metadata: { schemaName: 'demo' }, data: {} });
  });

  it('saves the same data as a round trip through the SDK HTML writer', () => {
    const link = { type: 'object', properties: { label: { type: 'string' }, url: { type: 'string' } } };
    const strings = { type: 'array', items: { type: 'string' } };
    const schema = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        blank: { type: 'string' },
        count: { type: 'number' },
        draft: { type: 'boolean' },
        day: { type: 'string', format: 'date' },
        none: strings,
        blanks: strings,
        tags: strings,
        empty: link,
        half: link,
        links: { type: 'array', items: link },
        nested: { type: 'object', properties: { inner: link } },
      },
    };
    const json = {
      metadata: { schemaName: 'demo' },
      data: {
        name: 'Mug',
        blank: ' ',
        count: 0,
        draft: false,
        day: '',
        none: [],
        blanks: [''],
        tags: ['', 'red', ''],
        empty: { label: '', url: '' },
        half: { label: '', url: '/x' },
        links: [{ label: '', url: '' }, { label: 'a', url: '' }],
        nested: { inner: { label: '', url: '' } },
      },
    };
    const { model } = createEngine({ schema, document: json }).getState();
    const { html } = convertJsonToHtml({ json, model });
    const viaHtml = convertHtmlToJson({ html }).json.data;
    expect(JSON.parse(serializeJson({ document: json }).body).data).to.deep.equal(viaHtml);
  });
});
