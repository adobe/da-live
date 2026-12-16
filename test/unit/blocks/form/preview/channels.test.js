import { expect } from '@esm-bundle/chai';
import { normalizeChannels, resolveChannelUrl, validateChannel, validateChannelUrl } from '../../../../../blocks/form/preview/channels.js';

describe('form preview channels', () => {
  const generic = { label: 'Website', url: 'https://example.com{path}' };
  const article = { ...generic, label: 'Article', schema: 'article', device: 'tablet' };
  const product = { ...generic, label: 'Product', schema: 'product' };

  it('accepts array and legacy sheets without mutating config, and defaults the device', () => {
    [({ channels: [generic, article] }), ({ channels: { data: [generic, article] } })]
      .forEach((config) => {
        const before = structuredClone(config);
        expect(normalizeChannels(config, 'article')).to.deep.equal([
          { ...generic, schema: '', device: 'phone' }, article,
        ]);
        expect(config).to.deep.equal(before);
      });
  });

  it('uses previews only when channels is absent, not when empty or invalid', () => {
    expect(normalizeChannels({ previews: { data: [generic] } })).to.have.length(1);
    expect(normalizeChannels({ previews: [generic] })).to.have.length(1);
    expect(normalizeChannels({ channels: [], previews: [generic] })).to.deep.equal([]);
    expect(normalizeChannels({ channels: {}, previews: [generic] })).to.deep.equal([]);
    [undefined, {}, { channels: { data: 'invalid' } }].forEach((config) => {
      expect(normalizeChannels(config)).to.deep.equal([]);
    });
  });

  it('matches generic plus exact schemas and never shows another schema as fallback', () => {
    const config = { channels: [generic, article, product] };
    expect(normalizeChannels(config, 'article').map((row) => row.label))
      .to.deep.equal(['Website', 'Article']);
    expect(normalizeChannels(config, 'missing').map((row) => row.label))
      .to.deep.equal(['Website']);
    expect(normalizeChannels({ channels: [product] }, 'article')).to.deep.equal([]);
    expect(normalizeChannels({ channels: [article, product] })).to.deep.equal([]);
    expect(normalizeChannels(config, 'Article').map((row) => row.label)).to.deep.equal(['Website']);
  });

  it('trims fields and normalizes devices, ignoring invalid rows', () => {
    const valid = { label: ' Car ', url: ' https://example.com ', device: ' CAR ', schema: ' article ' };
    const invalid = [
      null, [], 'x', {}, { ...generic, label: ' ' }, { ...generic, label: 1 },
      { ...generic, device: 'watch' }, { ...generic, device: 'constructor' },
      { ...generic, device: 123 }, { ...generic, schema: 123 },
      { ...generic, url: 'http://localhost:3000' },
    ];
    expect(normalizeChannels({ channels: [...invalid, valid] }, 'article')).to.deep.equal([
      { label: 'Car', url: 'https://example.com', device: 'car', schema: 'article' },
    ]);
  });

  it('validates HTTPS templates, rejecting unknown tokens, malformed URLs and credentials', () => {
    [
      'http://example.com', 'http://localhost:3000', 'data:text/plain,preview', '//example.com',
      'https://', 'https://exa mple.com', 'https://example.com/{unknown}',
      'https://example.com/{path', 'https://example.com/{}', 'https://example.com/{{path}}',
      'https://user:pass@example.com', 'https://example.com\\@evil.com', '',
    ].forEach((url) => expect(validateChannelUrl(url), url).to.be.a('string').and.not.equal(''));
    expect(validateChannelUrl('https://main--{site}--{org}.aem.{tld}{path}?tier={tier}&id={slug}'))
      .to.equal('');
    expect(validateChannel(generic)).to.equal('');
    expect(validateChannel({ ...generic, device: 'tablet' })).to.equal('');
    expect(validateChannel({ ...generic, device: 'watch' })).not.to.equal('');
  });

  it('resolves all tokens repeatedly with preview and live defaults', () => {
    const channel = { url: 'https://{site}--{org}.aem.{tld}{path}?slug={slug}&tier={tier}&again={slug}' };
    const context = { org: 'acme', site: 'news', path: '/articles/story' };
    expect(resolveChannelUrl(channel, context))
      .to.equal('https://news--acme.aem.page/articles/story?slug=story&tier=preview&again=story');
    expect(resolveChannelUrl(channel, { ...context, tier: 'live' }))
      .to.equal('https://news--acme.aem.live/articles/story?slug=story&tier=live&again=story');
    expect(resolveChannelUrl(channel, { ...context, slug: 'other', tier: 'stage', tld: 'test' }))
      .to.equal('https://news--acme.aem.test/articles/story?slug=other&tier=stage&again=other');
  });

  it('fails closed for missing context or unsafe resolved URLs, but accepts fixed URLs', () => {
    expect(resolveChannelUrl(generic)).to.equal('');
    expect(resolveChannelUrl({ url: 'https://{org}.example.com' })).to.equal('');
    expect(resolveChannelUrl({ url: 'https://{org}.example.com' }, { org: 'u:p@evil' })).to.equal('');
    expect(resolveChannelUrl({ url: 'http://example.com' })).to.equal('');
    expect(resolveChannelUrl({ url: 'https://example.com' })).to.equal('https://example.com/');
    expect(resolveChannelUrl(null)).to.equal('');
  });
});
