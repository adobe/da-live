import { getNx2Api } from '../../scripts/utils.js';

// Source writes use path permissions, not configuration roles. Helix 6 exposes the effective
// preview permissions in status; DA exposes actions even for files that do not exist yet.
export async function canEditSource(org, site, path) {
  try {
    if (!org || !site || !path?.startsWith('/')) throw new TypeError('A source scope and absolute path are required');
    const api = await getNx2Api();
    if (await api.isHlx6(org, site)) {
      const webPath = path.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
      const response = await api.daFetch({
        url: `https://api.aem.live/${org}/sites/${site}/status${webPath}`,
        opts: { cache: 'no-store' },
      });
      if ([401, 403].includes(response.status)) return false;
      if (!response.ok) throw new Error(`Could not read source status (${response.status})`);
      const status = await response.json();
      return Array.isArray(status.preview?.permissions) && status.preview.permissions.includes('write');
    }
    const response = await api.source.get({ org, site, path, cachebust: true });
    if ([401, 403].includes(response.status)) return false;
    if (!response.ok && response.status !== 404) {
      throw new Error(`Could not read source access (${response.status})`);
    }
    return response.headers.get('x-da-actions')?.split('=').pop().split(',')
      .some((action) => action.trim() === 'write') ?? false;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('Could not check source write access', error);
    return false;
  }
}
