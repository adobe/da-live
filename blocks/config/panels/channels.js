import { DEVICES, validateChannelUrl } from '../../form/preview/channels.js';
import { validator, required } from '../editors/validators.js';

export const validateRow = validator({
  label: required('Enter a channel label.'),
  url: validateChannelUrl,
  device: (value) => value && !Object.hasOwn(DEVICES, value.toLowerCase())
    && 'Choose phone, tablet, desktop, kiosk, or car.',
});

export default {
  kind: 'rows',
  idKey: 'label',
  idOf: (row) => JSON.stringify([row.schema ?? '', row.label]),
  noun: 'channel',
  description: 'Live preview destinations for structured content on this site. '
    + 'Channels replace the legacy previews sheet when present.',
  validate: validateRow,
  columns: [
    {
      key: 'label',
      label: 'Label',
      hint: 'Name shown in the preview channel picker.',
      required: true,
      placeholder: 'Website',
    },
    {
      key: 'schema',
      label: 'Schema',
      hint: 'Exact schema name, or leave empty to apply to every schema.',
      placeholder: 'article',
    },
    {
      key: 'url',
      label: 'URL',
      hint: 'HTTPS only. Tokens: {org}, {site}, {path}, {slug}, {tier}, {tld}. '
        + '{path} includes the leading slash; {tld} is page for preview and live for live.',
      required: true,
      placeholder: 'https://main--{site}--{org}.aem.{tld}{path}',
    },
    {
      key: 'device',
      label: 'Device',
      hint: 'Initial preview viewport.',
      options: Object.keys(DEVICES).map((value) => ({
        value,
        label: value[0].toUpperCase() + value.slice(1),
      })),
      emptyLabel: 'Phone (default)',
      display: (row) => {
        const device = String(row.device || 'phone').trim().toLowerCase();
        return device[0].toUpperCase() + device.slice(1);
      },
    },
  ],
};
