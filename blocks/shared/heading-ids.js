import { slug } from '../../deps/github-slugger/dist/index.js';

// Match helix-html-pipeline's add-heading-ids and IDSlugger: one slugger per page,
// fed every heading in document order, so repeated texts get `-1`, `-2`, … suffixes.
// https://github.com/adobe/helix-html-pipeline/blob/main/src/utils/id-slugger.js
export default function createHeadingSlugger() {
  const occurrences = new Map();
  return (text) => {
    const trimmed = text.trim();
    if (!trimmed) return undefined;
    const original = slug(trimmed).replace(/^\d+-+/, '');
    let id = original;
    while (occurrences.has(id)) {
      const count = occurrences.get(original) + 1;
      occurrences.set(original, count);
      id = `${original}-${count}`;
    }
    occurrences.set(id, 0);
    return id;
  };
}
