/* eslint-disable object-curly-newline */
import { isHlx6 } from './api.js';

// api.aem.live allows 10 requests per second per site (averaged over 10 s) and then answers
// 429 for 60 s. Pace to half of that so editors and other tabs keep working.
const RATE = 5;
const MAX_IN_FLIGHT = 4;
const PAUSE_MS = 60000;
const RETRIES = 2;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export function createLimiter({
  rate = RATE, maxInFlight = MAX_IN_FLIGHT, wait = sleep, now = Date.now,
} = {}) {
  let active = 0;
  let nextStart = 0;
  let pausedUntil = 0;
  const waiting = [];

  const acquire = async () => {
    if (active < maxInFlight) {
      active += 1;
    } else {
      await new Promise((resolve) => { waiting.push(resolve); });
    }
  };

  const release = () => {
    const next = waiting.shift();
    if (next) {
      next();
    } else {
      active -= 1;
    }
  };

  // cost: counted requests; a browser call to a new api.aem.live URL costs 2 (preflight + call)
  const limit = async (task, { cost = 1, signal } = {}) => {
    signal?.throwIfAborted();
    await acquire();
    try {
      let delay = Math.max(nextStart, pausedUntil) - now();
      while (delay > 0) {
        // eslint-disable-next-line no-await-in-loop
        await wait(delay);
        signal?.throwIfAborted();
        delay = Math.max(nextStart, pausedUntil) - now();
      }
      signal?.throwIfAborted();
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

function getPauseMs(resp) {
  const seconds = Number(resp.headers?.get('retry-after'));
  return seconds > 0 ? Math.min(seconds * 1000, PAUSE_MS) : PAUSE_MS;
}

// A 429 on a preflight reaches fetch as a TypeError, so a TypeError counts as a rate limit too.
export async function withRetry(task, opts = {}) {
  const {
    limit, cost, signal, retries = RETRIES, onPause,
  } = opts;
  let resp;
  let error;
  try {
    resp = await limit(task, { cost, signal });
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    error = e;
  }
  if (!error && resp?.status !== 429) return resp;
  if (retries <= 0) {
    if (error) throw error;
    return resp;
  }
  const ms = error ? PAUSE_MS : getPauseMs(resp);
  limit.pause(ms);
  onPause?.(ms);
  return withRetry(task, { ...opts, retries: retries - 1 });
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
