// The `experience` values of `library` sheet plugin rows that belong to the structured content
// form. Only the form shows them; the document editors (canvas and classic) leave them out. Kept
// free of imports, so the classic editor can use it without loading the shared extension config.

/** A view of the form's header switch, next to Content and JSON Preview. */
export const SC_LIVE_PREVIEW = 'sc-live-preview';

/** A plugin in the form's tools panel. */
export const SC_TOOLBAR = 'sc-toolbar';

const FORM_EXPERIENCES = [SC_LIVE_PREVIEW, SC_TOOLBAR];

/**
 * Whether a plugin row, or the extension built from it, is for the structured content form.
 * @param {{ experience?: string }} row
 */
export function isFormExperience(row) {
  return FORM_EXPERIENCES.includes(row?.experience);
}
