import { expect } from '@esm-bundle/chai';
import { setNx } from '../../../../scripts/utils.js';
import { canReadSiteConfig, canEditSiteConfig, canEditOrgConfig, fetchDaConfigs, getConfigPermissions } from '../../../../blocks/shared/utils.js';

// The deployed nx2 may predate getConfigPermissions; da-live must still work.
setNx('/test/fixtures/stale/nx', { hostname: 'example.com' });

describe('fetchDaConfigs with an nx2 that has no getConfigPermissions', () => {
  let savedFetch;
  beforeEach(() => { savedFetch = window.fetch; });
  afterEach(() => { window.fetch = savedFetch; });

  it('can read hlx6 config without trusting a stale adapter fake write grant', async () => {
    window.fetch = async (url) => {
      if (String(url).includes('/ping/')) {
        return new Response('', { headers: { 'x-api-upgrade-available': 'true' } });
      }
      if (String(url).endsWith('/status/')) {
        return new Response(JSON.stringify({ config: { permissions: ['read-redacted'] } }));
      }
      return new Response(JSON.stringify({ config: [] }), { headers: { 'x-da-actions': '/x=read,write' } });
    };
    expect(await canReadSiteConfig('stale-hlx6', 'site')).to.be.true;
    expect(await canEditSiteConfig('stale-hlx6', 'site')).to.be.false;
  });

  it('still offers config settings to a user with write access on a legacy org', async () => {
    window.fetch = async (url) => {
      if (String(url).includes('/ping/')) return new Response('');
      return new Response(JSON.stringify({ data: [] }), { headers: { 'x-da-actions': '/x=read,write' } });
    };
    expect(await canEditOrgConfig('stale-legacy')).to.be.true;
  });

  it('hides config settings from a read-only user', async () => {
    window.fetch = async (url) => {
      if (String(url).includes('/ping/')) return new Response('');
      return new Response(JSON.stringify({ data: [] }), { headers: { 'x-da-actions': '/x=read' } });
    };
    expect(await canEditOrgConfig('stale-readonly')).to.be.false;
  });

  it('returns the configs and their permissions', async () => {
    window.fetch = async (url) => {
      if (String(url).includes('/ping/')) return new Response('');
      return new Response(JSON.stringify({ data: [{ key: 'k', value: 'v' }] }), { headers: { 'x-da-actions': '/x=read' } });
    };
    const [orgConfig, siteConfig] = await Promise.all(fetchDaConfigs({ org: 'stale-configs', site: 'site' }));
    expect(orgConfig).to.deep.equal({ data: [{ key: 'k', value: 'v' }] });
    expect(siteConfig).to.deep.equal({ data: [{ key: 'k', value: 'v' }] });
    expect(getConfigPermissions(siteConfig)).to.deep.equal(['read']);
  });
});
