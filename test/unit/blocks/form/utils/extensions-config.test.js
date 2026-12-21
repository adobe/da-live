import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import { setDaConfigs } from '../../../../fixtures/nx/utils/daConfig.js';
import { appliesTo, fetchFormExtensions, toExtension } from '../../../../../blocks/form/utils/extensions-config.js';

const ctx = { org: 'org', site: 'site' };
const sheet = (data) => ({ 'sc-library': { data } });

describe('form extensions config', () => {
  afterEach(() => setDaConfigs([]));

  it('reads the library columns, and a full view with its schemas and group', () => {
    const ext = toExtension({
      title: ' Product Preview ', path: '/tools/product.html', icon: '/icons/product.svg', experience: 'full-view', schemas: 'roast, menu ,', group: 'Previews',
    }, ctx);
    expect(ext).to.deep.equal({
      name: 'product-preview',
      title: 'Product Preview',
      sources: ['https://main--site--org.aem.live/tools/product.html'],
      icon: '/icons/product.svg',
      experience: 'view',
      schemas: ['roast', 'menu'],
      org: 'org',
      layout: 'full',
      group: 'Previews',
    });
  });

  it('reads a split view, and defaults to a panel', () => {
    const a = { title: 'A', path: 'https://a.example.com/' };
    expect(toExtension({ ...a, experience: 'split-view' }, ctx))
      .to.include({ experience: 'view', layout: 'split' });
    expect(toExtension({ ...a, group: 'G' }, ctx)).to.not.have.any.keys('layout', 'group');
    expect(toExtension(a, ctx).experience).to.equal('inline');
    expect(toExtension({ ...a, experience: 'view' }, ctx).experience).to.equal('inline');
    expect(toExtension({ title: 'A' }, ctx)).to.equal(null);
    expect(toExtension({ path: '/a' }, ctx)).to.equal(null);
  });

  it('skips a row whose ref is not the editor ref', () => {
    expect(toExtension({ title: 'A', path: '/a', ref: 'uat' }, ctx)).to.equal(null);
    expect(toExtension({ title: 'A', path: '/a', ref: 'main' }, ctx)).to.not.equal(null);
  });

  it('offers an extension without schemas for every schema', () => {
    expect(appliesTo({ schemas: [] }, 'roast')).to.equal(true);
    expect(appliesTo({ schemas: ['menu'] }, 'roast')).to.equal(false);
    expect(appliesTo({ schemas: ['menu'] }, 'menu')).to.equal(true);
  });

  it('lets a site row replace the org row of the same title', async () => {
    setDaConfigs([
      sheet([{ title: 'Preview', path: 'https://org.example.com/' }, { title: 'Org only', path: 'https://o.example.com/' }]),
      { ':sheetname': 'sc-library', data: [{ title: 'preview', path: 'https://site.example.com/' }] },
    ]);
    const exts = await fetchFormExtensions(ctx);
    expect(exts.map(({ name, sources }) => [name, sources[0]])).to.deep.equal([
      ['preview', 'https://site.example.com/'],
      ['org-only', 'https://o.example.com/'],
    ]);
  });

  it('ignores the library sheet, missing sites and unreadable configs', async () => {
    setDaConfigs([{ library: { data: [{ title: 'Plugin', path: 'https://p.example.com/' }] } }, { error: 'nope' }]);
    expect(await fetchFormExtensions(ctx)).to.deep.equal([]);
    expect(await fetchFormExtensions({ org: 'org' })).to.deep.equal([]);
    setDaConfigs([Promise.reject(new Error('offline'))]);
    expect(await fetchFormExtensions(ctx)).to.deep.equal([]);
  });
});
