import { getLivePreviewUrl } from './constants.js';
import { livePreviewLogin } from './utils.js';

const AEM_HOST = /\.aem\.(page|live)$/;
const CONTENT_HOSTS = new Set(['content.da.live', 'stage-content.da.live']);
const ADMIN_HOSTS = new Set(['admin.da.live', 'stage-admin.da.live']);
const API_ORIGIN = 'https://api.aem.live';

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

/**
 * Parse a Helix 6 source URL: https://api.aem.live/{org}/sites/{site}/source/{path}
 * Lowercase, like the paths DA stored: the API doesn't lowercase folders.
 */
export function parseApiSourceUrl({ origin, pathname }) {
  const [, org, sites, site, route, ...rest] = pathname.toLowerCase().split('/');
  if (origin !== API_ORIGIN || sites !== 'sites' || route !== 'source' || !org || !site) return null;
  return { org, site, pathname: `/${rest.join('/')}` };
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

    const apiSource = parseApiSourceUrl(url);
    if (apiSource) {
      // The proxy composes a page from its source only without .html.
      const details = { ...apiSource, branch, pathname: apiSource.pathname.replace(/\.html$/i, '') };
      return { url: buildPreviewUrl({ ...details, search, hash, getUrl }), ...details };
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
 * cross-org plugin keeps working at its original URL. A Helix 6 source URL
 * only works with a token, so it becomes the URL of its preview.
 */
export function getPreviewProxyDetails(input, fallback = {}) {
  const details = resolvePreviewProxyDetails(input, fallback);
  const { currentOrg } = fallback;
  if (currentOrg && details.org && details.org.toLowerCase() !== currentOrg.toLowerCase()) {
    if (!input.startsWith(`${API_ORIGIN}/`)) return { url: input };
    const getUrl = (org, site) => `https://main--${site}--${org}.aem.page`;
    return { url: resolvePreviewProxyDetails(input, { getUrl }).url };
  }
  return details;
}

export function toPreviewProxyUrl(input, fallback) {
  return getPreviewProxyDetails(input, fallback).url;
}

/** Return whether a proxy session was established; callers must not cache a refusal. */
export async function ensurePreviewProxySession(url, fallback = {}) {
  const { org, site, branch } = getPreviewProxyDetails(url, fallback);
  if (!org || !site) return false;
  return livePreviewLogin(org, site, branch, fallback.getUrl);
}

/**
 * An <img> can't send the token that the Helix 6 API asks for. Moves such icons of sheet rows to
 * the preview proxy, which takes a cookie.
 */
export async function proxyApiIcons(rows, fallback) {
  const proxied = rows.map((row) => (String(row.icon).startsWith(`${API_ORIGIN}/`)
    ? { ...row, icon: toPreviewProxyUrl(row.icon, fallback) } : row));
  const origins = new Set(proxied.filter((row, i) => row !== rows[i])
    .map(({ icon }) => new URL(icon).origin));
  await Promise.all([...origins].map((origin) => ensurePreviewProxySession(origin, fallback)));
  return proxied;
}
