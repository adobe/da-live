/* eslint-disable object-curly-newline */
import { isHlx6 } from './api.js';

// api.aem.live allows 10 requests per second per site (averaged over 10 s) and then answers
// 429 for 60 s. Pace to half of that so editors and other tabs keep working.
const RATE = 5;
const MAX_IN_FLIGHT = 4;
const PAUSE_MS = 60000;
const RETRIES = 2;

const sleep = (ms, signal) => new Promise((resolve, reject) => {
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

export function createLimiter({
  rate = RATE, maxInFlight = MAX_IN_FLIGHT, wait = sleep, now = Date.now,
} = {}) {
  let active = 0;
  let nextStart = 0;
  let pausedUntil = 0;
  const waiting = [];

  const acquire = (signal) => new Promise((resolve, reject) => {
    if (active < maxInFlight) {
      active += 1;
      resolve();
      return;
    }
    const entry = {};
    const onAbort = () => {
      waiting.splice(waiting.indexOf(entry), 1);
      reject(signal.reason);
    };
    entry.resolve = () => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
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

  const delay = () => Math.max(nextStart, pausedUntil) - now();

  // cost: counted requests; a browser call to a new api.aem.live URL costs 2 (preflight + call)
  const limit = async (task, { cost = 1, signal } = {}) => {
    signal?.throwIfAborted();
    await acquire(signal);
    try {
      while (delay() > 0) {
        // eslint-disable-next-line no-await-in-loop
        await wait(delay(), signal);
        signal?.throwIfAborted();
      }
      nextStart = now() + (cost * 1000) / rate;
      return await task();
    } finally {
      release();
    }
  };

  limit.pause = (ms) => { pausedUntil = Math.max(pausedUntil, now() + ms); };
  limit.pausedFor = () => Math.max(0, pausedUntil - now());

  return limit;
}

// Callers may pass a result without headers, such as a source.list result.
function getPauseMs(resp) {
  const seconds = Number(resp.headers?.get('retry-after'));
  return seconds > 0 ? Math.min(seconds * 1000, PAUSE_MS) : PAUSE_MS;
}

// A 429 on a preflight reaches fetch as a TypeError, so a TypeError counts as a rate limit too.
export async function withRetry(task, {
  limit, cost, signal, retries = RETRIES, onPause,
}) {
  const pausedFor = limit.pausedFor();
  if (pausedFor > 0 && !signal?.aborted) onPause?.(pausedFor);
  for (let attempt = 0; ; attempt += 1) {
    let resp;
    let error;
    try {
      // eslint-disable-next-line no-await-in-loop
      resp = await limit(task, { cost, signal });
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      error = e;
    }
    if (!error && resp?.status !== 429) return resp;
    const ms = error ? PAUSE_MS : getPauseMs(resp);
    limit.pause(ms);
    onPause?.(ms);
    if (attempt >= retries) {
      if (error) throw error;
      return resp;
    }
  }
}

const limiters = {};

// Legacy DA sites aren't paced. Like main, a failed site check means a legacy DA site.
export async function getSiteLimiter({ org, site }) {
  let hlx6;
  try {
    hlx6 = await isHlx6(org, site);
  } catch {
    return undefined;
  }
  if (!hlx6) return undefined;
  const key = `/${org}/${site}`;
  limiters[key] ??= createLimiter();
  return limiters[key];
}
