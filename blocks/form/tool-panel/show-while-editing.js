/**
 * Offers the tools panel only while the editor shows a loaded form, since its views
 * describe that form. The panel closes while the editor picks a schema or shows an
 * error, and reopens once a form loads if it was open. A panel left open last time
 * opens with the first form that loads.
 *
 * @param {HTMLElement} editor The `ew-form-editor` element, which has an `editing`
 *   attribute while it shows a loaded form.
 * @param {object} tools The tools panel.
 * @param {boolean} tools.restore Whether the panel was open last time, or closed here
 *   to reopen.
 * @param {(reopen: boolean) => void} tools.remember Keeps whether the panel was closed
 *   here to reopen, for the next visit.
 * @param {(callback: (open: boolean) => void) => void} tools.subscribe Calls back
 *   with whether the panel is open, now and on every change.
 * @param {() => void} tools.open Opens the panel.
 * @param {() => void} tools.close Closes the panel.
 */
export default function showToolsWhileEditing(editor, tools) {
  const { restore, remember, subscribe, open, close } = tools;
  let isOpen = false;
  let reopen = restore;

  const setReopen = (value) => {
    reopen = value;
    remember(value);
  };

  const sync = () => {
    if (!editor.hasAttribute('editing')) {
      if (isOpen) {
        setReopen(true);
        close();
      }
    } else if (reopen && !isOpen) {
      setReopen(false);
      open();
    }
  };

  subscribe((nowOpen) => {
    isOpen = nowOpen;
    sync();
  });
  new MutationObserver(sync).observe(editor, { attributes: true, attributeFilter: ['editing'] });
}
