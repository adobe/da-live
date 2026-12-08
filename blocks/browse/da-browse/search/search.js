import { getNx, getNx2Api, getNxRateLimit, getPathLimiter, getListLimit } from '../../../../scripts/utils.js';
import { DA_ORIGIN } from '../../../shared/constants.js';
import { getSearchPattern, getMatchContext } from './utils.js';
import {
  getSearchScope,
  withRetry,
  isSearchable,
  getResultName,
  SITE_BUSY,
} from '../shared/search.js';

const { crawl, Queue } = await import(`${getNx()}/public/utils/tree.js`);

const FLUSH_DELAY = 50;
const TICK = 1000;

const isAbort = (error) => error?.name === 'AbortError';

// Via the DA admin, a Helix 6 call costs one counted request and its 429 is readable.
async function getPacedSource({ limit, signal, onPause }) {
  const [{ withRetry: nxRetry }, { daFetch }] = await Promise.all([
    getNxRateLimit(),
    getNx2Api(),
  ]);
  const call = (path, opts) => nxRetry(
    () => daFetch({ url: `${DA_ORIGIN}/source${path}`, opts }),
    { limit, signal, onPause },
  );
  return {
    get: (path) => call(path),
    save: (path, { body }) => {
      const data = new FormData();
      data.append('data', body);
      return call(path, { method: 'POST', body: data });
    },
  };
}

export default class SearchEngine extends EventTarget {
  constructor() {
    super();
    this.setDefault();
    this._caseSensitive = true;
    this.tickPause = this.tickPause.bind(this);
  }

  cancelSearch() {
    this._cancelCrawl?.();
    this._cancelCrawl = undefined;
    this._searchRun?.abort();
    this._searchRun = undefined;
    clearTimeout(this._tickTimer);
    this._tickTimer = undefined;
  }

  get unread() {
    if (!this._unread) return undefined;
    const { files, folders, busy } = this._unread;
    return { files: files.length, folders: folders.length, busy };
  }

  get caseSensitive() {
    return this._caseSensitive;
  }

  set caseSensitive(value) {
    this._caseSensitive = value;
  }

  updateList() {
    clearTimeout(this._flushTimer);
    this._flushTimer = undefined;
    const detail = {
      items: [...this._items],
      pausedFor: this._limit?.pausedFor() ?? 0,
      unread: this.unread,
    };
    const opts = { detail, bubbles: true, composed: true };
    this.dispatchEvent(new CustomEvent('updated', opts));
  }

  scheduleUpdate() {
    this._flushTimer ??= setTimeout(() => this.updateList(), FLUSH_DELAY);
  }

  // Reports the pause every second until it ends.
  tickPause() {
    clearTimeout(this._tickTimer);
    this.updateList();
    const pausedFor = this._limit?.pausedFor() ?? 0;
    this._tickTimer = pausedFor > 0
      ? setTimeout(() => this.tickPause(), Math.min(TICK, pausedFor))
      : undefined;
  }

  setDefault() {
    this.cancelSearch();
    clearTimeout(this._flushTimer);
    this._flushTimer = undefined;
    this._searchRun = new AbortController();
    this._term = undefined;
    this._items = [];
    this._unread = undefined;
    this._limit = undefined;
    this._pattern = undefined;
    this._readPaths = new Set();
  }

  async getLimit(path) {
    return getPathLimiter(path);
  }

  async getSource(run) {
    if (!this._limit) return (await getNx2Api()).source;
    return getPacedSource({ limit: this._limit, signal: run.signal, onPause: this.tickPause });
  }

  async getSearchScope(startPath, pacedSource) {
    return getSearchScope({
      startPath,
      getBrowseItems: () => this.browseItems,
      pacedSource,
    });
  }

  async getMatches(startPath, term) {
    const run = this._searchRun;
    this._pattern = getSearchPattern({ term, caseSensitive: this._caseSensitive });
    this._limit = await this.getLimit(startPath);
    if (this._searchRun !== run) return;
    const source = await this.getSource(run);
    let scope;
    try {
      scope = await this.getSearchScope(startPath, this._limit && source);
    } catch (error) {
      if (isAbort(error)) return;
      throw this._limit && error instanceof TypeError ? new Error(SITE_BUSY) : error;
    }
    if (this._searchRun !== run) return;
    await this.scan({ run, source, ...scope });
  }

  async resume() {
    const run = this._searchRun;
    if (!run || !this._unread) return;
    const { folders, files } = this._unread;
    this._unread = undefined;
    this.updateList();
    await this.scan({ run, source: await this.getSource(run), paths: folders, files });
  }

