// An nx2 deployed before getConfigPermissions existed: no permissions export.
import { config } from './api.js';

export const fetchDaConfigs = ({ org, site }) => {
  const load = async (s) => {
    const resp = await config.get({ org, site: s });
    return resp.ok ? resp.json() : { error: 'Error loading', status: resp.status };
  };
  return site ? [load(), load(site)] : [load()];
};
