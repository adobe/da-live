import { expect } from '@esm-bundle/chai';
import { isValidSiteIdentifier, getSiteOrigin } from '../../../../blocks/shared/site-origin.js';

const BAD = ['attacker.example/', 'a/b', 'a\\b', '.', '..', '%2f', 'a.b', 'a@b', 'a:b', 'a?b', 'a#b', ' a', 'a\n', ''];

describe('site-origin', () => {
  it('accepts single host label components only', () => {
    ['main', 'feat-1', 'my_repo', 'Adobe'].forEach((v) => expect(isValidSiteIdentifier(v)).to.be.true);
    [...BAD, undefined, null, 1].forEach((v) => expect(isValidSiteIdentifier(v)).to.be.false);
  });

  it('builds the origin for the given domain', () => {
    expect(getSiteOrigin({ org: 'org', site: 'site', domain: 'preview.da.live' }))
      .to.equal('https://main--site--org.preview.da.live');
    expect(getSiteOrigin({ org: 'Org', site: 'site', ref: 'Feat-1', domain: 'aem.live' }))
      .to.equal('https://Feat-1--site--Org.aem.live');
    expect(getSiteOrigin({ org: 'org', site: 'site', domain: 'localhost:8000' }))
      .to.equal('http://main--site--org.localhost:8000');
  });

  it('rejects any part that could change the host', () => {
    const domain = 'preview.da.live';
    BAD.forEach((v) => {
      expect(() => getSiteOrigin({ org: v, site: 's', domain })).to.throw('Invalid site context');
      expect(() => getSiteOrigin({ org: 'o', site: v, domain })).to.throw('Invalid site context');
      expect(() => getSiteOrigin({ org: 'o', site: 's', ref: v, domain })).to.throw('Invalid site context');
    });
  });
});
