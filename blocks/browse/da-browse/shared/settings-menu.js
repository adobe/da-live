// Item ids are target URLs. Each app has its own read-access gate; the raw sheet stays last.
export function getSettingsMenuItems({ org, site, configuration = false, permissions = false }) {
  const path = site ? `/${org}/${site}` : `/${org}`;
  const sheet = { id: `/config#${path}/`, label: 'Config Sheet' };
  const items = [];
  if (configuration) {
    items.push({ id: `/config/edit#${path}`, label: 'Configuration', trailing: { type: 'badge', label: 'New' } });
  }
  if (permissions) items.push({ id: `/config/permissions#${path}`, label: 'Permissions' });
  if (items.length) items.push({ divider: true });
  return [...items, sheet];
}
