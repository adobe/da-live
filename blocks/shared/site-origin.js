/**
 * The one place that turns org / site / ref into a `{ref}--{site}--{org}.{domain}`
 * origin. Each part becomes a host label, so anything other than [a-z0-9_-]
 * could point the request (and any token sent with it) at another host.
 * Mirrors da-nx nx2/utils/site-origin.js — keep the two in sync.
 */

/**
 * @param {unknown} value
 * @returns {boolean} True when the value is safe as one host label component
 */
export const isValidSiteIdentifier = (value) => typeof value === 'string' && /^[a-z0-9_-]+$/i.test(value);

/**
 * @param {Object} opts
 * @param {string} opts.org
 * @param {string} opts.site
 * @param {string} [opts.ref] - defaults to 'main'
 * @param {string} opts.domain - e.g. 'preview.da.live', 'aem.live', 'localhost:3000'
 * @returns {string} The origin, e.g. https://main--site--org.preview.da.live
 * @throws {Error} 'Invalid site context' when any part could change the host
 */
export function getSiteOrigin({ org, site, ref = 'main', domain }) {
  if (![org, site, ref].every(isValidSiteIdentifier)) throw new Error('Invalid site context');
  const protocol = domain.startsWith('localhost') ? 'http' : 'https';
  const host = `${ref}--${site}--${org}.${domain}`;
  // Defense in depth: the parsed host must be exactly the one we built.
  if (new URL(`${protocol}://${host}`).host !== host.toLowerCase()) throw new Error('Invalid site context');
  return `${protocol}://${host}`;
}
