import { DA_ORIGIN, CON_ORIGIN, DA_ETC_ORIGIN, getLivePreviewUrl, AEM_ORIGIN } from './constants.js';
import { getNx, getNx2, getNx2Api } from '../../scripts/utils.js';

const DA_ORIGINS = ['https://da.live', 'https://da.page', 'https://admin.da.live', 'https://admin.da.page', 'https://stage-admin.da.live', 'https://content.da.live', 'http://localhost:8787'];
const AEM_API_ORIGIN = 'https://api.aem.live';
const AEM_ORIGINS = ['https://admin.hlx.page', 'https://admin.aem.live', AEM_API_ORIGIN];
const ETC_ORIGINS = ['https://stage-content.da.live', 'https://helix-snapshot-scheduler-ci.adobeaem.workers.dev', 'https://helix-snapshot-scheduler-prod.adobeaem.workers.dev'];
const ALLOWED_TOKEN = [...DA_ORIGINS, ...AEM_ORIGINS, ...ETC_ORIGINS];

let imsDetails;
let authMonitorAttached = false;

// Watch imslib's session for cross-tab sign-in/out. imslib persists its
// token in localStorage and other tabs' writes fire storage events here;
// re-check the live auth state on every storage change so we react
// regardless of which keys (nx-ims, imslib's own) flipped.
function attachAuthMonitor() {
  if (authMonitorAttached) return;
  authMonitorAttached = true;
  let wasAuthed = !!window.adobeIMS?.getAccessToken();
  window.addEventListener('storage', async () => {
    const isAuthed = !!window.adobeIMS?.getAccessToken();
    if (wasAuthed && !isAuthed) {
      const { showAuthBanner } = await import('./da-auth-banner/da-auth-banner.js');
      showAuthBanner();
      // Drop any open collab WS so the stale auth cached on the server side
      // can't keep authorizing persistence after the user signed out elsewhere.
      document.querySelector('da-content')?.wsProvider?.disconnect();
    } else if (!wasAuthed && isAuthed) {
      // Another tab signed back in — reload to pick up the fresh session.
      window.location.reload();
    }
    wasAuthed = isAuthed;
  });
}

export async function initIms() {
  if (imsDetails) return imsDetails;
  try {
    const { loadIms } = await import(`${getNx()}/utils/ims.js`);
    imsDetails = await loadIms();
    attachAuthMonitor();
    return imsDetails;
  } catch {
    return null;
  }
}

export async function getAuthToken() {
  if (!localStorage.getItem('nx-ims')) {
    return null;
  }
  // imslib auto-refreshes its internal token; reading it live avoids returning the
  // page-load snapshot that nx's loadIms() captured once in its onReady handler.
  if (window.adobeIMS?.getAccessToken) {
    return window.adobeIMS.getAccessToken()?.token || null;
  }
  const ims = await initIms();
  return ims?.accessToken?.token || null;
}

export const daFetch = async (url, opts = {}) => {
  opts.headers = opts.headers || {};
  const setBearer = (tok) => {
    const canToken = ALLOWED_TOKEN.some((origin) => new URL(url).origin === origin);
    if (!canToken) return;
    opts.headers.Authorization = `Bearer ${tok}`;
    if (AEM_ORIGINS.some((origin) => new URL(url).origin === origin)) {
      opts.headers['x-content-source-authorization'] = `Bearer ${tok}`;
    }
  };

  const accessToken = await getAuthToken();
  if (accessToken) setBearer(accessToken);

  let resp = await fetch(url, opts);

  if (resp.status === 401 && opts.noRedirect !== true
    && DA_ORIGINS.some((origin) => url.startsWith(origin))) {
    // Silent recovery: another tab may have just refreshed/signed in. Ask imslib
    // for a fresh token and retry once before any user-visible disruption.
    let refreshed = null;
    try { await window.adobeIMS?.refreshToken?.(); } catch { /* ignore */ }
    refreshed = await getAuthToken();
    if (refreshed && refreshed !== accessToken) {
      setBearer(refreshed);
      resp = await fetch(url, opts);
    }
    if (resp.status === 401) {
      if (refreshed || accessToken) {
        // eslint-disable-next-line no-console
        console.warn('You see the 404 page because you have no access to this page', url);
        window.location = `${window.location.origin}/not-found`;
        return { ok: false };
      }
      // eslint-disable-next-line no-console
      console.warn('You need to sign in because you are not authorized to access this page', url);
      const { showAuthBanner } = await import('./da-auth-banner/da-auth-banner.js');
      showAuthBanner();
    }
  }

  // TODO: Properly support 403 - DA Admin sometimes gives 401s and sometimes 403s.
  if (resp.status === 403) {
    return resp;
  }

  // If child actions header is present, use it.
  // This is a hint as to what can be done with the children.
  if (resp.headers?.get('x-da-child-actions')) {
    resp.permissions = resp.headers.get('x-da-child-actions').split('=').pop().split(',');
    return resp;
  }

  // Use the self actions hint if child actions are not present.
  if (resp.headers?.get('x-da-actions')) {
    resp.permissions = resp.headers?.get('x-da-actions')?.split('=').pop().split(',');
    return resp;
  }

  // Support legacy admin.role.all
  resp.permissions = ['read', 'write'];
  return resp;
};

