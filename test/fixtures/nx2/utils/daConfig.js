// Test double for nx2/utils/daConfig.js. fetchDaConfigs/getConfigPermissions mirror
// the real module; tests set what getConfigValue resolves to.
import { stub } from 'sinon';
import { config } from './api.js';

export const getConfigValue = stub().resolves(undefined);

const configPermissions = new WeakMap();

export function getConfigPermissions(json) {
  return json && typeof json === 'object' ? configPermissions.get(json) : undefined;
}

export const fetchDaConfigs = (() => {
  const configCache = {};
  const isLoadError = (e) => e instanceof TypeError || e instanceof SyntaxError;

  const fetchConfig = async (org, site) => {
    const error = `Error loading ${site ? `/${org}/${site}` : `/${org}`}`;
    let resp;
    try {
      resp = await config.get({ org, site });
    } catch (e) {
      if (isLoadError(e)) return { error, status: 0 };
      throw e;
    }
    let result;
    if (!resp.ok) {
      result = { error, status: resp.status };
    } else {
      try {
        result = await resp.json();
      } catch (e) {
        if (!isLoadError(e)) throw e;
        result = { error, status: resp.status };
      }
    }
    if (result && typeof result === 'object') configPermissions.set(result, resp.permissions);
    return result;
  };

  const cacheConfig = (key, org, site) => {
    configCache[key] = fetchConfig(org, site).then(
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

  return ({ org, site }) => {
    if (!org) return [Promise.resolve(null)];
    configCache[`/${org}`] ??= cacheConfig(`/${org}`, org);
    const configs = [configCache[`/${org}`]];
    if (site) {
      configCache[`/${org}/${site}`] ??= cacheConfig(`/${org}/${site}`, org, site);
      configs.push(configCache[`/${org}/${site}`]);
    }
    return configs;
  };
})();
