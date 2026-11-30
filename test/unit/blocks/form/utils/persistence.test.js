import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import '../../../setup-nx.js';
import { attachPersistence } from '../../../../../blocks/form/utils/persistence.js';
import { createEngine } from '../../../../../deps/da-sc-sdk/dist/index.js';

// Minimal editor stub. `setValues(next)` simulates a real mutation by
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
    setValues: (next, metadata = { schemaName: 'demo' }) => {
      state = { document: { metadata, data: next } };
    },
  };
}

// Save stub that settles only through `release(i, result)` or `fail(i)` and records every call.
function makeSave() {
  const calls = [];
  const resolvers = [];
  const save = ({ path, html }) => new Promise((resolve, reject) => {
    calls.push({ path, html });
    resolvers.push({ resolve, reject });
  });
  return {
    save,
    calls,
    release: (i = calls.length - 1, result = { ok: true }) => resolvers[i].resolve(result),
    fail: (i = calls.length - 1, err = new Error('boom')) => resolvers[i].reject(err),
    settledCount: () => resolvers.length,
  };
}

const SAVE_ERROR = 'Could not save source document.';

const tick = () => new Promise((r) => { setTimeout(r, 0); });

// Deterministic pseudo-random numbers, so a failing run repeats the same way.
function createRandom(seed) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

// Waits for a new task without the 4 ms clamp of nested timers.
const nextTask = () => new Promise((resolve) => {
  const channel = new MessageChannel();
  channel.port1.onmessage = resolve;
  channel.port2.postMessage(0);
});

// Waits for a microtask or a task, chosen at random, so events interleave in many orders.
const randomWait = (random) => (random() < 0.7 ? Promise.resolve() : nextTask());

const SEEDS = Array.from({ length: 50 }, (_, i) => i + 1);