export function etcFetch(href, api, options) {
  const url = `${DA_ETC_ORIGIN}/${api}?url=${encodeURIComponent(href)}`;
  const opts = options || {};
  return fetch(url, opts);
}

/* eslint-disable max-len */
/**
 * [admin] Unable to preview '.../page.md': source contains large image: error fetching resource at http.../hello: Image 1 exceeds allowed limit of 10.00MB
 * [admin] Unable to preview '.../doc.pdf': PDF is larger than 10MB: 24.0MB
 * [admin] Unable to preview '.../video.mp4': MP4 is longer than 2 minutes: 2m 44s
 * [admin] Unable to preview '.../video.mp4': MP4 has a higher bitrate than 300 KB/s: 494 kilobytes
 * [admin] not authenticated
 * [admin] not authorized
 */
/* eslint-enable max-len */
export function parseAemError(xError) {
  if (xError.includes('PDF')) {
    const [seg1, seg2] = xError.split(': ').slice(-2);
    return `${seg1}: ${seg2}`;
  }
  if (xError.includes('MP4')) {
    const [seg1] = xError.split(': ').slice(-2);
    return seg1;
  }
  if (xError.includes('Image')) {
    return xError.split(': ').pop().replace('.00', '');
  }
  return xError.replace('[admin] ', '');
}

/**
 * Publishes or previews a path via AEM.
 * @param {string} path - The path to save.
 * @param {'live'|'preview'} action - 'live' publishes, anything else previews.
 * @returns {Promise<object>} The AEM response body, or an { error } object on failure.
 */
export async function saveToAem(path, action) {
  const { aem } = await getNx2Api();
  const aemPath = path.toLowerCase();
  const call = action === 'live' ? aem.publish : aem.preview;
  const resp = await call(aemPath);
  if (!resp.ok) {
    const { status, headers } = resp;
    const authErr = [401, 403].some((s) => s === status);
    const message = authErr ? `Not authorized to ${action}` : `Error during ${action}`;
    const xerror = headers.get('x-error');
    const error = { action, status, type: 'error', message };
    if (xerror && !authErr) error.details = parseAemError(xerror);
    return { error };
  }
  return resp.json();
}

const SNAPSHOT_SCHEDULER_URL = 'https://helix-snapshot-scheduler-prod.adobeaem.workers.dev';

export async function getExistingSchedule(org, site, path) {
  try {
    const resp = await daFetch(`${SNAPSHOT_SCHEDULER_URL}/schedule/${org}/${site}?path=${encodeURIComponent(path)}`);
    if (!resp.ok) return null;
    return resp.json();
  } catch {
    return null;
  }
}

/**
 * Runs the preview-then-publish flow for a path. Always previews first;
 * when publishing, checks for an existing snapshot schedule unless skipped
 * and lets the caller decide whether to proceed via `opts.onScheduled`.
 * @param {string} path - The path to act on.
 * @param {'preview'|'live'} action - 'preview' stops after preview; 'live' also publishes.
 * @param {object} [opts]
 * @param {boolean} [opts.skipSchedule] - Skip the existing-schedule check before publishing.
 * @param {(schedule: object) => Promise<boolean>|boolean} [opts.onScheduled] - Called with the
 *   existing schedule when one is found; return true to proceed with publish anyway.
 * @returns {Promise<object>} The AEM response, `{ cancelled: true }`, or an `{ error }` object.
 */
