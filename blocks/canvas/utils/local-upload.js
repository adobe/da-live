import { getNx2 } from '../../../scripts/utils.js';

export const LOCAL_UPLOAD_DISABLED_MESSAGE = 'Image uploads are turned off for this site. Add images from AEM Assets.';

/**
 * Site config `aem.assets.disableLocalUpload`: images come from AEM Assets only. It only
 * applies with AEM Assets configured (the repository config is null otherwise), so a site
 * is never left without a way to add images.
 * @returns {Promise<boolean>}
 */
export async function isLocalUploadDisabled(orgSite) {
  const { org, site } = orgSite ?? {};
  if (!org || !site) return false;
  try {
    const { getRepositoryConfig } = await import(`${getNx2()}/utils/aem-assets/repository-config.js`);
    return (await getRepositoryConfig(org, site))?.disableLocalUpload === true;
  } catch {
    // An unreadable config keeps today's behavior: uploads allowed.
    return false;
  }
}
