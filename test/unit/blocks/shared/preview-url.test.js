import { expect } from '@esm-bundle/chai';
import { setNx } from '../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });

let getRenderableSrc;

const context = { org: 'org', repo: 'repo', path: '/org/repo/page' };

before(async () => {
  ({ getRenderableSrc } = await import('../../../../blocks/shared/preview-url.js'));
});

describe('getRenderableSrc', () => {
  // the same origin the canvas fetches its preview cookie from, which is stage off da.live
  it('rewrites a relative media src to the origin the canvas logged into', () => {
    expect(getRenderableSrc('./media_123.png', context)).to.equal(
      'https://main--repo--org.stage-preview.da.live/media_123.png',
    );
  });

  it('answers null for a src that is not on the media bus', () => {
    expect(getRenderableSrc('https://example.com/foo.png', context)).to.equal(null);
    expect(getRenderableSrc('/media_123.png', context)).to.equal(null);
    expect(getRenderableSrc(null, context)).to.equal(null);
  });

  it('answers null when the context names no site', () => {
    expect(getRenderableSrc('./media_123.png', { org: 'org' })).to.equal(null);
    expect(getRenderableSrc('./media_123.png', null)).to.equal(null);
  });
});