  async scan({ run, source, paths, files }) {
    const { _limit: limit, _pattern: pattern } = this;
    const unread = { files: [], folders: [], busy: false };

    const getFile = async (file) => {
      try {
        const resp = await source.get(file.path);
        if (resp.status === 404) return undefined;
        if (!resp.ok) return { error: 'fetch error', busy: resp.status === 429 };
        const text = await resp.text();
        if (this._searchRun !== run) return undefined;
        this._readPaths.add(file.path);
        const filename = file.path.split('/').pop();
        const matchContext = getMatchContext({ text, filename, pattern });
        if (matchContext.snippets.length || matchContext.filenameMatch) {
          this._items.push({ ...file, name: getResultName(file, this.fullpath), matchContext });
          this.scheduleUpdate();
        }
        return undefined;
      } catch (error) {
        if (isAbort(error)) return undefined;
        return { error: 'fetch error', busy: error instanceof TypeError };
      }
    };

    const searchFile = async (file) => {
      if (this._searchRun !== run || !isSearchable(file.path)) return;
      // A resumed folder lists files that were already read.
      if (this._readPaths.has(file.path)) return;
      // Paced reads have already waited out 429s, so only legacy reads retry at once.
      const result = limit
        ? await getFile(file)
        : await withRetry({
          fn: () => getFile(file),
          path: file.path,
          retries: 4,
          isCancelled: () => this._searchRun !== run,
        });
      if (!result?.error || this._searchRun !== run) return;
      unread.files.push(file);
      if (limit && result.busy) unread.busy = true;
    };

    // The crawl doesn't wait for the files it is given, so read them here.
    const queue = new Queue(searchFile);
    const fileReads = files.map((file) => queue.push(file));
    const crawling = crawl({
      path: paths,
      callback: searchFile,
      throttle: 10,
      ...(limit && {
        concurrent: 4,
        limit: await getListLimit({ limit, onPause: this.tickPause }),
      }),
    });
    this._cancelCrawl = crawling.cancelCrawl;
    await Promise.all([crawling.results, ...fileReads]);
    if (this._searchRun !== run) return;
    (crawling.getListErrors?.() ?? []).forEach(({ path, status }) => {
      unread.folders.push(path);
      if (limit && (status === 429 || status === 0)) unread.busy = true;
    });
    if (unread.files.length || unread.folders.length) this._unread = unread;
    this.updateList();
  }

  async search(startPath, term) {
    this._term = term;
    await this.getMatches(startPath, term);
  }

  async replaceMatches({ replacement }) {
    const run = this._searchRun;
    if (!run) return { cancelled: true };
    if (!this._term || typeof replacement !== 'string') {
      throw new Error('A search query and replacement text are required.');
    }
    const pattern = getSearchPattern({ term: this._term, caseSensitive: this._caseSensitive });
    const { _limit: limit } = this;
    const source = await this.getSource(run);
    let replaced = 0;
    let skipped = 0;
    const errors = [];

    const replaceFile = async (file) => {
      if (this._searchRun !== run) return { cancelled: true };
      let message;
      const fn = async () => {
        try {
          const getResp = await source.get(file.path);
          if (!getResp.ok) throw new Error(`Could not read file (${getResp.status}).`);
          const text = await getResp.text();
          if (this._searchRun !== run) return { cancelled: true };
          const replacedText = text.replaceAll(pattern, () => replacement);
          if (replacedText === text) return { skipped: true };
          const postResp = await source.save(file.path, { body: new Blob([replacedText]) });
          if (!postResp.ok) return { error: `Could not save file (${postResp.status}).` };
          return { replaced: true };
        } catch (error) {
          message = error.message;
          throw error;
        }
      };
      // Paced files wait out pauses without the timeout, which would report a failure while
      // the save still goes out. Legacy files retry only thrown read failures.
      const result = limit
        ? await fn().catch((error) => (isAbort(error) ? { cancelled: true } : { error: 'bad result' }))
        : await withRetry({
          fn,
          path: file.path,
          timeout: 60000,
          retries: 3,
          shouldRetry: (res) => res?.error === 'bad result',
          isCancelled: () => this._searchRun !== run,
        });
      return result.error ? { path: file.path, error: message || result.error } : result;
    };

    const queue = new Queue(async (file) => {
      const result = await replaceFile(file);
      if (result.replaced) replaced += 1;
      else if (result.skipped) skipped += 1;
      else if (result.error) errors.push(result);
    }, 10);
    const targets = this._items.filter((item) => item.matchContext?.snippets.length);
    await Promise.all(targets.map((match) => queue.push(match)));
    if (this._searchRun !== run) return { cancelled: true };
    return { replaced, skipped, errors };
  }
}
