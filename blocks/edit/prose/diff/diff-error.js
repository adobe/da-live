export function showDiffError(container) {
  if (!container?.isConnected || container.querySelector('.diff-load-error')) return;
  const alert = document.createElement('div');
  alert.className = 'diff-load-error';
  alert.setAttribute('role', 'alert');
  alert.textContent = 'Could not complete the merge action. Try again or reload the page.';
  container.prepend(alert);
}

export function clearDiffError(container) {
  container?.querySelector('.diff-load-error')?.remove();
}
