import { getNx2Api } from '../../scripts/utils.js';

const AEM_API = 'https://api.aem.live';
const pending = new Map();

// Share concurrent checks, but never retain permissions across later checks or account changes.
function shareRequest(key, load) {
  if (!pending.has(key)) {
    pending.set(key, load().finally(() => pending.delete(key)));
  }
  return pending.get(key);
}

function checkResponse(response) {
  if (!response || (!response.ok && ![401, 403, 404].includes(response.status))) {
    throw new Error(`Could not read configuration access (${response?.status ?? 'no response'})`);
  }
  return response;
}

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

async function loadScope(org, site) {
  return shareRequest(`config/${org}/${site || ''}`, async () => {
    const api = await getNx2Api();
    const hlx6 = !!site && await api.isHlx6(org, site);
    if (hlx6) {
      const response = checkResponse(await api.daFetch({
        url: `${AEM_API}/${org}/sites/${site}/config.json?aggregated=true`,
        opts: { cache: 'no-store' },
      }));
      if (!response.ok) return { hlx6, read: false };
      const config = await response.json();
      if (!isObject(config)) throw new TypeError('Invalid site configuration response');
      const policy = config.access?.admin;
      if (policy !== undefined && !isObject(policy)) {
        throw new TypeError('Invalid administrative access policy');
      }
      return { hlx6, read: true, policy };
    }

    const response = checkResponse(await api.config.get({ org, site }));
    const actions = response.headers.get('x-da-actions')?.split('=').pop().split(',')
      .map((action) => action.trim()) || [];
    const readable = response.ok
      || (response.status === 404 && actions.some((action) => ['read', 'write'].includes(action)));
    return { hlx6, read: readable, write: readable && actions.includes('write') };
  });
}

async function loadProfile(org, site) {
  return shareRequest(`profile/${org}/${site}`, async () => {
    const api = await getNx2Api();
    const query = new URLSearchParams({ org, site });
    const response = checkResponse(await api.daFetch({
      url: `${AEM_API}/profile?${query}`,
      opts: { cache: 'no-store' },
    }));
    if (!response.ok) return null;
    const { profile } = await response.json();
    if (!isObject(profile)) throw new TypeError('Invalid API user profile');
    if (profile.imsGroups !== undefined && !Array.isArray(profile.imsGroups)) {
      throw new TypeError('Invalid API user groups');
    }
    if (profile.roles !== undefined && (!Array.isArray(profile.roles)
      || profile.roles.some((role) => typeof role !== 'string'))) {
      throw new TypeError('Invalid API profile roles');
    }
    return profile;
  });
}

function hasRole(policy, profile, allowedRoles) {
  if (!profile) return false;
  if (profile.roles?.some((role) => allowedRoles.includes(role))) return true;
  if (!policy) return false;
  const identities = [
    profile.email, profile.user_id, profile.preferred_username, ...profile.imsGroups || [],
  ].filter((value) => typeof value === 'string' && value).map((value) => value.toLowerCase());
  if (!identities.length) throw new TypeError('API user profile has no identities');
  if (policy.role !== undefined && !isObject(policy.role)) {
    throw new TypeError('Invalid administrative role mapping');
  }
  const roles = policy.role || {};
  const list = (value) => (Array.isArray(value) ? value : [value]);

  // Content ACLs grant no config permissions, but their presence disables default roles.
  if (!Object.keys(roles).length && !Object.keys(policy.acl || {}).length) {
    const defaults = list(policy.defaultRole ?? profile.defaultRole);
    return defaults.some((role) => allowedRoles.includes(role));
  }
  return allowedRoles.some((role) => list(roles[role]).some((member) => {
    if (typeof member !== 'string' || member.endsWith('.json')) return false;
    const principal = member.toLowerCase();
    return principal === '*' || identities.some((identity) => (
      principal === identity || (identity.includes('@') && principal === `*@${identity.split('@')[1]}`)
    ));
  }));
}

async function checkAccess(org, site, resource, action) {
  if (!org) return false;
  try {
    if (resource === 'site' && !site) throw new TypeError('Site is required for a site configuration check');
    let scopeSite = resource === 'org' ? undefined : site;
    if (resource === 'policy' && site) {
      const api = await getNx2Api();
      if (!await api.isHlx6(org, site)) scopeSite = undefined;
    }
    const access = await loadScope(org, scopeSite);
    if (!access.read) return false;
    if (action === 'read' && (resource !== 'policy' || !access.hlx6 || access.policy)) return true;
    if (!access.hlx6) return access.write;
    const profile = await loadProfile(org, site);
    return hasRole(access.policy, profile, action === 'administer'
      ? ['admin', 'ops'] : ['admin', 'config_admin', 'ops']);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn(`Could not check ${resource} configuration ${action} access`, error);
    return false;
  }
}

/**
 * Positive access checks, not server-side authorization. Unconfirmed edit access is false.
 * Org config always means DA org CONFIG; site checks select DA or Helix 6 automatically.
 * Helix 6 reads may be redacted. Edits require an administrative role in the policy
 * or authenticated API profile; reading config or an empty policy grants no write access.
 */
export const canReadOrgConfig = (org) => checkAccess(org, undefined, 'org', 'read');
export const canEditOrgConfig = (org) => checkAccess(org, undefined, 'org', 'write');

// Keep transient failures distinct from denied access for callers rendering a site list.
export async function getSiteConfigReadState(org, site) {
  try {
    if (!org || !site) throw new TypeError('Org and site are required for a site configuration check');
    return (await loadScope(org, site)).read ? 'allowed' : 'denied';
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('Could not check site configuration read access', error);
    return 'error';
  }
}

export const canReadSiteConfig = async (org, site) => (
  await getSiteConfigReadState(org, site) === 'allowed'
);
export const canEditSiteConfig = (org, site) => checkAccess(org, site, 'site', 'write');

/** DA policies are org-owned, even from a site; Helix 6 policies belong to the selected site. */
export const canReadAccessPolicy = (org, site) => checkAccess(org, site, 'policy', 'read');

/** Allows ordinary policy edits, not protected Admin grants or API-key management on Helix 6. */
export const canEditAccessPolicy = (org, site) => checkAccess(org, site, 'policy', 'write');

/** Separates protected Admin-policy changes from the ordinary edits allowed to Config Admin. */
export const canAdministerAccessPolicy = (org, site) => checkAccess(org, site, 'policy', 'administer');
