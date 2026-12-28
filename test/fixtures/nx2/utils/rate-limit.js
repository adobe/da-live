/* eslint-disable object-curly-newline */
// The API allows 10 req/s per site over 10 s, then 429s for 60 s: pace at half, slow down near it.
const RATE = 5;
const MAX_IN_FLIGHT = 4;
const PAUSE_MS = 60000;
const RETRIES = 2;
const NEAR_LIMIT_SHARE = 0.7;
const SLOW_DOWN_MS = 1000;
const MAX_WAIT_MS = 120000;
// Not AEM_API from utils.js, which reads window on load, so a worker can import this module.
const API_ORIGIN = 'https://api.aem.live';

class WaitTooLong extends Error {
  constructor(waitMs) {
    super(`Can't start within the deadline, wait ${waitMs} ms`);
    this.name = 'WaitTooLong';
    this.waitMs = waitMs;
  }
}

export const sleep = (ms, signal) => new Promise((resolve, reject) => {
  signal?.throwIfAborted();
  let timer;
  const onAbort = () => {
    clearTimeout(timer);
    reject(signal.reason);
  };
  timer = setTimeout(() => {
    signal?.removeEventListener('abort', onAbort);
    resolve();
  }, ms);
  signal?.addEventListener('abort', onAbort, { once: true });
});

// The rate resets at each 10 s bucket edge, so a low reading doesn't mean it's safe to speed up.
function nearsLimit(result) {
  const siteRate = Number(result?.headers?.get?.('x-ratelimit-rate'));
  const allowed = Number(result?.headers?.get?.('x-ratelimit-limit'));
  return allowed > 0 && siteRate >= NEAR_LIMIT_SHARE * allowed;
}

export function createLimiter({
  rate = RATE, maxInFlight = MAX_IN_FLIGHT, wait = sleep, now = Date.now,
} = {}) {
  let active = 0;
  let nextStart = 0;
  let pausedUntil = 0;
  const waiting = [];
  const listeners = new Set();

  const startsAt = () => Math.max(nextStart, pausedUntil);
  const delay = () => startsAt() - now();

  const acquire = (signal, deadline) => new Promise((resolve, reject) => {
    if (active < maxInFlight) {
      active += 1;
      resolve();
      return;
    }
    const stopDeadline = new AbortController();
    const entry = {};
    const settle = (done) => {
      stopDeadline.abort();
      signal?.removeEventListener('abort', entry.abort);
      done();
    };
    const leave = (reason) => {
      const index = waiting.indexOf(entry);
      if (index < 0) return;
      waiting.splice(index, 1);
      settle(() => reject(reason));
    };
    entry.resolve = () => settle(resolve);
    entry.abort = () => leave(signal.reason);
    signal?.addEventListener('abort', entry.abort, { once: true });
    if (deadline < Infinity) {
      wait(deadline - now(), stopDeadline.signal)
        .then(() => leave(new WaitTooLong(Math.max(delay(), 0))), () => {});
    }
    waiting.push(entry);
  });

  const release = () => {
    const next = waiting.shift();
    if (next) {
      next.resolve();
    } else {
      active -= 1;
    }
  };

  // deadline: give up with a WaitTooLong when the call can't start by then
  const limit = async (task, { signal, deadline = Infinity } = {}) => {
    signal?.throwIfAborted();
    await acquire(signal, deadline);
    try {
      signal?.throwIfAborted();
      while (delay() > 0) {
        if (startsAt() > deadline) throw new WaitTooLong(delay());
        // eslint-disable-next-line no-await-in-loop
        await wait(delay(), signal);
        signal?.throwIfAborted();
      }
      nextStart = now() + 1000 / rate;
      const result = await task();
      if (nearsLimit(result)) nextStart = Math.max(nextStart, now() + SLOW_DOWN_MS);
      return result;
    } finally {
      release();
    }
  };

  limit.pausedFor = () => Math.max(0, pausedUntil - now());
  limit.pause = (ms) => {
    pausedUntil = Math.max(pausedUntil, now() + ms);
    const pausedFor = limit.pausedFor();
    listeners.forEach((listener) => {
      try {
        listener(pausedFor);
      } catch {
        // A broken "site busy" message mustn't stop the requests.
      }
    });
  };
  limit.onPause = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  return limit;
}

// Callers may pass a result without headers, such as a source.list result.
function getPauseMs(resp) {
  const seconds = Number(resp.headers?.get?.('retry-after'));
  return seconds > 0 ? Math.min(seconds * 1000, PAUSE_MS) : PAUSE_MS;
}

export async function withRetry(task, {
  limit, signal, deadline, retries = RETRIES,
}) {
  // Pause inside the task, so the pause holds before limit() frees the slot for a queued call.
  const pausing = async () => {
    const resp = await task();
    if (resp?.status === 429) limit.pause(getPauseMs(resp));
    return resp;
  };
  for (let attempt = 0; ; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop
    const resp = await limit(pausing, { signal, deadline });
    if (resp?.status !== 429 || attempt >= retries) return resp;
  }
}

const limiters = {};

const getLimiter = ({ org, site }) => {
  const key = `/${org}/${site}`.toLowerCase();
  limiters[key] ??= createLimiter();
  return limiters[key];
};

// Calls to a Helix 6 site on the API count toward that site's limit.
function getSite(url) {
  const { origin, pathname } = new URL(url);
  const [, org, sites, site] = pathname.split('/');
  return origin === API_ORIGIN && sites === 'sites' && site ? { org, site } : undefined;
}

export async function pacedFetch({ url, opts, maxWaitMs = MAX_WAIT_MS }) {
  const send = () => fetch(url, opts);
  const site = getSite(url);
  if (!site) return send();
  try {
    return await withRetry(send, {
      limit: getLimiter(site),
      signal: opts?.signal,
      deadline: Date.now() + maxWaitMs,
    });
  } catch (e) {
    if (!(e instanceof WaitTooLong)) throw e;
    const retryAfter = `${Math.max(1, Math.ceil(e.waitMs / 1000))}`;
    return new Response(null, { status: 429, headers: { 'retry-after': retryAfter } });
  }
}

// How long calls to the site wait, for a "site busy" message.
export function getSitePause({ org, site }) {
  const { pausedFor, onPause } = getLimiter({ org, site });
  return { pausedFor, onPause };
}
