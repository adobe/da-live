import { getNx, getNx2Api } from '../../../../scripts/utils.js';
import { isValidSiteIdentifier } from '../../../shared/site-origin.js';
import { daFetch } from '../../../shared/utils.js';

const { DA_ADMIN } = await import(`${getNx()}/utils/utils.js`);

export function normalizeSourcePath(path) {
  if (!path || typeof path !== 'string') return null;
  const trimmed = path.replace(/^\//, '').trim();
  return trimmed || null;
}

export async function buildSourceUrl(path, context = {}) {
  const trimmed = normalizeSourcePath(path);
  if (!trimmed) return null;
  const [org, site, ...parts] = trimmed.split('/');
  if (!isValidSiteIdentifier(org) || !isValidSiteIdentifier(site) || !parts.length
    || (context.org && context.org !== org) || (context.repo && context.repo !== site)) return null;
  try {
    if (trimmed.split('/').some((part) => {
      const decoded = decodeURIComponent(part);
      return decoded === '.' || decoded === '..' || /[/\\%?#]/.test(decoded);
    })) return null;
  } catch {
    return null;
  }
  const { AEM_API, isHlx6 } = await getNx2Api();
  const upgraded = await isHlx6(org, site);
  const base = upgraded ? AEM_API : DA_ADMIN;
  const prefix = upgraded ? `/${org}/sites/${site}/source/` : `/source/${org}/${site}/`;
  const url = new URL(`${base}${prefix}${parts.join('/')}.html`);
  if (url.origin !== new URL(base).origin || !url.pathname.startsWith(prefix)
    || url.search || url.hash) return null;
  return url.href;
}

// da-admin keeps da-live's own fetcher, which reads the token live and retries once on a 401.
// nx2's is the one that allowlists api.aem.live for the bearer.
export async function checkDoc(sourceUrl) {
  if (sourceUrl.startsWith(DA_ADMIN)) return daFetch(sourceUrl, { method: 'HEAD' });
  const { daFetch: nx2Fetch } = await getNx2Api();
  return nx2Fetch({ url: sourceUrl, opts: { method: 'HEAD' } });
}
