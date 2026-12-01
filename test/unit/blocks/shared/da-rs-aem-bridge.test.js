import { expect } from '@esm-bundle/chai';
import { toAemSiteUrl } from '../../../../blocks/shared/da-rs-aem-bridge.js';

const SITES = { 'demo/harbor': 'jelmini/harbor-demo' };

describe('da-rs AEM bridge', () => {
  it('maps admin preview, live, status and sidekick calls of a mapped site', () => {
    expect(toAemSiteUrl('https://admin.hlx.page/preview/demo/harbor/main/event-guide', SITES))
      .to.equal('https://admin.hlx.page/preview/jelmini/harbor-demo/main/event-guide');
    expect(toAemSiteUrl('https://admin.hlx.page/live/demo/harbor/main/*', SITES))
      .to.equal('https://admin.hlx.page/live/jelmini/harbor-demo/main/*');
    expect(toAemSiteUrl('https://admin.hlx.page/status/demo/harbor/main/a/b?editUrl=auto', SITES))
      .to.equal('https://admin.hlx.page/status/jelmini/harbor-demo/main/a/b?editUrl=auto');
    expect(toAemSiteUrl('https://admin.hlx.page/sidekick/demo/harbor/main/config.json', SITES))
      .to.equal('https://admin.hlx.page/sidekick/jelmini/harbor-demo/main/config.json');
  });

  it('leaves other sites, APIs and origins untouched', () => {
    expect(toAemSiteUrl('https://admin.hlx.page/preview/demo/other/main/x', SITES)).to.equal(null);
    expect(toAemSiteUrl('https://admin.hlx.page/config/demo/sites/harbor.json', SITES)).to.equal(null);
    expect(toAemSiteUrl('https://admin.hlx.page/ping/demo/harbor', SITES)).to.equal(null);
    expect(toAemSiteUrl('https://evil.example/preview/demo/harbor/main/x', SITES)).to.equal(null);
    expect(toAemSiteUrl('/relative', SITES)).to.equal(null);
  });
});
