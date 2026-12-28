import { getNx2Api } from '../../../../scripts/utils.js';

const DEFAULT_LOCALES = ['langstore'];

export const SITE_BUSY = 'Site busy, try again in a minute.';

export const isBusy = ({ status }) => status === 429 || status === 0;

const countOf = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

export function describeUnread({ files, folders }) {
  return [files && countOf(files, 'file'), folders && countOf(folders, 'folder')]
    .filter(Boolean).join(' and ');
}

export function getLocales(translate) {
  const locales = new Set(DEFAULT_LOCALES);

  translate?.languages?.data?.forEach((lang) => {
    lang.locales?.split(',').forEach((loc) => {
      const dir = loc.split('/').find((part) => part?.trim() !== '');
      if (dir) {
        locales.add(dir.trim());
      }
    });
  });

  return locales;
}

// The search lists the site itself: Browse can still show another folder.
async function listSite({ source, path }) {
  const items = new Map();
  let continuationToken;
  do {
    // eslint-disable-next-line no-await-in-loop
    const list = await source.list(path, { continuationToken });
    if (!list.ok) return { status: list.status };
    // Two pages of a listing can both have the same folder.
    list.items.forEach((item) => items.set(item.path, item));
    ({ continuationToken } = list);
  } while (continuationToken);
  return { items: [...items.values()] };
}

// pacedSource: the Helix 6 source whose 429s have already been waited out.
export async function getSearchScope({ startPath, pacedSource }) {
  const isSiteFolder = startPath.split('/').length === 3;
  if (!isSiteFolder) {
    return { paths: [startPath], files: [] };
  }

  const source = pacedSource ?? (await getNx2Api()).source;
  const resp = await source.get(`${startPath}/.da/translate.json`);
  // Without the locales, the search would also crawl every locale folder.
  if (pacedSource && resp.status === 429) throw new Error(SITE_BUSY);
  if (!resp.ok) {
    return { paths: [startPath], files: [] };
  }

  const translate = await resp.json();
  const locales = getLocales(translate);
  const { items, status } = await listSite({ source, path: startPath });
  if (!items) {
    throw new Error(pacedSource && status === 429 ? SITE_BUSY : `Could not list ${startPath} (${status}).`);
  }

  const paths = [];
  const files = [];

  items.forEach((item) => {
    if (!locales.has(item.name)) {
      if (item.ext) {
        files.push(item);
      } else {
        paths.push(item.path);
      }
    }
  });

  return { paths, files };
}

export function timeoutWrapper({ fn, timeout = 30000 }) {
  return new Promise((resolve) => {
    const loading = fn();

    const timedout = setTimeout(() => { resolve({ error: 'timeout' }); }, timeout);

    loading.then((result) => {
      clearTimeout(timedout);
      resolve(result);
    }).catch(() => {
      clearTimeout(timedout);
      resolve({ error: 'bad result' });
    });
  });
}

export const SEARCH_TYPES = ['.html', '.json', '.svg'];

export function isSearchable(path) {
  return SEARCH_TYPES.some((type) => path.endsWith(type));
}

export function getResultName(file, fullpath) {
  return file.path.replace(`.${file.ext}`, '').replace(fullpath, '');
}

// Runs fn under a timeout and retries while shouldRetry(result) holds.
export async function withRetry({
  fn,
  path,
  timeout = 30000,
  retries = 3,
  shouldRetry = (result) => result?.error,
  isCancelled,
}) {
  let result = await timeoutWrapper({ fn, timeout });
  for (let attempt = 0; attempt < retries; attempt += 1) {
    if (!shouldRetry(result) || isCancelled?.()) break;
    // eslint-disable-next-line no-console
    console.log(`retrying due to ${result.error}: ${path}`);
    // eslint-disable-next-line no-await-in-loop
    result = await timeoutWrapper({ fn, timeout });
  }
  return result;
}
