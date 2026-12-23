import { expect } from '@esm-bundle/chai';
import { setNx, getNx } from '../../../../scripts/utils.js';
import { imsOrgFromProfile, getImsOrg } from '../../../../blocks/shared/ims-org.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });
const { setImsResult } = await import(`${getNx()}/utils/ims.js`);

const ORG = '0123456789ABCDEF01234567@AdobeOrg';

describe('ims-org', () => {
  afterEach(() => setImsResult(undefined));

  it('returns the first product context that names an owning org', () => {
    const profile = {
      projectedProductContext: [
        { prodCtx: { serviceCode: 'dma_tartan' } },
        { prodCtx: { serviceCode: 'dma_aem_cloud', owningEntity: ORG } },
        { prodCtx: { owningEntity: 'OTHER@AdobeOrg' } },
      ],
    };
    expect(imsOrgFromProfile(profile)).to.equal(ORG);
  });

  it('returns undefined without a profile or an owning org', () => {
    expect(imsOrgFromProfile(undefined)).to.be.undefined;
    expect(imsOrgFromProfile({ anonymous: true })).to.be.undefined;
    expect(imsOrgFromProfile({ projectedProductContext: [{ prodCtx: {} }, {}] })).to.be.undefined;
  });

  it('reads the org from the nx IMS profile', async () => {
    setImsResult({ projectedProductContext: [{ prodCtx: { owningEntity: ORG } }] });
    expect(await getImsOrg()).to.equal(ORG);
  });

  it('resolves undefined when IMS fails', async () => {
    setImsResult({ then: (resolve, reject) => reject(new Error('IMS timeout')) });
    expect(await getImsOrg()).to.be.undefined;
  });
});
