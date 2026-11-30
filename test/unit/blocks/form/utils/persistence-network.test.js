import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import '../../../setup-nx.js';
import { attachPersistence } from '../../../../../blocks/form/utils/persistence.js';
import {
  createEngine,
  convertHtmlToJson,
  convertJsonToHtml,
} from '../../../../../deps/da-sc-sdk/dist/index.js';

// These tests save through the real `saveSourceHtml` and the nx2 api fixture.
// `window.fetch` is a fake DA source server with random delays and failures.

const schema = {
  type: 'object',
  title: 'Demo',
  properties: {
    title: { type: 'string', title: 'Title' },
    count: { type: 'number', title: 'Count' },
    tags: { type: 'array', title: 'Tags', items: { type: 'string', title: 'Tag' } },
  },
};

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

const randomWait = (random) => (random() < 0.6 ? Promise.resolve() : nextTask());

const titleNumber = (html) => Number(html.match(/>v(\d+)</)?.[1] ?? 0);

// Fake DA source server. A POST stores its body when it ends, so two POSTs that
// overlap could store an older body last. A GET returns the stored body.
function createServer(random, { failureRate = 0 } = {}) {
  const stored = new Map();
  const server = { stored, commits: [], active: 0, maxActive: 0, fail: false };
  server.fetch = async (input, opts = {}) => {
    const url = String(input);
    const method = opts.method ?? 'GET';
    if (method === 'POST' && url.includes('/source/')) {
      server.active += 1;
      server.maxActive = Math.max(server.maxActive, server.active);
      const body = opts.body instanceof FormData ? await opts.body.get('data').text() : String(opts.body);
      await randomWait(random);
      await randomWait(random);
      server.active -= 1;
      if (server.fail || random() < failureRate) {
        return new Response('', { status: 503 });
      }
      stored.set(url, body);
      server.commits.push(titleNumber(body));
      return new Response('{}', { status: 201 });
    }
    if (method === 'GET' && stored.has(url)) {
      await randomWait(random);
      return new Response(stored.get(url), { status: 200 });
    }
    return new Response('', { status: 404 });
  };
  return server;
}

// The document as it reads back from HTML, so pruned empty values compare equal.
const readBack = (html) => convertHtmlToJson({ html }).json;

function storedHtml(server, path) {
  const entry = [...server.stored].find(([url]) => url.endsWith(path));
  return entry?.[1];
}

describe('persistence over the network', () => {
  afterEach(() => sinon.restore());

  it('stores the latest document after random edits, delays and failed saves', async () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const random = createRandom(seed);
      const server = createServer(random, { failureRate: 0.2 });
      sinon.stub(window, 'fetch').callsFake(server.fetch);
      const path = `/org/site/network-${seed}.html`;
      let persistence;
      const editor = createEngine({
        schema,
        document: { metadata: { schemaName: 'demo' }, data: { title: 'v0' } },
        onChange: () => persistence?.notify(),
      });
      persistence = attachPersistence(editor, { path });

      const flushes = [];
      const recordFlush = (value) => persistence.flush()
        .then((result) => ({ result, value, stored: titleNumber(storedHtml(server, path) ?? '') }));
      for (let value = 1; value <= 60; value += 1) {
        editor.setField('/data/title', `v${value}`);
        if (random() < 0.3) {
          editor.setField('/data/count', value);
        }
        if (random() < 0.1) {
          editor.addItem('/data/tags');
        }
        if (random() < 0.1) {
          flushes.push(recordFlush(value));
        }
        if (random() < 0.7) {
          await randomWait(random);
        }
      }
      let result = await persistence.flush();
      for (let attempt = 1; attempt < 10 && !result.ok; attempt += 1) {
        result = await persistence.flush();
      }

      const { document, model } = editor.getState();
      const expected = readBack(convertJsonToHtml({ json: document, model }).html);
      expect(result.ok, `seed ${seed}`).to.equal(true);
      expect(server.maxActive, `seed ${seed}`).to.equal(1);
      expect(server.commits, `seed ${seed}`).to.deep.equal([...server.commits].sort((a, b) => a - b));
      expect(readBack(storedHtml(server, path)), `seed ${seed}`).to.deep.equal(expected);
      (await Promise.all(flushes))
        .filter((flushed) => flushed.result.ok)
        .forEach(({ value, stored }) => expect(stored, `seed ${seed}`).to.be.at.least(value));
      persistence.detach();
      sinon.restore();
    }
  });

  it('reports a failed save and saves again on the next flush', async () => {
    const server = createServer(createRandom(3));
    sinon.stub(window, 'fetch').callsFake(server.fetch);
    const path = '/org/site/network-failure.html';
    let persistence;
    const editor = createEngine({
      schema,
      document: { metadata: { schemaName: 'demo' }, data: { title: 'v0' } },
      onChange: () => persistence?.notify(),
    });
    persistence = attachPersistence(editor, { path });

    server.fail = true;
    editor.setField('/data/title', 'v1');
    const failed = await persistence.flush();
    server.fail = false;
    const saved = await persistence.flush();

    expect(failed).to.deep.equal({ ok: false, error: 'Could not save source document.' });
    expect(saved).to.deep.equal({ ok: true });
    expect(titleNumber(storedHtml(server, path))).to.equal(1);
  });
});