describe('attachPersistence', () => {
  afterEach(() => sinon.restore());

  it('does not save when notify() is called with no mutation (same values reference)', async () => {
    const editor = makeEditor();
    const { save, calls } = makeSave();
    const p = attachPersistence(editor, { path: '/x', save });

    p.notify();
    p.notify();
    await tick();
    expect(calls).to.have.lengthOf(0);
    p.detach();
  });

  it('saves once after a mutation', async () => {
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const p = attachPersistence(editor, { path: '/x', save });

    editor.setValues({ a: 1 });
    p.notify();
    await tick();
    expect(calls).to.have.lengthOf(1);
    expect(calls[0].path).to.equal('/x');
    expect(calls[0].html).to.include('demo');
    release();
    p.detach();
  });

  it('coalesces concurrent mutations during an in-flight save (single-flight + re-queue)', async () => {
    // Critical contract: notifies during a save do not start a second save at
    // the same time. They queue one follow-up save of the LATEST values.
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const p = attachPersistence(editor, { path: '/x', save });

    editor.setValues({ a: 1 });
    p.notify(); // → save #1 starts (call 0)
    await tick();
    expect(calls).to.have.lengthOf(1);

    editor.setValues({ a: 2 });
    p.notify(); // mid-flight: should NOT start save #2 yet
    editor.setValues({ a: 3 });
    p.notify(); // still mid-flight: shares the queued save
    await tick();
    expect(calls).to.have.lengthOf(1); // still one — no concurrent save

    release(0); // save #1 settles
    await tick();
    // The queued save starts now. It reads the LATEST state, so it writes
    // a:3, not a:2.
    expect(calls).to.have.lengthOf(2);
    expect(calls[1].html).to.include('>3<'); // latest value present
    expect(calls[1].html).to.not.include('>2<'); // intermediate never serialized
    release(1);
    await tick();

    // The queue is empty, so the next edit starts a new save.
    editor.setValues({ a: 4 });
    p.notify();
    await tick();
    expect(calls).to.have.lengthOf(3); // third save fires fresh
    release(2);
    p.detach();
  });

  it('saves an edit made right after a save ends', async () => {
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const p = attachPersistence(editor, { path: '/x', save });

    editor.setValues({ a: 1 });
    p.notify();
    await tick();
    release(0);
    // Runs after the save ends, before its promise settles.
    queueMicrotask(() => {
      editor.setValues({ a: 2 });
      p.notify();
    });
    await tick();

    expect(calls).to.have.lengthOf(2);
    expect(calls[1].html).to.include('>2<');
    release(1);
  });

  it('detach() prevents subsequent saves', async () => {
    const editor = makeEditor();
    const { save, calls } = makeSave();
    const p = attachPersistence(editor, { path: '/x', save });

    p.detach();
    editor.setValues({ a: 1 });
    p.notify();
    await tick();
    expect(calls).to.have.lengthOf(0);
  });

  it('detach() mid-flight lets the current save settle without crashing', async () => {
    const editor = makeEditor();
    const { save, calls, release } = makeSave();
    const p = attachPersistence(editor, { path: '/x', save });

    editor.setValues({ a: 1 });
    p.notify();
    await tick();
    expect(calls).to.have.lengthOf(1);

    p.detach(); // detach while save in flight
    editor.setValues({ a: 2 });
    p.notify(); // ignored — detached
    release(0);
    await tick();
    // Only the in-flight save settles. The detached notify queued no save.
    expect(calls).to.have.lengthOf(1);
  });

  it('does not retry on its own when save throws; the next mutation saves again', async () => {
    const editor = makeEditor();
    const { save, calls, fail } = makeSave();
    const p = attachPersistence(editor, { path: '/x', save });

    editor.setValues({ a: 1 });
    p.notify();
    await tick();
    expect(calls).to.have.lengthOf(1);

    fail(0);
    await tick();
    expect(calls).to.have.lengthOf(1);

    editor.setValues({ a: 2 });
    p.notify();
    await tick();
    expect(calls).to.have.lengthOf(2);
    p.detach();
  });

  it('skips the save when convertJsonToHtml returns an error (no schemaName)', async () => {
    // Document with no schemaName fails the SDK's convertJsonToHtml validation.
    // Persistence must NOT try to save, and a later valid edit must save again.
    const editor = {
      _state: { document: { metadata: {}, data: { a: 1 } } },
      getState() { return this._state; },
      mutate(next) {
        this._state = { document: { metadata: {}, data: next } };
      },
    };
    const { save, calls } = makeSave();
    const p = attachPersistence(editor, { path: '/x', save });

    editor.mutate({ a: 2 });
    p.notify();
    await tick();
    expect(calls).to.have.lengthOf(0);

    // Mutating to a valid doc should now save normally.
    editor._state = { document: { metadata: { schemaName: 'demo' }, data: { a: 3 } } };
    p.notify();
    await tick();
    expect(calls).to.have.lengthOf(1);
    p.detach();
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
    const p = attachPersistence(editor, { path: '/x', save });

    editor.setField('/data/body', '<p>Hello <strong>bold</strong></p>');
    p.notify();
    await tick();
    expect(calls[0].html).to.include('self://rich-text#body-1');
    expect(calls[0].html).to.include('<p>Hello <strong>bold</strong></p>');
    release();
    p.detach();
  });

  describe('flush()', () => {
    it('resolves ok without saving when nothing changed', async () => {
      const { save, calls } = makeSave();
      const p = attachPersistence(makeEditor(), { path: '/x', save });
      expect(await p.flush()).to.deep.equal({ ok: true });
      expect(calls).to.have.lengthOf(0);
    });

    it('waits for the running save and its queued follow-up', async () => {
      const editor = makeEditor();
      const { save, calls, release } = makeSave();
      const p = attachPersistence(editor, { path: '/x', save });

      editor.setValues({ a: 1 });
      p.notify();
      await tick();
      editor.setValues({ a: 2 });
      p.notify();
      let result;
      p.flush().then((r) => { result = r; });

      release(0);
      await tick();
      expect(result).to.equal(undefined);
      expect(calls).to.have.lengthOf(2);
      release(1);
      await tick();
      expect(result).to.deep.equal({ ok: true });
    });

    it('sends unsaved edits again after a failed save', async () => {
      const editor = makeEditor();
      const { save, calls, release } = makeSave();
      const p = attachPersistence(editor, { path: '/x', save });

      editor.setValues({ a: 1 });
      p.notify();
      await tick();
      release(0, { error: SAVE_ERROR, status: 503 });
      await tick();

      const flushed = p.flush();
      await tick();
      expect(calls).to.have.lengthOf(2);
      expect(calls[1].html).to.include('>1<');
      release(1);
      expect(await flushed).to.deep.equal({ ok: true });
    });

    it('does not count edits made during a save as saved', async () => {
      const editor = makeEditor();
      const { save, release } = makeSave();
      const p = attachPersistence(editor, { path: '/x', save });
      const failure = { error: SAVE_ERROR, status: 500 };

      editor.setValues({ a: 1 });
      p.notify();
      await tick();
      editor.setValues({ a: 2 });
      p.notify();
      const flushed = p.flush();
      release(0);
      await tick();
      release(1, failure);
      await tick();
      release(2, failure);

      expect(await flushed).to.deep.equal({ ok: false, ...failure });
    });

    it('retries a failed running save once, then reports its error and status', async () => {
      const editor = makeEditor();
      const { save, calls, release } = makeSave();
      const p = attachPersistence(editor, { path: '/x', save });
      const failure = { error: SAVE_ERROR, status: 500 };

      editor.setValues({ a: 1 });
      p.notify();
      const flushed = p.flush();
      await tick();
      release(0, failure);
      await tick();
      expect(calls).to.have.lengthOf(2);
      release(1, failure);

      expect(await flushed).to.deep.equal({ ok: false, ...failure });
    });

    it('reports a save that resolves without ok, such as a signed-out {} or null', async () => {
      for (const resolved of [{}, null]) {
        const editor = makeEditor();
        const { save, release } = makeSave();
        const p = attachPersistence(editor, { path: '/x', save });

        editor.setValues({ a: 1 });
        p.notify();
        const flushed = p.flush();
        await tick();
        release(0, resolved);
        await tick();
        release(1, resolved);
        expect(await flushed).to.deep.equal({ ok: false, error: SAVE_ERROR });
      }
    });

    it('logs the path, status and error of a failed save, but not the content', async () => {
      const consoleWarn = sinon.stub(console, 'warn');
      const editor = makeEditor();
      const { save, release } = makeSave();
      const p = attachPersistence(editor, { path: '/org/site/doc.html', save });

      editor.setValues({ a: 'secret' });
      p.notify();
      await tick();
      release(0, { error: SAVE_ERROR, status: 503 });
      await tick();

      expect(consoleWarn.calledOnce).to.equal(true);
      const { args } = consoleWarn.firstCall;
      expect(args).to.deep.equal(['[form] Could not save /org/site/doc.html', 503, SAVE_ERROR]);
      expect(args.join(' ')).to.not.include('secret');
      p.detach();
    });

    it('reports a thrown save error', async () => {
      const editor = makeEditor();
      const { save, fail } = makeSave();
      const p = attachPersistence(editor, { path: '/x', save });

      editor.setValues({ a: 1 });
      p.notify();
      const flushed = p.flush();
      await tick();
      fail(0, new Error('offline'));
      await tick();
      fail(1, new Error('offline'));
      expect(await flushed).to.deep.equal({ ok: false, error: 'offline' });
    });

    it('reports a conversion error without saving', async () => {
      const editor = makeEditor();
      const { save, calls } = makeSave();
      const p = attachPersistence(editor, { path: '/x', save });

      editor.setValues({ a: 1 }, {});
      p.notify();
      const result = await p.flush();
      expect(result.ok).to.equal(false);
      expect(result.error).to.match(/^Could not convert document to HTML/);
      expect(calls).to.have.lengthOf(0);
    });

    it('never reports ok when a save stops with an unexpected error, and logs the path', async () => {
      const consoleError = sinon.stub(console, 'error');
      const editor = makeEditor();
      const { save } = makeSave();
      const p = attachPersistence(editor, { path: '/org/site/doc.html', save });
      const failure = new Error('engine failed');

      editor.setValues({ a: 1 });
      p.notify();
      sinon.stub(editor, 'getState').throws(failure);

      expect(await p.flush()).to.deep.equal({ ok: false, error: SAVE_ERROR });
      expect(consoleError.firstCall.args[0]).to.include('/org/site/doc.html');
      expect(consoleError.firstCall.args[1]).to.equal(failure);
    });

    it('does not start a save after detach()', async () => {
      const editor = makeEditor();
      const { save, calls, release } = makeSave();
      const p = attachPersistence(editor, { path: '/x', save });

      editor.setValues({ a: 1 });
      p.notify();
      await tick();
      release(0, { error: SAVE_ERROR });
      await tick();
      p.detach();

      expect((await p.flush()).ok).to.equal(false);
      expect(calls).to.have.lengthOf(1);
    });
  });

  describe('under load', () => {
    // Runs 200 edits with random timing. Saves take a random time and fail at `failureRate`.
    async function runEdits({ seed, failureRate, detachAt = Infinity }) {
      const random = createRandom(seed);
      const path = `/under-load/${seed}-${detachAt}`;
      const editor = makeEditor();
      const stats = { sent: [], maxRunning: 0, savedValue: 0, lastNotified: 0 };
      let running = 0;
      const save = async ({ html }) => {
        running += 1;
        stats.maxRunning = Math.max(stats.maxRunning, running);
        const value = Number(html.match(/>v(\d+)</)[1]);
        stats.sent.push(value);
        await randomWait(random);
        running -= 1;
        if (random() < failureRate) {
          return { error: SAVE_ERROR, status: 503 };
        }
        stats.savedValue = value;
        return { ok: true };
      };
      const p = attachPersistence(editor, { path, save });

      const flushes = [];
      // Records what a flush reports and the newest saved value when the flush resolves.
      const recordFlush = (value) => p.flush()
        .then((result) => ({ result, value, savedValue: stats.savedValue }));
      for (let value = 1; value <= 200; value += 1) {
        if (value === detachAt) {
          // The shell edits a detached document no more, so the run stops here.
          p.detach();
          break;
        }
        editor.setValues({ a: `v${value}` });
        p.notify();
        stats.lastNotified = value;
        if (random() < 0.1) {
          flushes.push(recordFlush(value));
        }
        if (random() < 0.7) {
          await randomWait(random);
        }
      }
      stats.flushes = await Promise.all(flushes);
      return { p, path, stats };
    }

    it('saves every edit in order, one save at a time, and flush() reports only saved edits', async () => {
      for (const seed of SEEDS) {
        const { p, stats } = await runEdits({ seed, failureRate: 0.25 });
        // Saves fail at random, so retry a few times. A bounded loop fails instead of hanging.
        let result = await p.flush();
        for (let attempt = 1; attempt < 10 && !result.ok; attempt += 1) {
          result = await p.flush();
        }

        expect(result.ok, `seed ${seed}`).to.equal(true);
        expect(stats.maxRunning, `seed ${seed}`).to.equal(1);
        expect(stats.sent, `seed ${seed}`).to.deep.equal([...stats.sent].sort((a, b) => a - b));
        expect(stats.savedValue, `seed ${seed}`).to.equal(200);
        stats.flushes
          .filter((flushed) => flushed.result.ok)
          .forEach(({ value, savedValue }) => expect(savedValue, `seed ${seed}`).to.be.at.least(value));
      }
    });

    it('keeps every edit made before detach() when saves succeed', async () => {
      for (const seed of SEEDS) {
        const detachAt = 20 + ((seed * 37) % 160);
        const { p, stats } = await runEdits({ seed, failureRate: 0, detachAt });
        // After detach(), flush() starts no save but waits for the saves that run.
        await p.flush();

        expect(stats.maxRunning, `seed ${seed}`).to.equal(1);
        expect(stats.savedValue, `seed ${seed}`).to.equal(stats.lastNotified);
        expect(Math.max(...stats.sent), `seed ${seed}`).to.equal(stats.lastNotified);
      }
    });
  });
});