export async function aemAction(path, action, opts = {}) {
  const previewJson = await saveToAem(path, 'preview');
  if (previewJson.error) return previewJson;
  if (action === 'preview') return previewJson;

  if (!opts.skipSchedule) {
    const [, org, site, ...rest] = path.toLowerCase().split('/');
    const pagePath = `/${rest.join('/')}`.replace(/\.html$/, '');
    const schedule = await getExistingSchedule(org, site, pagePath);
    if (schedule?.scheduled) {
      const proceed = opts.onScheduled ? await opts.onScheduled(schedule) : false;
      if (!proceed) return { cancelled: true };
    }
  }

  const liveJson = await saveToAem(path, 'live');
  if (liveJson.error) {
    const message = liveJson.error.message.replace(/ live$/, ' publish');
    return { ...liveJson, error: { ...liveJson.error, action: 'publish', message } };
  }
  return liveJson;
}

export async function saveToDa({ path, formData, blob, props, preview = false }) {
  if (!path || !path.startsWith('/') || path.includes('://')) return undefined;

  const opts = { method: 'PUT' };

  const form = formData || new FormData();
  if (blob || props) {
    if (blob) form.append('data', blob);
    if (props) form.append('props', JSON.stringify(props));
  }
  if ([...form.keys()].length) opts.body = form;

  const daResp = await daFetch(`${DA_ORIGIN}/source${path}`, opts);
  if (!daResp.ok) return undefined;
  if (!preview) return undefined;
  return aemAction(path, 'preview');
}

export const getSheetByIndex = (json, index = 0) => {
  if (!json) return undefined;
  if (json[':type'] !== 'multi-sheet') {
    return json.data;
  }
  return json[json[':names']?.[index]]?.data;
};

export const getSheetByName = (json, name) => {
  if (!json) return undefined;
  if (json[':type'] !== 'multi-sheet') {
    return json[':sheetname'] === name ? json.data : undefined;
  }
  return json[name]?.data;
};

export const getFirstSheet = (json) => getSheetByIndex(json, 0);

export function getEditorConfigs(configs) {
  const rows = configs.filter(Boolean).reverse().flatMap((config) => getFirstSheet(config) || []);
  return {
    editorConfs: rows.filter(({ key }) => key === 'editor.path').map(({ value }) => value),
    hidePublishConfs: rows.filter(({ key }) => key === 'editor.hidePublish').map(({ value }) => value),
    enforcePreflight: rows.some(({ key, value }) => key === 'editor.enforcePreflight' && `${value}`.toLowerCase() === 'true'),
  };
}

export function isValidHref(href) {
  if (typeof href !== 'string' || !href) return false;
  if (href.startsWith('/') && !href.startsWith('//')) return true;
  try {
    return new URL(href).protocol === 'https:';
  } catch {
    return false;
  }
}

export function getPostMessageTargetOrigin(url, fallback = '/') {
  try {
    return new URL(url, window.location.href).origin;
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(`Could not determine postMessage target origin for "${url}"`, e);
    return fallback;
  }
}

/** True for the requestId an SDK request carries when it expects an `sdkResponse`. */
export function isRequestId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 100;
}

/**
 * Answers a plugin's getSelection request. Requests with a requestId get an `sdkResponse` on the
 * port; older SDK copies send none and still get `sendSelection` on window or `error` on the port.
 */
export function replyToGetSelection({
  port, target, targetOrigin, requestId, html, error,
}) {
  if (isRequestId(requestId)) {
    const result = html ? { ok: true, html } : { ok: false, error };
    port.postMessage({ action: 'sdkResponse', requestId, result });
    return;
  }
  if (html) {
    target.postMessage({ action: 'sendSelection', details: html }, targetOrigin);
    return;
  }
  port.postMessage({ action: 'error', details: error });
}

export async function contentLogin(owner, repo) {
  try {
    const { accessToken } = await initIms();
    await fetch(`${CON_ORIGIN}/${owner}/${repo}/.gimme_cookie`, {
      credentials: 'include',
      headers: { Authorization: `Bearer ${accessToken.token}` },
    });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('Content Login failed', e);
  }
}

