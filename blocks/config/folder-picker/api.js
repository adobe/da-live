export async function listAll(source, params) {
  const items = [];
  const seenTokens = new Set();
  let continuationToken;
  do {
    // eslint-disable-next-line no-await-in-loop
    const result = await source.list({ ...params, continuationToken });
    if (!result.ok) throw new Error('Unable to load folders. Check access and try again.');
    items.push(...result.items);
    continuationToken = result.continuationToken;
    if (continuationToken && seenTokens.has(continuationToken)) {
      throw new Error('Folder listing returned a repeated continuation token.');
    }
    if (continuationToken) seenTokens.add(continuationToken);
  } while (continuationToken);
  return items;
}

export async function listSites(source, org) {
  return (await listAll(source, { org }))
    .filter((item) => !item.ext)
    .map((item) => item.name)
    .sort((a, b) => a.localeCompare(b));
}

export async function listFolders(source, org, site, path = '') {
  return (await listAll(source, { org, site, path }))
    .filter((item) => !item.ext)
    .sort((a, b) => a.name.localeCompare(b.name));
}
