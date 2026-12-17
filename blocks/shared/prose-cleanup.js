// Dependency-free so da-nx's quick-edit iframe can import it without pulling in prose2aem's deps.
const iconRegex = /(?<!(?:https?|urn)[^\s<>]*):(#?[a-z_-]+[a-z\d]*):/gi; // matches icon pattern but not in URLs
const EDITOR_ARTIFACTS = [
  'img.ProseMirror-separator',
  '.ProseMirror-trailingBreak',
  '.ProseMirror-yjs-cursor',
  '.ProseMirror-gapcursor',
].join(', ');

export function removeEditorArtifacts(editor) {
  editor.querySelectorAll(EDITOR_ARTIFACTS).forEach((el) => el.remove());
}

function replaceIconsInTextNode(textNode, doc) {
  const text = textNode.nodeValue;
  if (!text.includes(':')) {
    return;
  }

  let lastIndex = 0;
  let fragment;

  for (const match of text.matchAll(iconRegex)) {
    if (!fragment) {
      fragment = doc.createDocumentFragment();
    }
    if (match.index > lastIndex) {
      fragment.append(doc.createTextNode(text.slice(lastIndex, match.index)));
    }
    const span = doc.createElement('span');
    span.classList.add('icon', `icon-${match[1]}`);
    fragment.append(span);
    lastIndex = match.index + match[0].length;
  }

  if (!fragment) {
    return;
  }

  if (lastIndex < text.length) {
    fragment.append(doc.createTextNode(text.slice(lastIndex)));
  }
  textNode.replaceWith(fragment);
}

export function parseIcons(editor) {
  const doc = editor.ownerDocument || document;
  const walker = doc.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const next = walker.nextNode();
    replaceIconsInTextNode(node, doc);
    node = next;
  }
}
