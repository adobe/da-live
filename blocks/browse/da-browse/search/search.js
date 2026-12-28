import { getNx, getNx2Api, getPathPause } from '../../../../scripts/utils.js';
import { getSearchPattern, getMatchContext } from './utils.js';
import {
  getSearchScope,
  withRetry,
  isSearchable,
  getResultName,
} from '../shared/search.js';

const { crawl, Queue } = await import(`${getNx()}/public/utils/tree.js`);

const FLUSH_DELAY = 50;
const TICK = 1000;

const isAbort = (error) => error?.name === 'AbortError';

// Helix 6 calls wait out 429s in daFetch; the signal stops a wait when the search is cancelled.
const getCancellableSource = ({ source, signal }) => ({
  get: (path) => source.get(path, { opts: { signal } }),
  save: (path, extras) => source.save(path, { ...extras, opts: { signal } }),
});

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
    this.unwatchPause();
  }

  unwatchPause() {
    this._stopWatching?.();
    this._stopWatching = undefined;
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
      pausedFor: this._pause?.pausedFor() ?? 0,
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
    const pausedFor = this._pause?.pausedFor() ?? 0;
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
    this._pause = undefined;
    this._pattern = undefined;
    this._readPaths = new Set();
  }

  // Reports the site's pauses while the run's task waits on them.
  async watchPause(run, task) {
    if (this._pause) {
      this._stopWatching ??= this._pause.onPause(this.tickPause);
      if (this._pause.pausedFor()) this.tickPause();
    }
    try {
      return await task();
    } finally {
      if (this._searchRun === run) this.unwatchPause();
    }
  }

  async getSource(run) {
    const { source } = await getNx2Api();
    return this._pause ? getCancellableSource({ source, signal: run.signal }) : source;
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
    this._pause = await getPathPause(startPath);
    if (this._searchRun !== run) return;
    const source = await this.getSource(run);
    await this.watchPause(run, async () => {
      let scope;
      try {
        scope = await this.getSearchScope(startPath, this._pause && source);
      } catch (error) {
        if (isAbort(error)) return;
        throw error;
      }
      if (this._searchRun !== run) return;
      await this.scan({ run, source, ...scope });
    });
  }

  async resume() {
    const run = this._searchRun;
    if (!run || !this._unread) return;
    const { folders, files } = this._unread;
    this._unread = undefined;
    this.updateList();
    const source = await this.getSource(run);
    await this.watchPause(run, () => this.scan({ run, source, paths: folders, files }));
  }

  async scan({ run, source, paths, files }) {
    const { _pause: pause, _pattern: pattern } = this;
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
        return { error: 'fetch error' };
      }
    };

    const searchFile = async (file) => {
      if (this._searchRun !== run || !isSearchable(file.path)) return;
      // A resumed folder lists files that were already read.
      if (this._readPaths.has(file.path)) return;
      // Helix 6 reads have already waited out 429s, so only legacy reads retry at once.
      const result = pause
        ? await getFile(file)
        : await withRetry({
          fn: () => getFile(file),
          path: file.path,
          retries: 4,
          isCancelled: () => this._searchRun !== run,
        });
      if (!result?.error || this._searchRun !== run) return;
      unread.files.push(file);
      if (pause && result.busy) unread.busy = true;
    };

    // The crawl doesn't wait for the files it is given, so read them here.
    const queue = new Queue(searchFile);
    const fileReads = files.map((file) => queue.push(file));
    const crawling = crawl({
      path: paths,
      callback: searchFile,
      throttle: 10,
      ...(pause && { concurrent: 4 }),
    });
    this._cancelCrawl = crawling.cancelCrawl;
    await Promise.all([crawling.results, ...fileReads]);
    if (this._searchRun !== run) return;
    (crawling.getListErrors?.() ?? []).forEach(({ path, status }) => {
      unread.folders.push(path);
      if (pause && status === 429) unread.busy = true;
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
    const { _pause: pause } = this;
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
      // Helix 6 files wait out pauses without the timeout, which would report a failure while
      // the save still goes out. Legacy files retry only thrown read failures.
      const result = pause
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
    await this.watchPause(run, () => Promise.all(targets.map((match) => queue.push(match))));
    if (this._searchRun !== run) return { cancelled: true };
    return { replaced, skipped, errors };
  }
}
