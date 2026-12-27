const ROOT_RELATIVE_PATH_PATTERN = /^\/(?![/\\\s])/;
const LOCAL_HTTP_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const EXTERNAL_WINDOW_TARGET = '_blank';
const EXTERNAL_WINDOW_FEATURES = 'noopener,noreferrer';

export function resolveExternalUrl(source) {
  if (typeof source !== 'string') {
    return undefined;
  }

  const trimmed = source.trim();
  if (!trimmed) {
    return undefined;
  }

  if (ROOT_RELATIVE_PATH_PATTERN.test(trimmed)) {
    return trimmed;
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }

  const isHttps = parsed.protocol === 'https:';
  const isLocalHttp = parsed.protocol === 'http:' && LOCAL_HTTP_HOSTS.has(parsed.hostname);
  return isHttps || isLocalHttp ? parsed.href : undefined;
}

export function openExternalUrl(source, context) {
  const url = resolveExternalUrl(source);
  if (!url) {
    // eslint-disable-next-line no-console
    console.warn('Skipped external link with invalid URL.', { ...context, source });
    return false;
  }

  window.open(url, EXTERNAL_WINDOW_TARGET, EXTERNAL_WINDOW_FEATURES);
  return true;
}
