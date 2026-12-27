import { fetchDaConfigs, getFirstSheet } from '../../../shared/utils.js';
import { parseEditorPathRule } from '../../../shared/da-file-item/edit-path.js';

async function getConfSheet(org, site) {
  const configs = await Promise.all(fetchDaConfigs({ org, site }));
  const rows = configs.filter(Boolean).reverse().flatMap((c) => getFirstSheet(c) || []);
  return rows.length ? rows : null;
}

export async function getUeUrl(ueConf, previewUrl) {
  const UE_PREFIX = 'https://experience.adobe.com/#/{{DX_ORG}}/aem/editor/canvas/';
  const { value } = ueConf;
  if (!value) return null;
  const dxOrg = value.split('/').find((split) => split.startsWith('@'));
  if (!dxOrg) return null;
  const prefix = UE_PREFIX.replace('{{DX_ORG}}', dxOrg);
  // TODO: INFRA
  let ueDomain = previewUrl.replace('https://', '').replace('.aem.', '.ue.da.');
  ueDomain = window.location.origin === 'https://da.page' ? ueDomain.replace('.ue.da.live', '.ue.da.page') : ueDomain;
  return `${prefix}${ueDomain}`;
}

export async function getQeUrl(previewUrl) {
  const finalUrl = previewUrl
    .replace('.aem.live', '.aem.page')
    .replace(/\/index$/, '/');
  return `${finalUrl}?quick-edit=on`;
}

export default async function getExternalUrl(org, repo, previewUrl) {
  const confSheet = await getConfSheet(org, repo);
  const qeConf = confSheet?.find((row) => row.key === 'quick-edit' && row.value.split(',').find((split) => split.startsWith(repo)));
  if (qeConf) return getQeUrl(previewUrl);
  const ueConf = confSheet?.find((row) => row.key === 'editor.path');
  const rule = ueConf && parseEditorPathRule(ueConf.value);
  if (rule?.editor) return getUeUrl({ value: rule.editor }, previewUrl);
  return null;
}
