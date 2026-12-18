import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import { setDaConfigs } from '../../../../fixtures/nx/utils/daConfig.js';
import { appliesTo, fetchFormExtensions, toExtension } from '../../../../../blocks/form/utils/extensions-config.js';

const ctx = { org: 'org', site: 'site' };
const sheet = (data) => ({ 'structured-content-extensions': { data } });

describe('form extensions config', () => {
  afterEach(() => setDaConfigs([]));

  it('reads views with their schemas, layout and group', () => {
    const ext = toExtension({
      name: ' Kiosk Preview ', url: '/tools/kiosk.html', experience: 'view', schemas: 'roast, menu ,', layout: 'split', group: 'Previews',
    }, ctx);
    expect(ext).to.deep.equal({
      name: 'kiosk-preview',
      title: 'Kiosk Preview',
      sources: ['https://main--site--org.aem.live/tools/kiosk.html'],
      experience: 'view',
      schemas: ['roast', 'menu'],
      org: 'org',
      layout: 'split',
      group: 'Previews',
    });
  });

  it('defaults to a panel, and a view to both layouts', () => {
    expect(toExtension({ name: 'A', url: 'https://a.example.com/', layout: 'full', group: 'G' }, ctx))
      .to.not.have.any.keys('layout', 'group');
    expect(toExtension({ name: 'A', url: 'https://a.example.com/' }, ctx).experience).to.equal('inline');
    expect(toExtension({ name: 'A', url: 'https://a.example.com/', experience: 'view', layout: 'wide' }, ctx).layout).to.equal('both');
    expect(toExtension({ name: 'A' }, ctx)).to.equal(null);
    expect(toExtension({ url: '/a' }, ctx)).to.equal(null);
  });

  it('offers an extension without schemas for every schema', () => {
    expect(appliesTo({ schemas: [] }, 'roast')).to.equal(true);
    expect(appliesTo({ schemas: ['menu'] }, 'roast')).to.equal(false);
    expect(appliesTo({ schemas: ['menu'] }, 'menu')).to.equal(true);
  });

  it('lets a site row replace the org row of the same name', async () => {
    setDaConfigs([
      sheet([{ name: 'Preview', url: 'https://org.example.com/' }, { name: 'Org only', url: 'https://o.example.com/' }]),
      { ':sheetname': 'structured-content-extensions', data: [{ name: 'preview', url: 'https://site.example.com/' }] },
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
