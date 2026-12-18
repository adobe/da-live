/* eslint-disable object-curly-newline */
import { isHlx6 } from './api.js';

// The API allows 10 req/s per site over 10 s, then 429s for 60 s: pace at half, slow down near it.
const RATE = 5;
const MAX_IN_FLIGHT = 4;
const PAUSE_MS = 60000;
const RETRIES = 2;
const NEAR_LIMIT_SHARE = 0.7;
const SLOW_DOWN_MS = 1000;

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

  // cost: how many requests a call counts as; a call at cost 2 runs at half the rate
  const limit = async (task, { cost = 1, signal } = {}) => {
    signal?.throwIfAborted();
    await acquire(signal);
    try {
      signal?.throwIfAborted();
      while (delay() > 0) {
        // eslint-disable-next-line no-await-in-loop
        await wait(delay(), signal);
        signal?.throwIfAborted();
      }
      nextStart = now() + (cost * 1000) / rate;
      const result = await task();
      if (nearsLimit(result)) nextStart = Math.max(nextStart, now() + SLOW_DOWN_MS);
      return result;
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
  const seconds = Number(resp.headers?.get?.('retry-after'));
  return seconds > 0 ? Math.min(seconds * 1000, PAUSE_MS) : PAUSE_MS;
}

export async function withRetry(task, {
  limit, cost, signal, retries = RETRIES, onPause,
}) {
  const pausedFor = limit.pausedFor();
  if (pausedFor > 0 && !signal?.aborted) onPause?.(pausedFor);
  // Pause inside the task, so the pause holds before limit() frees the slot for a queued call.
  const pausing = async () => {
    const resp = await task();
    if (resp?.status === 429) limit.pause(getPauseMs(resp));
    return resp;
  };
  for (let attempt = 0; ; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop
    const resp = await limit(pausing, { cost, signal });
    if (resp?.status !== 429) return resp;
    onPause?.(limit.pausedFor());
    if (attempt >= retries) return resp;
  }
}

const limiters = {};

// A failed site check counts as a legacy DA site, which isn't paced.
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
