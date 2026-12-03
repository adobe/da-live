import { expect } from '@esm-bundle/chai';
import { listAll, listFolders, listSites } from '../../../../blocks/config/folder-picker/api.js';

describe('config folder picker API', () => {
  const errorMessage = async (promise) => {
    try {
      await promise;
      return '';
    } catch (error) {
      return error.message;
    }
  };

  it('lists all sites and folders across continuation pages', async () => {
    const calls = [];
    const source = {
      list: async (params) => {
        calls.push(params);
        if (params.continuationToken) {
          return {
            ok: true,
            items: [{ name: 'beta' }, { name: 'page', ext: 'html' }],
            continuationToken: null,
          };
        }
        return {
          ok: true,
          items: [{ name: 'zeta' }, { name: 'alpha' }, { name: 'doc', ext: 'json' }],
          continuationToken: 'next',
        };
      },
    };

    expect(await listSites(source, 'org')).to.deep.equal(['alpha', 'beta', 'zeta']);
    expect(await listFolders(source, 'org', 'site', '/docs')).to.deep.equal([
      { name: 'alpha' }, { name: 'beta' }, { name: 'zeta' },
    ]);
    expect(calls.some(({ path }) => path === '/docs')).to.equal(true);
  });

  it('surfaces failed and repeated-page listings instead of treating them as empty', async () => {
    expect(await errorMessage(listAll(
      { list: async () => ({ ok: false, items: [] }) },
      { org: 'org' },
    ))).to.include('Unable to load folders');

    const repeated = { list: async () => ({ ok: true, items: [], continuationToken: 'same' }) };
    expect(await errorMessage(listAll(repeated, { org: 'org' })))
      .to.include('repeated continuation token');
  });
});
