import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { createSaveQueue } from '../../../../../blocks/form/persistence/queue.js';

const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });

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

describe('createSaveQueue', () => {
  afterEach(() => sinon.restore());

  it('starts a new run for a request made right after a run ends', async () => {
    const releases = [];
    const pending = () => new Promise((resolve) => { releases.push(resolve); });
    const task = sinon.stub().callsFake(pending);
    const queue = createSaveQueue(task);
    queue.request();
    await tick();

    releases[0]();
    // Runs after the first run ends, before its promise settles.
    queueMicrotask(() => queue.request());
    await tick();

    expect(task.callCount).to.equal(2);
  });

  it('keeps running after a task that throws, and its promises never reject', async () => {
    const consoleError = sinon.stub(console, 'error');
    const task = sinon.stub();
    task.onFirstCall().rejects(new Error('boom'));
    task.resolves();
    const queue = createSaveQueue(task);
    await queue.request();

    await queue.request();

    expect(task.callCount).to.equal(2);
    expect(consoleError.calledOnce).to.equal(true);
  });

  it('runs one task at a time and runs after every request under load', async () => {
    sinon.stub(console, 'error');
    for (let seed = 1; seed <= 50; seed += 1) {
      const random = createRandom(seed);
      let clock = 0;
      let running = 0;
      let maxRunning = 0;
      const starts = [];
      const task = async () => {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        clock += 1;
        starts.push(clock);
        await randomWait(random);
        running -= 1;
        if (random() < 0.1) {
          throw new Error('save failed');
        }
      };
      const queue = createSaveQueue(task);

      const covered = [];
      for (let i = 0; i < 200; i += 1) {
        clock += 1;
        const requestedAt = clock;
        covered.push(queue.request().then(() => starts.some((start) => start > requestedAt)));
        if (random() < 0.7) {
          await randomWait(random);
        }
      }

      expect(await Promise.all(covered), `seed ${seed}`).to.not.include(false);
      expect(maxRunning, `seed ${seed}`).to.equal(1);
      expect(starts.length, `seed ${seed}`).to.be.below(200);
    }
  });
});