export async function livePreviewLogin(owner, repo, branch = 'main', getUrl = getLivePreviewUrl) {
  try {
    const token = await getAuthToken();
    if (!token) return false;
    const resp = await fetch(`${getUrl(owner, repo, branch)}/gimme_cookie`, {
      credentials: 'include',
      headers: { Authorization: `Bearer ${token}` },
    });
    return resp.ok;
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('Live Preview Login failed', e);
    return false;
  }
}

/**
 * Checks if the lockdownImages flag is enabled for the given owner.
 * When enabled, images are served through the live preview URL with authentication
 * instead of the public preview URL, preventing unauthorized access to images.
 * @param {string} owner - The owner identifier
 * @returns {Promise<boolean>} True if lockdownImages flag is enabled, false otherwise
 * @deprecated
 */
export async function checkLockdownImages(owner) {
  try {
    const { config: configApi } = await getNx2Api();
    const resp = await configApi.get({ org: owner });
    if (!resp.ok) return false;

    const config = await resp.json();

    // Check if flags sheet exists and has lockdownImages=true
    if (config.flags?.data) {
      const lockdownFlag = config.flags.data.find(
        (item) => item.key === 'lockdownImages' && item.value === 'true',
      );
      return !!lockdownFlag;
    }
    return false;
  } catch {
    return false;
  }
}

// Used until the deployed nx2 exports getConfigPermissions; remove once it does.
const localDaConfig = (() => {
  const configCache = {};
  const configPermissions = new WeakMap();

  const fetchConfig = async (org, site) => {
    const { config: configApi } = await getNx2Api();
    const error = `Error loading ${site ? `/${org}/${site}` : `/${org}`}`;
    let resp;
    try {
      resp = await configApi.get({ org, site });
    } catch (e) {
      if (e instanceof TypeError) return { error, status: 0 };
      throw e;
    }
    let result;
    if (!resp.ok) {
      result = { error, status: resp.status };
    } else {
      try {
        result = await resp.json();
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        result = { error, status: resp.status };
      }
    }
    if (result && typeof result === 'object') configPermissions.set(result, resp.permissions);
    return result;
  };

  const cacheConfig = (key, org, site) => {
    configCache[key] ??= fetchConfig(org, site).then(
      (result) => {
        if (result?.error) delete configCache[key];
        return result;
      },
      (e) => {
        delete configCache[key];
        throw e;
      },
    );
    return configCache[key];
  };

  return {
    getConfigPermissions: (json) => (json && typeof json === 'object' ? configPermissions.get(json) : undefined),
    fetchDaConfigs: ({ org, site }) => {
      const configs = [cacheConfig(`/${org}`, org)];
      if (site) configs.push(cacheConfig(`/${org}/${site}`, org, site));
      return configs;
    },
  };
})();

let nx2DaConfig;
const loadNx2DaConfig = async () => {
  if (!nx2DaConfig) {
    const nx2 = await import(`${getNx2()}/utils/daConfig.js`);
    nx2DaConfig = typeof nx2.getConfigPermissions === 'function' ? nx2 : localDaConfig;
  }
  return nx2DaConfig;
};

export function getConfigPermissions(config) {
  return nx2DaConfig?.getConfigPermissions(config);
}

/**
 * Fetches org and (optionally) site configs through nx2's shared, cached
 * `fetchDaConfigs`, so da-live and nx2 consumers (e.g. EW flags) reuse one request.
 * @param {object} params
 * @param {string} params.org - The org to fetch config for.
 * @param {string} [params.site] - The site to also fetch config for.
 * @returns {Promise[]} `[orgConfigPromise]`, or `[orgConfigPromise, siteConfigPromise]`
 *   when `site` is given (the org promise resolves to null for hlx6);
 *   `[Promise.resolve(null)]` when `org` is missing.
 */
export function fetchDaConfigs({ org, site }) {
  if (!org) return [Promise.resolve(null)];

  const configs = loadNx2DaConfig().then((nx2) => nx2.fetchDaConfigs({ org, site }));
  const settle = (config) => {
    // nx2 resolves network and JSON failures; da-live callers expect them to reject.
    if (config?.error && config.status === 0) throw new TypeError(config.error);
    if (config?.error && config.status >= 200 && config.status < 300) {
      throw new SyntaxError(config.error);
    }
    return config;
  };
  const orgConfig = (async () => {
    if (site) {
      const { isHlx6 } = await getNx2Api();
      if (await isHlx6(org, site)) return null;
    }
    return settle(await (await configs)[0]);
  })();

  if (!site) return [orgConfig];
  return [orgConfig, configs.then(([, siteConfig]) => siteConfig).then(settle)];
}

