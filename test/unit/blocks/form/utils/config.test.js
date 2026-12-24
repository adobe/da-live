import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import { getNx2 } from '../../../../../scripts/utils.js';
import { JSON_PREVIEW_KEY, OPEN_URL_KEYS, fillOpenUrl, getOpenUrls, isJsonPreviewEnabled } from '../../../../../blocks/form/utils/config.js';

// Same URL as the block's import, so the test drives the instance the block uses.
const { getConfigValue } = await import(`${getNx2()}/utils/daConfig.js`);

describe('isJsonPreviewEnabled', () => {
  afterEach(() => getConfigValue.reset());

  it('reads the JSON preview key for the given org and site', async () => {
    await isJsonPreviewEnabled({ org: 'org', site: 'site' });
    expect(getConfigValue.calledOnceWith({ org: 'org', site: 'site', key: JSON_PREVIEW_KEY }))
      .to.equal(true);
  });

  it('returns false when the key is "false", ignoring case and whitespace', async () => {
    getConfigValue.resolves(' FALSE ');
    expect(await isJsonPreviewEnabled({ org: 'org' })).to.equal(false);
  });

  it('returns true when the key is set to anything else', async () => {
    getConfigValue.resolves('true');
    expect(await isJsonPreviewEnabled({ org: 'org' })).to.equal(true);
  });

  it('returns true when the key is missing or the config fails to load', async () => {
    getConfigValue.resolves(undefined);
    expect(await isJsonPreviewEnabled({ org: 'org' })).to.equal(true);
  });
});

/* eslint-disable no-template-curly-in-string -- the URL templates use these placeholders */
describe('fillOpenUrl', () => {
  it('fills path, slug and schema, and leaves ${aemPath} for the Send button', () => {
    const values = { path: '/hotels/paris', slug: 'paris', schema: 'hotel' };
    expect(fillOpenUrl('https://a.b/${schema}/${slug}?p=${path}&x=${aemPath}', values))
      .to.equal('https://a.b/hotel/paris?p=/hotels/paris&x=${aemPath}');
  });
});

describe('getOpenUrls', () => {
  afterEach(() => getConfigValue.reset());

  const values = { path: '/hotels/paris', slug: 'paris', schema: 'hotel' };
  const configWith = (byKey) => getConfigValue.callsFake(async ({ key }) => byKey[key]);

  it('reads both keys for the org and site and fills them', async () => {
    configWith({
      [OPEN_URL_KEYS['preview-url']]: ' https://app.example/${slug}?preview=true ',
      [OPEN_URL_KEYS['live-url']]: 'https://app.example/${slug}',
    });
    expect(await getOpenUrls({ org: 'org', site: 'site', values })).to.deep.equal({
      'preview-url': 'https://app.example/paris?preview=true',
      'live-url': 'https://app.example/paris',
    });
    expect(getConfigValue.calledWith({ org: 'org', site: 'site', key: OPEN_URL_KEYS['live-url'] })).to.equal(true);
  });

  it('keeps the default page when a key is missing', async () => {
    configWith({ [OPEN_URL_KEYS['live-url']]: 'https://app.example/${slug}' });
    expect(await getOpenUrls({ org: 'org', site: 'site', values })).to.deep.equal({ 'live-url': 'https://app.example/paris' });
  });

  it('ignores anything but an https:// URL', async () => {
    configWith({
      [OPEN_URL_KEYS['preview-url']]: 'data:text/html,x',
      [OPEN_URL_KEYS['live-url']]: '/hotels/${slug}',
    });
    expect(await getOpenUrls({ org: 'org', site: 'site', values })).to.deep.equal({});
  });
});
