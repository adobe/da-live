import { getNx2Api } from '../../../scripts/utils.js';

/**
 * nx2 caches the Helix 6 check of a site. Checks these legacy sites up front, so that a test
 * records only the requests it is about. Call it after setNx().
 */
export default async function checkLegacySites(...sites) {
  const savedFetch = window.fetch;
  window.fetch = async () => new Response('');
  try {
    const { isHlx6 } = await getNx2Api();
    await Promise.all(sites.map((site) => isHlx6(...site.split('/'))));
  } finally {
    window.fetch = savedFetch;
  }
}
