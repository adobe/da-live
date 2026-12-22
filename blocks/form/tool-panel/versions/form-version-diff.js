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

const DOCUMENT_KEYS = ['metadata', 'data'];

const DIFF_TIMEOUT_MS = 1000;

const HTML_ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

const escapeHtml = (value) => String(value).replace(/[&<>"]/g, (character) => HTML_ENTITIES[character]);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const stripTrailingComma = (line) => line.replace(/,$/, '');

/**
 * Merges the key order of values in one pass.
 * Keeps object keys in first-seen order and aligns array items to one shared key order.
 * @param {unknown[]} values The values.
 * @returns {{ keys: Map<string, object>, items?: object }} The key order.
 */
function buildKeyOrder(values) {
  const groupedValues = new Map();
  const arrayItems = [];
  values.forEach((value) => {
    if (isObject(value)) {
      Object.entries(value).forEach(([key, entryValue]) => {
        const entries = groupedValues.get(key);
        if (entries) {
          entries.push(entryValue);
        } else {
          groupedValues.set(key, [entryValue]);
        }
      });
    } else if (Array.isArray(value)) {
      arrayItems.push(...value);
    }
  });
  const keys = new Map();
  groupedValues.forEach((entryValues, key) => {
    keys.set(key, buildKeyOrder(entryValues));
  });
  return {
    keys,
    items: arrayItems.length ? buildKeyOrder(arrayItems) : undefined,
  };
}

/**
 * Orders the keys of a value so keys that only moved show no change.
 * @param {unknown} value The value.
 * @param {{ keys: Map<string, object>, items?: object }} [order] The key order from
 *   `buildKeyOrder`.
 * @returns {unknown} The value with its keys ordered.
 */
function orderKeys(value, order) {
  if (Array.isArray(value)) {
    return value.map((item) => orderKeys(item, order?.items));
  }
  if (!isObject(value)) {
    return value;
  }
  const keys = [...(order?.keys.keys() ?? [])].filter((key) => Object.hasOwn(value, key));
  return Object.fromEntries(keys.map((key) => [key, orderKeys(value[key], order.keys.get(key))]));
}

/**
 * Pretty-prints the top-level sections of a document.
 * @param {{ metadata?: object, data?: object }} json The document.
 * @returns {string[]} The lines.
 */
function toLines(json) {
  const sections = Object.fromEntries(
    DOCUMENT_KEYS
      .filter((key) => json?.[key] !== undefined)
      .map((key) => [key, json[key]]),
  );
  return JSON.stringify(sections, null, 2).split('\n');
}

/**
 * Diffs two lists with jsdiff.
 * @param {unknown[]} current The current items.
 * @param {unknown[]} version The version items.
 * @param {object} options Diff options.
 * @param {(left: unknown, right: unknown) => boolean} [options.comparator] Optional equality
 *   check for non-primitive items.
 * @param {number} options.deadline When to give up, as a `Date.now()` time.
 * @returns {{ added?: boolean, removed?: boolean, count: number, value: unknown[] }[]
 *   |undefined} The changes in order, or undefined after the deadline.
 */
function diffItems(current, version, { comparator, deadline }) {
  const timeout = deadline - Date.now();
  if (timeout <= 0) {
    return undefined;
  }
  const options = comparator ? { comparator, timeout } : { timeout };
  return diffArrays(current, version, options);
}

/**
 * Aligns jsdiff edit operations into rows for the side-by-side comparison.
 * Pairs removed and added lines between unchanged lines as changed rows.
 * @param {{ added?: boolean, removed?: boolean, count: number }[]} edits The jsdiff edits.
 * @param {string[]} currentLines The original lines of the current document.
 * @param {string[]} versionLines The original lines of the version document.
 * @returns {{ status: 'same'|'changed'|'current'|'version', current?: string,
 *   version?: string }[]} The aligned rows in document order.
 */
function alignEdits(edits, currentLines, versionLines) {
  const rows = [];
  let removed = [];
  let added = [];
  const flush = () => {
    const paired = Math.min(removed.length, added.length);
    removed.slice(0, paired).forEach((line, index) => {
      rows.push({ status: 'changed', current: line, version: added[index] });
    });
    removed.slice(paired).forEach((line) => rows.push({ status: 'current', current: line }));
    added.slice(paired).forEach((line) => rows.push({ status: 'version', version: line }));
    removed = [];
    added = [];
  };

  let currentIndex = 0;
  let versionIndex = 0;
  edits.forEach((edit) => {
    for (let step = 0; step < edit.count; step += 1) {
      if (edit.removed) {
        removed.push(currentLines[currentIndex]);
        currentIndex += 1;
      } else if (edit.added) {
        added.push(versionLines[versionIndex]);
        versionIndex += 1;
      } else {
        flush();
        rows.push({
          status: 'same',
          current: currentLines[currentIndex],
          version: versionLines[versionIndex],
        });
        currentIndex += 1;
        versionIndex += 1;
      }
    }
  });
  flush();
  return rows;
}

/**
 * Lists the lines of two documents aligned for comparison.
 * After the deadline, all current lines come first and then all version lines without pairing.
 * @param {{ metadata?: object, data?: object }} current The current document.
 * @param {{ metadata?: object, data?: object }} version The version document.
 * @param {number} [deadline] When to give up aligning, as a `Date.now()` time.
 * @returns {{ status: 'same'|'changed'|'current'|'version', current?: string,
 *   version?: string }[]} The rows in document order.
 */
function diffLines(current, version, deadline = Date.now() + DIFF_TIMEOUT_MS) {
  // The current document's order comes first so it reads as in the form.
  const order = buildKeyOrder([current, version]);
  const currentLines = toLines(orderKeys(current, order));
  const versionLines = toLines(orderKeys(version, order));
  // A line that only gained or lost a trailing comma still counts as the same line.
  const edits = diffItems(
    currentLines.map(stripTrailingComma),
    versionLines.map(stripTrailingComma),
    { deadline },
  );
  if (!edits) {
    return [
      ...currentLines.map((line) => ({ status: 'current', current: line })),
      ...versionLines.map((line) => ({ status: 'version', version: line })),
    ];
  }
  return alignEdits(edits, currentLines, versionLines);
}

/**
 * Splits a pretty-printed JSON line into Prism tokens. Strings and keys are split into
 * words, so a changed string is diffed word by word.
 * @param {string} line The line.
 * @returns {{ kind: string, text: string }[]} The tokens, where `kind` holds Prism classes.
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
 * Renders tokens highlighted. Neighbouring tokens of a kind share one span.
 * @param {{ kind: string, text: string }[]} tokens The tokens.
 * @returns {string} The HTML.
 */
function highlight(tokens) {
  const groups = [];
  tokens.forEach(({ kind, text }) => {
    const last = groups.at(-1);
    if (last?.kind === kind) {
      last.text += text;
    } else {
      groups.push({ kind, text });
    }
  });
  return groups.map(({ kind, text }) => (kind
    ? `<span class="${kind}">${escapeHtml(text)}</span>`
    : escapeHtml(text))).join('');
}

const highlightLine = (line) => highlight(tokenize(line));

/**
 * Shows each side's own trailing comma without marking it as a change.
 * @param {string} current The current line.
 * @param {string} version The version line.
 * @returns {string} The HTML.
 */
function renderSideComma(current, version) {
  const comma = '<span class="token punctuation">,</span>';
  const [inCurrent, inVersion] = [current.endsWith(','), version.endsWith(',')];
  if (inCurrent && inVersion) {
    return comma;
  }
  if (inCurrent) {
    return `<del class="sc-json-side">${comma}</del>`;
  }
  if (inVersion) {
    return `<ins class="sc-json-side">${comma}</ins>`;
  }
  return '';
}

/**
 * Diffs two lines word by word. After the deadline, the whole line counts as replaced.
 * @param {string} current The current line.
 * @param {string} version The version line.
 * @param {number} deadline When to give up, as a `Date.now()` time.
 * @returns {string} The highlighted HTML with `del` for removed and `ins` for added text.
 */
function renderWordDiff(current, version, deadline) {
  const [currentTokens, versionTokens] = [current, version]
    .map((line) => tokenize(stripTrailingComma(line)));
  const edits = diffItems(currentTokens, versionTokens, {
    comparator: (left, right) => left.kind === right.kind && left.text === right.text,
    deadline,
  }) ?? [{ removed: true, value: currentTokens }, { added: true, value: versionTokens }];
  const markup = edits.filter(({ value }) => value.length).map(({ added, removed, value }) => {
    const content = highlight(value);
    if (removed) {
      return `<del class="diffdel">${content}</del>`;
    }
    if (added) {
      return `<ins class="diffins">${content}</ins>`;
    }
    return content;
  });
  return markup.join('') + renderSideComma(current, version);
}

const renderLine = (content) => `<code class="sc-json-line language-json">${content}</code>`;

/**
 * Renders a line both sides have. When only one side has a trailing comma, each side shows
 * its own without marking it as a change.
 * @param {string} current The current line.
 * @param {string} version The version line.
 * @returns {string} The HTML.
 */
function renderSameLine(current, version) {
  if (current === version) {
    return renderLine(highlightLine(current));
  }
  return renderLine(highlightLine(stripTrailingComma(current)) + renderSideComma(current, version));
}

/**
 * Parses markup built from escaped values into nodes.
 * @param {string} markup The markup.
 * @returns {HTMLElement} A `div.sc-json` with the nodes.
 */
function createContainer(markup) {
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
  const deadline = Date.now() + DIFF_TIMEOUT_MS;
  const markup = diffLines(current, version, deadline).map((row) => {
    if (row.status === 'current') {
      return `<del class="diffdel sc-json-whole">${renderLine(highlightLine(row.current))}</del>`;
    }
    if (row.status === 'version') {
      return `<ins class="diffins sc-json-whole">${renderLine(highlightLine(row.version))}</ins>`;
    }
    if (row.status === 'changed') {
      return renderLine(renderWordDiff(row.current, row.version, deadline));
    }
    return renderSameLine(row.current, row.version);
  });
  return createContainer(markup.join(''));
}

/**
 * Renders a document as JSON for the preview of a version.
 * @param {{ metadata?: object, data?: object }} json The document.
 * @returns {HTMLElement} The document.
 */
export function renderDocument(json) {
  return createContainer(toLines(json).map((line) => renderLine(highlightLine(line))).join(''));
}
