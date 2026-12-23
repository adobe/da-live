import { getNx2Api } from '../../scripts/utils.js';

async function getHlx6Status(api, { org, site, path }) {
  const webPath = path.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
  // The status of /page.md is the one of /page.
  if (/\.md$/i.test(webPath)) return Response.json({});
  return api.status.get({ org, site, path: webPath, opts: { cache: 'no-store' } });
}

// DA reports what the user may do with the source itself. Helix 6 has it in the status, so the
// response of `read` gets its `permissions` from there. A status that can't be read answers a
// failed response with a `loadError`: read-only would look like a missing permission.
export async function readWithPermissions({ org, site, path }, read) {
  const api = await getNx2Api();
  if (!await api.isHlx6(org, site)) return read();
  const [resp, statusResp] = await Promise.all([
    read(),
    getHlx6Status(api, { org, site, path }).catch(() => ({})),
  ]);
  if (!resp.ok && resp.status !== 404) return resp;
  if ([401, 403].includes(statusResp.status)) return statusResp;
  const { data, status, error } = await api.asJson(statusResp);
  if (error || !data) {
    return Object.assign(new Response(null, { status: 503 }), {
      permissions: ['read'],
      loadError: `Could not load the document${status ? ` (${status})` : ''}`,
    });
  }
  resp.permissions = data.preview?.permissions ?? ['read'];
  return resp;
}

// Source writes use path permissions, not configuration roles. Helix 6 exposes the effective
// preview permissions in status; DA exposes actions even for files that do not exist yet.
export async function canEditSource(org, site, path) {
  try {
    if (!org || !site || !path?.startsWith('/')) throw new TypeError('A source scope and absolute path are required');
    const api = await getNx2Api();
    if (await api.isHlx6(org, site)) {
      const response = await getHlx6Status(api, { org, site, path });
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