export const fetchConfigBusOptions = (() => {
  const inFlight = {};
  const ttl = 15 * 60 * 1000;

  const fetchOptions = async (org, site) => {
    const url = `${AEM_API_ORIGIN}/${org}/sites/${site}/config.json`;
    const opts = { method: 'GET', credentials: 'include' };
    const resp = await daFetch(url, opts);
    if (!resp.ok) throw new Error('Error loading site configuration');
    const config = await resp.json();
    const { version } = config.features?.rendering ?? {};
    if (version !== undefined) return { legacySectionMetadata: !(version >= 2) };

    return { legacySectionMetadata: !(new Date(config.created) >= new Date('2026-05-01')) };
  };

  return ({ org, site }) => {
    if (!org || !site) return Promise.resolve({ legacySectionMetadata: false });
    const path = `/${org}/${site}`;
    const key = `da-rendering-v2:${path}`;
    try {
      const cached = JSON.parse(localStorage.getItem(key));
      if (typeof cached?.enabled === 'boolean'
        && Number.isFinite(cached.expiresAt) && cached.expiresAt > Date.now()) {
        return Promise.resolve({ legacySectionMetadata: !cached.enabled });
      }
    } catch { /* Invalid or unavailable storage must not block preview rendering. */ }

    inFlight[path] ??= fetchOptions(org, site)
      .then((options) => {
        try {
          localStorage.setItem(key, JSON.stringify({
            enabled: !options.legacySectionMetadata,
            expiresAt: Date.now() + ttl,
          }));
        } catch { /* Caching is optional when storage is unavailable or full. */ }
        return options;
      })
      .catch(() => ({ legacySectionMetadata: false }))
      .finally(() => { delete inFlight[path]; });
    return inFlight[path];
  };
})();

/**
 * Resolves menu visibility, not editability. DA permission rules belong to the org;
 * hlx6 redacted config reads may omit the administrative policy entirely.
 */
export async function getSettingsAccess(org, site) {
  const noAccess = { configuration: false, permissions: false };
  if (!org) return noAccess;

  try {
    const api = await getNx2Api();
    const checkResponse = (resp) => {
      if (!resp || (!resp.ok && ![401, 403, 404].includes(resp.status))) {
        throw new Error(`Could not read configuration (${resp?.status ?? 'no response'})`);
      }
      return resp;
    };
    if (site && await api.isHlx6(org, site)) {
      const resp = checkResponse(await api.daFetch({ url: `${AEM_API_ORIGIN}/${org}/sites/${site}/config.json` }));
      if (!resp.ok) return noAccess;
      const config = await resp.json();
      if (!config || typeof config !== 'object' || Array.isArray(config)) {
        throw new TypeError('Invalid site configuration response');
      }
      return {
        configuration: true,
        permissions: !!config.access && Object.hasOwn(config.access, 'admin'),
      };
    }

    const canRead = async (scopeSite) => {
      try {
        const resp = checkResponse(await api.config.get({ org, site: scopeSite }));
        if (resp.ok) return true;
        const actions = resp.headers.get('x-da-actions')?.split('=').pop().split(',');
        return resp.status === 404 && !!actions?.some((action) => ['read', 'write'].includes(action));
      } catch (error) {
        // eslint-disable-next-line no-console
        console.warn('Could not check config access', error);
        return false;
      }
    };
    const [orgRead, siteRead] = await Promise.all([
      canRead(),
      site ? canRead(site) : null,
    ]);
    return { configuration: site ? siteRead : orgRead, permissions: orgRead };
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('Could not check settings access', error);
    return noAccess;
  }
}

