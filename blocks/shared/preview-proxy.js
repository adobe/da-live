import { getLivePreviewUrl } from './constants.js';
import { loginForContentUrl } from './content-login.js';
import { livePreviewLogin } from './utils.js';

const AEM_HOST = /\.aem\.(page|live)$/;
const CONTENT_HOSTS = new Set(['content.da.live', 'stage-content.da.live']);
const ADMIN_HOSTS = new Set(['admin.da.live', 'stage-admin.da.live']);

function isPreviewHost(hostname) {
  return hostname.endsWith('.preview.da.live')
    || hostname.endsWith('.stage-preview.da.live')
    || hostname.endsWith('.localhost');
}

function parseBranchHost(hostname) {
  const [branch, site, orgWithDomain] = hostname.split('--');
  if (!branch || !site || !orgWithDomain) return null;
  const [org] = orgWithDomain.split('.');
  if (!org) return null;
  return { org, site, branch };
}

function buildPreviewUrl({
  org, site, branch, pathname, search = '', hash = '', getUrl = getLivePreviewUrl,
}) {
  return `${getUrl(org, site, branch)}${pathname}${search}${hash}`;
}

function resolvePreviewProxyDetails(input, fallback) {
  if (typeof input !== 'string' || !input) return { url: input };
  if (input.startsWith('#') || input.includes('.svg#')) return { url: input };

  const branch = fallback.branch || 'main';
  const { getUrl } = fallback;

  if (input.startsWith('/')) {
    const { org, site } = fallback;
    if (!org || !site) return { url: input };
    return {
      url: buildPreviewUrl({ org, site, branch, pathname: input, getUrl }),
      org,
      site,
      branch,
      pathname: input,
    };
  }

  try {
    const url = new URL(input);
    const hosted = parseBranchHost(url.hostname);
    const { pathname, search, hash } = url;
    if (hosted && (AEM_HOST.test(url.hostname) || isPreviewHost(url.hostname))) {
      return {
        url: buildPreviewUrl({ ...hosted, pathname, search, hash, getUrl }),
        ...hosted,
        pathname,
      };
    }

    if (CONTENT_HOSTS.has(url.hostname)) {
      const [, org, site, ...rest] = url.pathname.split('/');
      if (!org || !site) return { url: input };
      const targetPath = `/${rest.join('/')}`;
      return {
        url: buildPreviewUrl({
          org, site, branch, pathname: targetPath, search: url.search, hash: url.hash, getUrl,
        }),
        org,
        site,
        branch,
        pathname: targetPath,
      };
    }

    if (ADMIN_HOSTS.has(url.hostname)) {
      const [, , org, site, ...rest] = url.pathname.split('/');
      if (!org || !site) return { url: input };
      const targetPath = `/${rest.join('/')}`;
      return {
        url: buildPreviewUrl({
          org, site, branch, pathname: targetPath, search: url.search, hash: url.hash, getUrl,
        }),
        org,
        site,
        branch,
        pathname: targetPath,
      };
    }
  } catch {
    return { url: input };
  }

  return { url: input };
}

/**
 * Resolve a plugin/extension URL to its DA preview proxy equivalent.
 * When `fallback.currentOrg` is set, URLs belonging to a different org are
 * returned unchanged: the user may not have access to that org, and a public
 * cross-org plugin keeps working at its original URL.
 */
export function getPreviewProxyDetails(input, fallback = {}) {
  const details = resolvePreviewProxyDetails(input, fallback);
  const { currentOrg } = fallback;
  if (currentOrg && details.org && details.org.toLowerCase() !== currentOrg.toLowerCase()) {
    return { url: input };
  }
  return details;
}

export function toPreviewProxyUrl(input, fallback) {
  return getPreviewProxyDetails(input, fallback).url;
}

/** Return whether a proxy session was established; callers must not cache a refusal. */
export async function ensurePreviewProxySession(url, fallback = {}) {
  const { org, site, branch } = getPreviewProxyDetails(url, fallback);
  if (!org || !site) {
    // Another org's DA content url stays as it is
    await loginForContentUrl(url);
    return false;
  }
  return livePreviewLogin(org, site, branch, fallback.getUrl);
}
