import { getNx2Api, getPathLimiter, getPacedRetry } from '../../../../scripts/utils.js';

function commentFingerprint(c) {
  return `${c.body}|${c.resolved}|${c.resolvedAt ?? ''}|${c.anchorFrom}|${c.anchorTo}`;
}

const sameComments = (a, b) => a.size === b.size
  && [...a.entries()].every(([id, value]) => {
    const existing = b.get(id);
    return existing && commentFingerprint(existing) === commentFingerprint(value);
  });

// Helix 6 calls go straight to the API and share the site's request pacer with browse and
// search: each call counts as 2, and a 429 waits for its retry-after. Legacy DA calls aren't paced.
async function getSource(org, site) {
  const [{ source }, limit] = await Promise.all([getNx2Api(), getPathLimiter(`/${org}/${site}`)]);
  if (!limit) return { source, call: (task) => task() };
  const retry = await getPacedRetry({ limit });
  return { source, call: (task) => retry(task, { cost: 2 }) };
}

export function createCommentsStore({ docId, owner: org, repo: site }) {
  const map = new Map();
  const observers = new Set();
  let loaded = false;
  let loadError = false;
  let loading = null;
  let reloadAgain = null;
  // Counts saves and deletes, so a read that started before one doesn't undo it.
  let writes = 0;
  const lastWrite = new Map();
  const wroteSince = (id, start) => (lastWrite.get(id) ?? 0) > start;
  const noteWrite = (id) => {
    writes += 1;
    lastWrite.set(id, writes);
  };
  let sourcePromise = null;

  const dir = `/.da/comments/${docId}`;
  const pathOf = (id) => `${dir}/${id}.json`;

  const request = async (task) => {
    sourcePromise ??= getSource(org, site);
    const { source, call } = await sourcePromise;
    return call(() => task(source));
  };

  const fire = () => observers.forEach((fn) => fn());

  // The comment, undefined when it's gone, or null when it couldn't be read.
  async function read(id) {
    try {
      const path = pathOf(id);
      const resp = await request((source) => source.get({ org, site, path, cachebust: true }));
      if (resp.status === 404) return undefined;
      return resp.ok ? await resp.json() : null;
    } catch {
      return null;
    }
  }

  // The comment ids, or null when the list couldn't be read.
  async function list() {
    const opts = { cache: 'no-store' };
    const listPage = (continuationToken) => request(
      (source) => source.list({ org, site, path: dir, continuationToken, opts }),
    );
    try {
      const ids = [];
      let token;
      do {
        // eslint-disable-next-line no-await-in-loop
        const result = await listPage(token);
        // The Helix 6 source bus answers 404 for a folder that is missing or empty.
        if (!result.ok) return !token && result.status === 404 ? [] : null;
        result.items.filter((item) => item.ext === 'json').forEach((item) => ids.push(item.name));
        // Legacy DA pages after 1000 entries; Helix 6 lists the whole folder.
        token = result.continuationToken;
      } while (token);
      return ids;
    } catch {
      return null;
    }
  }

  function settle({ changed, error }) {
    const notify = changed || error !== loadError || !loaded;
    loaded = true;
    loadError = error;
    if (notify) fire();
  }

  async function reloadAll() {
    const start = writes;
    const ids = await list();
    if (!ids) {
      settle({ changed: false, error: true });
      return;
    }
    const values = await Promise.all(ids.map(read));
    const next = new Map();
    let error = false;
    values.forEach((value, i) => {
      const id = ids[i];
      if (value === null) {
        error = true;
        if (map.has(id)) next.set(id, map.get(id));
      } else if (value) {
        next.set(id, value);
      }
    });
    // Saves and deletes made during the load win over what the load read.
    lastWrite.forEach((_, id) => {
      if (!wroteSince(id, start)) return;
      if (map.has(id)) next.set(id, map.get(id));
      else next.delete(id);
    });

    const changed = !sameComments(next, map);
    map.clear();
    next.forEach((value, id) => map.set(id, value));
    settle({ changed, error });
  }

  // A reload asked for during another one runs again after it: the running one may have read
  // its list before the change.
  function reload() {
    if (!loading) {
      loading = reloadAll().finally(() => { loading = null; });
      return loading;
    }
    reloadAgain ??= loading.catch(() => {}).then(() => {
      reloadAgain = null;
      return reload();
    });
    return reloadAgain;
  }

  async function remove(id) {
    const resp = await request((source) => source.delete({ org, site, path: pathOf(id) }));
    if (!resp.ok) {
      throw new Error(`[comments] delete ${id} failed: ${resp.status}`);
    }
    noteWrite(id);
    return map.delete(id);
  }

  return {
    get size() { return map.size; },

    get loaded() { return loaded; },

    get loadError() { return loadError; },

    forEach(fn) { map.forEach((value, id) => fn(value, id, this)); },

    get(id) { return map.get(id); },

    observe(fn) { observers.add(fn); },
    unobserve(fn) { observers.delete(fn); },

    async set(id, value) {
      const body = JSON.stringify(value);
      const resp = await request((source) => source.save({ org, site, path: pathOf(id), body }));
      if (!resp.ok) {
        throw new Error(`[comments] set ${id} failed: ${resp.status}`);
      }
      noteWrite(id);
      const changed = JSON.stringify(map.get(id)) !== JSON.stringify(value);
      map.set(id, value);
      if (changed) fire();
    },

    async delete(id) {
      if (await remove(id)) fire();
    },

    async deleteInOrder(ids) {
      let changed = false;
      try {
        for (const id of ids) {
          // eslint-disable-next-line no-await-in-loop
          if (await remove(id)) changed = true;
        }
      } finally {
        if (changed) fire();
      }
    },

    // Reads only the comments another editor changed, after the first load.
    async refreshIds({ changed = [], deleted = [] } = {}) {
      if (loading) await loading;
      if (!loaded) return;
      const start = writes;
      const values = await Promise.all(changed.map(read));
      let dirty = false;
      let failed = false;
      deleted.forEach((id) => { if (!wroteSince(id, start) && map.delete(id)) dirty = true; });
      values.forEach((value, i) => {
        const id = changed[i];
        if (wroteSince(id, start)) return;
        // A failed read keeps the cached comment; the next full load clears the error.
        if (value === null) {
          failed = true;
          return;
        }
        if (value === undefined) {
          if (map.delete(id)) dirty = true;
          return;
        }
        const existing = map.get(id);
        if (existing && commentFingerprint(existing) === commentFingerprint(value)) return;
        map.set(id, value);
        dirty = true;
      });
      if (failed && !loadError) {
        loadError = true;
        dirty = true;
      }
      if (dirty) fire();
    },

    async load() { await reload(); },
    async refresh() { await reload(); },
  };
}
