import { DA_ORIGIN, CON_ORIGIN } from './constants.js';
import { daFetch } from './utils.js';
import { getNx2Api } from '../../scripts/utils.js';
import { getPreviewProxyDetails, parseApiSourceUrl } from './preview-proxy.js';

function getLibrarySourceUrl(input, context = {}) {
  let url;
  try {
    url = new URL(input);
  } catch {
    if (!input.startsWith('/') || !context.org || !context.site) return null;
    url = new URL(`${CON_ORIGIN}/${context.org}/${context.site}${input}`);
  }
  // The shared proxy resolver does not support legacy hlx hosts.
  if (/\.hlx\.(?:page|live)$/.test(url.hostname)) {
    url.hostname = url.hostname.replace('.hlx.', '.aem.');
  }
  if (/(?:^|-)admin\.da\.live$/.test(url.hostname) && !url.pathname.startsWith('/source/')) return null;
  const apiSource = parseApiSourceUrl(url);
  const details = apiSource ?? getPreviewProxyDetails(url.href, context);
  if (!details.org || !details.site) return null;
  let path = details.pathname.replace(/\.plain\.html$/i, '.html');
  if (!/\.[^/]+$/.test(path)) path += '.html';
  const contentOrigin = ['content.da.live', 'stage-content.da.live'].includes(url.hostname)
    ? url.origin : CON_ORIGIN;
  return {
    url: `${DA_ORIGIN}/source/${details.org}/${details.site}${path}${url.search}`,
    contentUrl: `${contentOrigin}/${details.org}/${details.site}${path}${url.search}`,
    // DA Admin lowercases the whole path. The Helix 6 API doesn't.
    hlx6: {
      org: details.org.toLowerCase(),
      site: details.site.toLowerCase(),
      path: path.toLowerCase(),
    },
    isDaUrl: /(?:^|-)(?:admin|content)\.da\.live$/.test(url.hostname),
    isApiUrl: Boolean(apiSource),
  };
}

// A failed check counts as a legacy site.
async function isHlx6Site({ org, site }) {
  try {
    const { isHlx6 } = await getNx2Api();
    return await isHlx6(org, site);
  } catch {
    return false;
  }
}

const getHlx6ContentUrl = ({ org, site, path }) => `https://main--${site}--${org}.aem.page${path}`;

export async function fetchLibrarySource(input, { context, skipRewrite = false } = {}) {
  const source = getLibrarySourceUrl(input, context);
  // A Helix 6 source URL needs no site check and has no other store to fall back to.
  if (source?.isApiUrl) {
    const { org, site, path } = source.hlx6;
    const resp = await daFetch(`https://api.aem.live/${org}/sites/${site}/source${path}`, { noRedirect: true });
    return { resp, usedFallback: false, contentUrl: getHlx6ContentUrl(source.hlx6) };
  }
  // Items of an AEM-only index skip the source, except DA URLs of a Helix 6 site.
  if (source && (!skipRewrite || source.isDaUrl) && await isHlx6Site(source.hlx6)) {
    const { org, site, path } = source.hlx6;
    const api = await getNx2Api();
    const resp = await api.source.get({ org, site, path });
    if (resp.status !== 404 || source.isDaUrl) {
      return { resp, usedFallback: false, contentUrl: getHlx6ContentUrl(source.hlx6) };
    }
  } else if (source && !skipRewrite) {
    const resp = await daFetch(source.url, { noRedirect: true });
    if (resp.status !== 404 || source.url === input) {
      return { resp, usedFallback: false, contentUrl: source.contentUrl };
    }
  }
  return {
    resp: await daFetch(input, { noRedirect: true }),
    usedFallback: skipRewrite || Boolean(source),
    contentUrl: input,
  };
}
