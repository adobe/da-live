// `editor.sheetRichText` in the `data` sheet, as read by blocks/sheet/utils/config.js.
// Site overrides org.

export default {
  description: 'Choose how authors edit sheets.',
  fields: [
    {
      key: 'editor.sheetRichText',
      label: 'Rich text in cells',
      hint: 'Let authors format a cell with headings, lists, links and more. The cell is saved as HTML.',
      // Only `true` turns it on, so `false` lets a site override an org `true`.
      options: [{ value: 'true', label: 'On' }, { value: 'false', label: 'Off' }],
      emptyLabel: 'Default (off)',
    },
  ],
};