/** Checks legacy org-config or hlx6 site-config write access. */
export async function canEditOrgConfig(org, site) {
  try {
    const hlx6 = site && await getNx2Api().then(({ isHlx6 }) => isHlx6(org, site));
    const configs = fetchDaConfigs({ org, site: hlx6 ? site : undefined });
    const config = await configs[hlx6 ? 1 : 0];
    if (config?.error && config.status !== 404) return false;
    return !!getConfigPermissions(config)?.includes('write');
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('Could not check config permissions', error);
    return false;
  }
}

export const getSidekickConfig = (() => {
  const configCache = {};

  // HLX6 sites serve sidekick config from api.aem.live; legacy DA sites
  // still use the admin.hlx.page sidekick endpoint.
  const fetchConfig = async (org, site) => {
    const { isHlx6 } = await getNx2Api();
    const hlx6 = await isHlx6(org, site);
    const url = hlx6
      ? `${AEM_API_ORIGIN}/${org}/sites/${site}/sidekick`
      : `${AEM_ORIGIN}/sidekick/${org}/${site}/main/config.json`;
    const resp = await daFetch(url, { method: 'GET' });
    if (!resp.ok) return undefined;
    try {
      return await resp.json();
    } catch {
      return undefined;
    }
  };

  return ({ org, site }) => {
    if (!site) return {};

    const path = `/${org}/${site}`;
    // Fetch new SK config if it doesn't exit
    configCache[path] ??= fetchConfig(org, site);

    return configCache[path];
  };
})();

export const getAemSiteToken = (() => {
  const tokenCache = {};

  const fetchToken = async (org, site) => {
    const { accessToken } = await initIms();
    const { token } = accessToken;

    const body = JSON.stringify({ org, site, accessToken: token });
    const opts = { method: 'POST', body, headers: { 'Content-Type': 'application/json' } };
    const resp = await fetch(`${AEM_ORIGIN}/auth/adobe/exchange`, opts);
    if (!resp.ok) return { error: `Error fetch AEM Site Token ${resp.status}` };
    return resp.json();
  };

  return ({ org, site }) => {
    const path = `/${org}/${site}`;
    // Fetch new token if it doesn't exit
    tokenCache[path] ??= fetchToken(org, site);

    return tokenCache[path];
  };
})();

export function formatDate(timestamp) {
  const rawDate = timestamp ? new Date(timestamp) : new Date();
  const date = rawDate.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
  const time = rawDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return { date, time };
}

export const NOT_PERMITTED_HINT = 'Please make sure you are logged in with the correct user and have selected the right Adobe org.';

export function openProfileMenu({ navSelector = 'nx-nav', profileSelector = 'nx-profile' } = {}) {
  const nav = document.querySelector(navSelector);
  const profile = nav?.shadowRoot?.querySelector(profileSelector);
  const menu = profile?.shadowRoot?.querySelector('[popover]');
  if (!menu?.showPopover) return false;
  if (!menu.matches(':popover-open')) menu.showPopover();
  // Programmatic showPopover() has no invoker, so focus stays on the page and
  // Tab skips the menu. Move focus in — preferring the org switcher, since the
  // not-permitted hint is usually resolved by picking another org.
  const target = menu.querySelector('.nx-menu-btn-org')
    ?? menu.querySelector('button, a[href], [tabindex]:not([tabindex="-1"])');
  target?.focus();
  return true;
}

export function delay(ms) {
  return new Promise((res) => { setTimeout(res, ms); });
}

// Replaces every character not in `allowed` with '-', then collapses any run
// of hyphens into a single '-'. Ensures a typed (or substituted) invalid
// character next to an existing hyphen does not produce a double hyphen.
// When `trimTrailing` is true, also strips any trailing non-alphanumeric
// characters so the name ends with an alphanumeric char. Use at finalization
// time (save/upload/rename submit), not on every keystroke, or the user will
// be unable to type a hyphen mid-name.
export function sanitizeName(value, { allowDot = false, trimTrailing = false } = {}) {
  const pattern = allowDot ? /[^a-zA-Z0-9.]/g : /[^a-zA-Z0-9]/g;
  let result = value
    .replaceAll(pattern, '-')
    .replaceAll(/-+/g, '-')
    .toLowerCase();
  if (trimTrailing) result = result.replace(/[^a-zA-Z0-9]+$/, '');
  return result;
}

// The minimal valid shape for a brand-new AEM document.
export const EMPTY_DOC = '<body><header></header><main><div></div></main><footer></footer></body>';
