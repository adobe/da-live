import { createVersionHistoryView } from '../../../shared/version/version-history-view.js';

async function loadFormVersionAdapter() {
  const { formVersionAdapter } = await import('./form-version-adapter.js');
  return formVersionAdapter;
}

/** The form's Versions view: the shared version history, connected to the form. */
export default function createVersionsView() {
  return createVersionHistoryView({ loadAdapter: loadFormVersionAdapter });
}
