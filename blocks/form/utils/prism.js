let prismLoading;

/**
 * Loads Prism with its JSON grammar, the form's syntax highlighter, once. Its theme is
 * `prism.css` next to this module.
 * @returns {Promise<object>} Prism.
 */
export async function loadPrism() {
  if (window.Prism) return window.Prism;
  if (!prismLoading) {
    prismLoading = (async () => {
      await import('../deps/prism.js');
      await import('../deps/prism-json.min.js');
      return window.Prism;
    })();
  }
  return prismLoading;
}
