import { expect } from '@esm-bundle/chai';
import { getBrowseComponent } from '../../../../blocks/browse/utils.js';

describe('Home landing toggle', () => {
  it('keeps existing Home unless landing is explicitly true', () => {
    ['', '?landing=false', '?landing=home', '?landing=', '?landing=TRUE'].forEach((search) => {
      expect(getBrowseComponent({ search })).to.equal('da-sites');
    });
  });

  it('opts Home into the landing surface alongside other parameters', () => {
    expect(getBrowseComponent({ search: '?nx=lpbg&landing=true' })).to.equal('da-landing');
  });

  it('keeps landing at a site root so its chat can use the site', () => {
    const pathDetails = { org: 'example', site: 'site', path: null };
    expect(getBrowseComponent({ search: '?landing=true', pathDetails })).to.equal('da-landing');
    ['', '?landing=false'].forEach((search) => {
      expect(getBrowseComponent({ search, pathDetails })).to.equal('da-browse');
    });
  });

  it('never replaces org or folder Browse with the landing surface', () => {
    [{ org: 'example', site: null, path: null }, { org: 'example', site: 'site', path: 'docs' }]
      .forEach((pathDetails) => {
        expect(getBrowseComponent({ search: '?landing=true', pathDetails })).to.equal('da-browse');
      });
  });
});
