import { getNx } from '../../scripts/utils.js';

// Same rule as nx2 chat-ao getOrgId, so plugins and Coworker use the same org.
export function imsOrgFromProfile(profile) {
  return profile?.projectedProductContext
    ?.find((ctx) => ctx.prodCtx?.owningEntity)?.prodCtx.owningEntity;
}

export async function getImsOrg() {
  try {
    const { loadIms } = await import(`${getNx()}/utils/ims.js`);
    return imsOrgFromProfile(await loadIms());
  } catch {
    return undefined;
  }
}
