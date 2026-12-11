/**
 * Compares two structured content documents as JSON, for the shared version compare popover.
 *
 * Both documents are pretty-printed and diffed line by line with jsdiff, and every line
 * becomes one row of the comparison. Keys in another order and commas that only follow the
 * last item do not count as changes. The popover splits each row into the current side,
 * without `ins`, and the version side, without `del`. A line only one side has is wrapped
 * whole in `del` (current) or `ins` (version). Changed lines are paired and diffed word by
 * word. Lines are highlighted with the form's Prism, so they read like the JSON preview.
 * If the documents take too long to align, every line counts as only on its side.
 */

import { diffArrays } from '../../../../deps/diff/dist/index.js';
import { loadPrism } from '../../utils/prism.js';

const Prism = await loadPrism();

/** The top-level parts of a document, in the order they are listed. */
const PARTS = ['metadata', 'data'];

/** After this many milliseconds, a comparison gives up aligning the documents. */
const DIFF_TIMEOUT = 1000;

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

const escapeHtml = (value) => String(value).replace(/[&<>"]/g, (character) => ENTITIES[character]);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Merges the key order of values: the keys of their objects in the order first seen, and
 * the items of their arrays as one value, so every item of an array gets the same order.
 * @param {unknown[]} values The values.
 * @returns {{ keys: Map<string, object>, items?: object }} The key order.
 */
function keyOrder(values) {
  const objects = values.filter(isObject);
  const keys = new Set(objects.flatMap((value) => Object.keys(value)));
  const arrays = values.filter(Array.isArray);
  return {
    keys: new Map([...keys].map((key) => [
      key,
      keyOrder(objects.filter((value) => key in value).map((value) => value[key])),
    ])),
    items: arrays.length ? keyOrder(arrays.flat()) : undefined,
  };
}

/**
 * Orders the keys of a value, so keys that only moved show no change.
 * @param {unknown} value The value.
 * @param {{ keys: Map<string, object>, items?: object }} [order] The key order, see
 *   `keyOrder`.
 * @returns {unknown} The value with its keys ordered.
 */
function orderKeys(value, order) {
  if (Array.isArray(value)) return value.map((item) => orderKeys(item, order?.items));
  if (!isObject(value)) return value;
  const keys = [...(order?.keys.keys() ?? [])].filter((key) => key in value);
  return Object.fromEntries(keys.map((key) => [key, orderKeys(value[key], order.keys.get(key))]));
}

/**
 * Pretty-prints the parts of a document that are stored.
 * @param {{ metadata?: object, data?: object }} json The document.
 * @returns {string[]} The lines.
 */
function toLines(json) {
  const parts = Object.fromEntries(PARTS.filter((part) => json?.[part] !== undefined)
    .map((part) => [part, json[part]]));
  return JSON.stringify(parts, null, 2).split('\n');
}

/**
 * Diffs two lists with jsdiff.
 * @param {unknown[]} current The current items.
 * @param {unknown[]} version The version items.
 * @param {(left: unknown, right: unknown) => boolean} comparator Whether two items are equal.
 * @param {number} deadline When to give up, as a `Date.now()` time.
 * @returns {{ added?: boolean, removed?: boolean, count: number, value: unknown[] }[]
 *   |undefined} The changes, in order, or nothing after the deadline. Unchanged items have
 *   the version's value.
 */
function diffItems(current, version, comparator, deadline) {
  const timeout = deadline - Date.now();
  if (timeout <= 0) return undefined;
  return diffArrays(current, version, { comparator, timeout });
}

/**
 * Lists the lines of two documents, aligned. Removed and added lines between two unchanged
 * ones are paired as changed lines, and the rest are only on one side. After the deadline,
 * all current lines come first and then all version lines, none paired.
 * @param {{ metadata?: object, data?: object }} current The current document.
 * @param {{ metadata?: object, data?: object }} version The version document.
 * @param {number} [deadline] When to give up aligning, as a `Date.now()` time.
 * @returns {{ status: 'same'|'changed'|'current'|'version', current?: string,
 *   version?: string }[]} The rows, in document order.
 */
export function diffLines(current, version, deadline = Date.now() + DIFF_TIMEOUT) {
  // The current document's order comes first, so it reads as in the form.
  const order = keyOrder([current, version]);
  const currentLines = toLines(orderKeys(current, order));
  const versionLines = toLines(orderKeys(version, order));
  // A line that only gained or lost its comma, as the last item of an array or object
  // does, is the same line.
  const withoutComma = (line) => line.replace(/,$/, '');
  const edits = diffItems(
    currentLines,
    versionLines,
    (left, right) => withoutComma(left) === withoutComma(right),
    deadline,
  );
  if (!edits) {
    return [
      ...currentLines.map((line) => ({ status: 'current', current: line })),
      ...versionLines.map((line) => ({ status: 'version', version: line })),
    ];
  }
  const rows = [];
  let removed = [];
  let added = [];
  const flush = () => {
    const paired = Math.min(removed.length, added.length);
    removed.forEach((line, index) => {
      if (index < paired) rows.push({ status: 'changed', current: line, version: added[index] });
    });
    removed.slice(paired).forEach((line) => rows.push({ status: 'current', current: line }));
    added.slice(paired).forEach((line) => rows.push({ status: 'version', version: line }));
    removed = [];
    added = [];
  };
  let a = 0;
  let b = 0;
  edits.forEach((edit) => {
    for (let k = 0; k < edit.count; k += 1) {
      if (edit.removed) {
        removed.push(currentLines[a]);
        a += 1;
      } else if (edit.added) {
        added.push(versionLines[b]);
        b += 1;
      } else {
        flush();
        rows.push({ status: 'same', current: currentLines[a], version: versionLines[b] });
        a += 1;
        b += 1;
      }
    }
  });
  flush();
  return rows;
}

/**
 * Splits a pretty-printed JSON line into Prism tokens. Strings and keys are split into
 * words, so a changed string is diffed word by word.
 * @param {string} line The line.
 * @returns {{ kind: string, text: string }[]} The tokens; `kind` is the Prism token
 *   classes, or empty for text between tokens.
 */
function tokenize(line) {
  const tokens = [];
  Prism.tokenize(line, Prism.languages.json).forEach((token) => {
    if (typeof token === 'string') {
      tokens.push({ kind: '', text: token });
      return;
    }
    const kind = ['token', token.type, token.alias].flat().filter(Boolean).join(' ');
    const text = String(token.content);
    const words = ['string', 'property'].includes(token.type)
      ? text.split(/(\s+|[^\w\s])/).filter(Boolean)
      : [text];
    words.forEach((word) => tokens.push({ kind, text: word }));
  });
  return tokens;
}

/**
 * Renders tokens, highlighted. Neighbouring tokens of a kind share one span.
 * @param {{ kind: string, text: string }[]} tokens The tokens.
 * @returns {string} The HTML.
 */
function highlight(tokens) {
  const groups = [];
  tokens.forEach(({ kind, text }) => {
    const last = groups.at(-1);
    if (last?.kind === kind) last.text += text;
    else groups.push({ kind, text });
  });
  return groups.map(({ kind, text }) => (kind
    ? `<span class="${kind}">${escapeHtml(text)}</span>`
    : escapeHtml(text))).join('');
}

const highlightLine = (line) => highlight(tokenize(line));

/**
 * Shows each side's own trailing comma, without marking it as a change.
 * @param {string} current The current line.
 * @param {string} version The version line.
 * @returns {string} The HTML.
 */
function sideComma(current, version) {
  const comma = '<span class="token punctuation">,</span>';
  const [inCurrent, inVersion] = [current.endsWith(','), version.endsWith(',')];
  if (inCurrent && inVersion) return comma;
  if (inCurrent) return `<del class="sc-json-side">${comma}</del>`;
  if (inVersion) return `<ins class="sc-json-side">${comma}</ins>`;
  return '';
}

/**
 * Diffs two lines word by word. After the deadline, the whole line counts as replaced.
 * @param {string} current The current line.
 * @param {string} version The version line.
 * @param {number} deadline When to give up, as a `Date.now()` time.
 * @returns {string} The HTML, highlighted, with `del` for removed and `ins` for added text.
 */
function wordDiff(current, version, deadline) {
  const [currentTokens, versionTokens] = [current, version]
    .map((line) => tokenize(line.replace(/,$/, '')));
  const edits = diffItems(
    currentTokens,
    versionTokens,
    (left, right) => left.kind === right.kind && left.text === right.text,
    deadline,
  ) ?? [{ removed: true, value: currentTokens }, { added: true, value: versionTokens }];
  const markup = edits.filter(({ value }) => value.length).map(({ added, removed, value }) => {
    const content = highlight(value);
    if (removed) return `<del class="diffdel">${content}</del>`;
    if (added) return `<ins class="diffins">${content}</ins>`;
    return content;
  });
  return markup.join('') + sideComma(current, version);
}

const renderLine = (content) => `<code class="sc-json-line language-json">${content}</code>`;

/**
 * Renders a line both sides have. When only one side has its comma, each side shows its
 * own, without marking it as a change.
 * @param {string} current The current line.
 * @param {string} version The version line.
 * @returns {string} The HTML.
 */
function sameLine(current, version) {
  if (current === version) return renderLine(highlightLine(current));
  return renderLine(highlightLine(current.replace(/,$/, '')) + sideComma(current, version));
}

/**
 * Parses markup built from escaped values into nodes.
 * @param {string} markup The markup.
 * @returns {HTMLElement} A `div.sc-json` with the nodes.
 */
function container(markup) {
  const template = document.createElement('template');
  template.innerHTML = markup;
  const dom = document.createElement('div');
  dom.className = 'sc-json';
  dom.append(template.content);
  return dom;
}

/**
 * Renders the comparison of two documents as JSON. Each child is one line of the split
 * view, with the current document on the left and the version on the right.
 * @param {{ metadata?: object, data?: object }} current The current document.
 * @param {{ metadata?: object, data?: object }} version The version document.
 * @returns {HTMLElement} The comparison.
 */
export function renderDiff(current, version) {
  const deadline = Date.now() + DIFF_TIMEOUT;
  const markup = diffLines(current, version, deadline).map((row) => {
    if (row.status === 'current') {
      return `<del class="diffdel sc-json-whole">${renderLine(highlightLine(row.current))}</del>`;
    }
    if (row.status === 'version') {
      return `<ins class="diffins sc-json-whole">${renderLine(highlightLine(row.version))}</ins>`;
    }
    if (row.status === 'changed') {
      return renderLine(wordDiff(row.current, row.version, deadline));
    }
    return sameLine(row.current, row.version);
  });
  return container(markup.join(''));
}

/**
 * Renders a document as JSON, for the preview of a version.
 * @param {{ metadata?: object, data?: object }} json The document.
 * @returns {HTMLElement} The document.
 */
export function renderDocument(json) {
  return container(toLines(json).map((line) => renderLine(highlightLine(line))).join(''));
}
