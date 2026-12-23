import { listFolder } from '../../shared/daFiles.js';

// Folder listings shared by every explorer on the page (the Browse panel and the link
// picker), so opening one right after the other doesn't list the same folders again.
const TTL = 60 * 1000;
const entries = new Map();

/**
 * Lists a folder, reusing a listing fetched in the last minute unless `fresh` is set.
 * Concurrent requests for the same folder share one fetch; failures aren't cached.
 */
export function listFolderCached(fullpath, { fresh = false } = {}) {
  const hit = entries.get(fullpath);
  if (!fresh && hit && Date.now() - hit.time < TTL) return hit.result;
  const result = listFolder(fullpath).then((items) => {
    if (!Array.isArray(items) && entries.get(fullpath)?.result === result) {
      entries.delete(fullpath);
    }
    return items;
  });
  entries.set(fullpath, { result, time: Date.now() });
  return result;
}

export function clearFolderCache() {
  entries.clear();
}
