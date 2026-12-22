export async function getToolbarButtons({ toolbar }) {
  const buttons = toolbar.getByRole('button').filter({ visible: true })
    .and(toolbar.locator('button:not(:disabled)'));
  // Playwright enumerates same-root buttons before nested shadow-root buttons.
  // Walk the rendered tree independently to preserve picker/menu placement.
  const names = await buttons.evaluateAll((elements) => {
    if (!elements.length) return [];
    const indices = new Map(elements.map((element, index) => [element, index]));
    let root = elements[0];
    while (root && root.getAttribute('role') !== 'toolbar') {
      root = root.assignedSlot || root.parentElement || root.getRootNode().host;
    }
    if (!root) throw new Error('Toolbar buttons must belong to a toolbar.');
    const ordered = [];
    const visit = (element) => {
      if (indices.has(element)) ordered.push(indices.get(element));
      let children = element.shadowRoot?.children || element.children;
      if (element.localName === 'slot') {
        const assigned = element.assignedElements({ flatten: true });
        if (assigned.length) children = assigned;
      }
      [...children].forEach(visit);
    };
    visit(root);
    if (ordered.length !== elements.length || new Set(ordered).size !== elements.length) {
      throw new Error('Cannot resolve every toolbar button in composed order.');
    }
    return ordered.map((index) => {
      const element = elements[index];
      const labelledBy = (element.getAttribute('aria-labelledby') || '').split(/\s+/)
        .map((id) => element.getRootNode().getElementById(id)?.textContent || '').join(' ').trim();
      return (element.getAttribute('aria-label') || labelledBy || element.innerText).trim()
        .replace(/\s+/g, ' ');
    });
  });
  if (names.some((name) => !name) || new Set(names).size !== names.length) {
    throw new Error('Toolbar controls require distinct accessible names for stable focus assertions.');
  }
  // Index locators can retarget when a lazy render adds another same-root button.
  return names.map((name) => ({
    name,
    button: toolbar.getByRole('button', { name, exact: true })
      .filter({ visible: true }).and(toolbar.locator('button:not(:disabled)')),
  }));
}

// Passed to locator.evaluate: inspect the focused control and its composed
// ancestors because nx-picker's focus ring is drawn on a wrapping element.
export function getFocusStyles(element) {
  const styles = [];
  for (let node = element; node; node = node.parentElement || node.getRootNode().host) {
    const { outlineStyle, outlineWidth, outlineColor, boxShadow } = getComputedStyle(node);
    styles.push({ outlineStyle, outlineWidth, outlineColor, boxShadow });
    if (node.getAttribute('role') === 'toolbar') break;
  }
  return styles;
}

export function hasVisibleFocusChange({ before, after }) {
  return after.some((style, index) => {
    const changed = JSON.stringify(style) !== JSON.stringify(before[index]);
    const outline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0
      && !['transparent', 'rgba(0, 0, 0, 0)'].includes(style.outlineColor);
    const shadow = style.boxShadow !== 'none';
    return changed && (outline || shadow);
  });
}

export function containsDeepFocus(element, { allowBrowserChrome = false } = {}) {
  // Native Chromium dialogs may put focus in browser chrome between the last
  // and first controls. That is not focus escaping into the background page.
  if (allowBrowserChrome && !document.hasFocus()
    && [document.body, document.documentElement].includes(document.activeElement)) return true;
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  // Follow the composed tree, including slotted dialog fields/actions.
  for (let node = active; node; node = node.assignedSlot
    || node.parentElement || node.getRootNode().host) {
    if (node === element) return true;
  }
  return false;
}
