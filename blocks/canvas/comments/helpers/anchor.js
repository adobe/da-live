import {
  Y,
  ySyncPluginKey,
  NodeSelection,
  CellSelection,
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
} from 'da-y-wrapper';
import { getTableInfo } from '../../../edit/prose/plugins/tableUtils.js';

function encodeRelPos(relPos) {
  return Array.from(Y.encodeRelativePosition(relPos));
}

function startRelPos({ from, anchorType }, binding) {
  const atFrom = () => absolutePositionToRelativePosition(from, binding.type, binding.mapping);
  if (anchorType !== 'text') return atFrom();
  const inside = absolutePositionToRelativePosition(from + 1, binding.type, binding.mapping);
  return inside?.item
    ? new Y.RelativePosition(inside.type, inside.tname, inside.item, 0)
    : atFrom();
}

function hashString(str) {
  let h = 5381;
  // eslint-disable-next-line no-bitwise
  for (let i = 0; i < str.length; i += 1) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return h;
}

function nodeAtPath(doc, path) {
  let node = doc;
  let start = 0;
  for (const idx of path) {
    if (!node || idx >= node.childCount) return null;
    let before = 0;
    for (let i = 0; i < idx; i += 1) before += node.child(i).nodeSize;
    start += before + 1;
    node = node.child(idx);
  }
  return { node, start };
}

function anchorHash(node, anchorType) {
  if (anchorType === 'image') return hashString(node?.attrs?.src ?? '');
  if (anchorType === 'text') return hashString(node?.textContent ?? '');
  return 0;
}

function encodeStructural(state, { from, to, anchorType }) {
  if (!state.doc) return null;
  const $from = state.doc.resolve(from);
  const path = [];
  for (let d = 1; d <= $from.depth; d += 1) path.push($from.index(d - 1));

  if (anchorType === 'image' || anchorType === 'table') {
    const node = state.doc.nodeAt(from);
    if (!node) return null;
    path.push($from.index($from.depth));
    return { path, offset: -1, length: node.nodeSize, hash: anchorHash(node, anchorType) };
  }

  const blockStart = $from.start($from.depth);
  return {
    path,
    offset: state.doc.textBetween(blockStart, from).length,
    length: state.doc.textBetween(from, to).length,
    hash: anchorHash($from.parent, 'text'),
  };
}

function blockLabel(state, tablePos) {
  const name = getTableInfo(state, tablePos + 3)?.tableName?.trim();
  return name ? `block: ${name}` : '';
}

function resolveNodeAnchorRange(state, from, anchor) {
  if (!state.doc) return null;
  const typeName = anchor.anchorType === 'image' ? 'image' : 'table';
  const node = state.doc.nodeAt(from);
  if (node?.type.name !== typeName) return null;
  if (typeName === 'table'
    && blockLabel(state, from).toLowerCase() !== (anchor.anchorText ?? '').toLowerCase()) return null;
  return { from, to: from + node.nodeSize };
}

function pmPosAtTextOffset(doc, rangeFrom, rangeTo, targetOffset) {
  if (targetOffset <= 0) return rangeFrom;
  let count = 0;
  let matched = false;
  let result = rangeTo;

  doc.nodesBetween(rangeFrom, rangeTo, (node, pos) => {
    if (matched || !node.isText) return;
    const start = Math.max(pos, rangeFrom);
    const end = Math.min(pos + node.nodeSize, rangeTo);
    for (let p = start; p < end; p += 1) {
      if (count === targetOffset) {
        result = p;
        matched = true;
        return;
      }
      count += 1;
    }
  });

  if (!matched && count === targetOffset) return rangeTo;
  return matched ? result : null;
}

export function decodeStructural(state, anchor) {
  const structural = anchor?.structural;
  if (!structural?.path || !state.doc) return null;
  const located = nodeAtPath(state.doc, structural.path);
  if (!located) return null;
  if (anchor.structural.hash !== anchorHash(located.node, anchor.anchorType)) return null;
  if (anchor.anchorType === 'image' || anchor.anchorType === 'table') {
    const nodeFrom = located.start + structural.offset;
    if (nodeFrom < 0 || nodeFrom + structural.length > state.doc.content.size) return null;
    return resolveNodeAnchorRange(state, nodeFrom, anchor);
  }
  const docEnd = state.doc.content.size;
  const from = pmPosAtTextOffset(state.doc, located.start, docEnd, structural.offset);
  const lastOffset = structural.offset + structural.length - 1;
  const lastChar = from == null || structural.length < 1
    ? null
    : pmPosAtTextOffset(state.doc, located.start, docEnd, lastOffset);
  const to = lastChar == null ? null : lastChar + 1;
  if (from == null || to == null || from >= to) return null;
  return { from, to };
}

function relPosMatchesHash(state, from, anchor) {
  if (!anchor.structural || !state.doc) return true;
  if (anchor.anchorType === 'image' || anchor.anchorType === 'table') {
    return anchor.anchorType === 'table'
      || anchor.structural.hash === anchorHash(state.doc.nodeAt(from), 'image');
  }
  return anchor.structural.hash === anchorHash(state.doc.resolve(from).parent, 'text');
}

function decodeRelPos(encoded) {
  if (!Array.isArray(encoded) || encoded.length === 0) return null;
  return Y.decodeRelativePosition(Uint8Array.from(encoded));
}

export function encodeAnchor({ selectionData, state }) {
  if (!selectionData) return null;
  const binding = ySyncPluginKey.getState(state)?.binding;
  if (!binding) return null;
  return {
    anchorFrom: encodeRelPos(startRelPos(selectionData, binding)),
    anchorTo: encodeRelPos(
      absolutePositionToRelativePosition(selectionData.to, binding.type, binding.mapping),
    ),
    anchorType: selectionData.anchorType,
    anchorText: selectionData.anchorText,
    structural: encodeStructural(state, selectionData),
  };
}

export function resolveAnchor({ anchor, state }) {
  const none = { range: null, source: null };
  if (!anchor?.anchorFrom || !anchor?.anchorTo) return none;
  const binding = ySyncPluginKey.getState(state)?.binding;
  if (!binding) return none;
  const relFrom = decodeRelPos(anchor.anchorFrom);
  const relTo = decodeRelPos(anchor.anchorTo);
  if (!relFrom || !relTo) return none;
  const { doc: yDoc, type, mapping } = binding;

  try {
    const from = relativePositionToAbsolutePosition(yDoc, type, relFrom, mapping);
    const to = relativePositionToAbsolutePosition(yDoc, type, relTo, mapping);
    if (from != null && to != null && from < to) {
      const relResult = anchor.anchorType === 'image' || anchor.anchorType === 'table'
        ? resolveNodeAnchorRange(state, from, anchor)
        : { from, to };
      if (relResult) {
        if (relPosMatchesHash(state, from, anchor)) return { range: relResult, source: 'relpos' };
        const structural = decodeStructural(state, anchor);
        return structural
          ? { range: structural, source: 'structural' }
          : { range: relResult, source: 'relpos' };
      }
    }
    const structural = decodeStructural(state, anchor);
    return structural ? { range: structural, source: 'structural' } : none;
  } catch {
    return none;
  }
}

export function decodeAnchor({ anchor, state }) {
  return resolveAnchor({ anchor, state }).range;
}

function nodeAnchorData(state, node, from, to) {
  if (node.type.name === 'image') {
    return { from, to, anchorType: 'image', anchorText: '' };
  }
  if (node.type.name === 'table') {
    return {
      from,
      to,
      anchorType: 'table',
      anchorText: blockLabel(state, from),
    };
  }
  return null;
}

export function getSelectionData(state) {
  const { selection, doc } = state;
  if (!selection || selection.empty) return null;
  if (selection instanceof CellSelection) return null;
  if (selection instanceof NodeSelection && !selection.node.isTextblock) {
    return nodeAnchorData(state, selection.node, selection.from, selection.to);
  }

  // A selected paragraph (a fragment link) is anchored to the text inside it.
  const inset = selection instanceof NodeSelection ? 1 : 0;
  const from = selection.from + inset;
  const to = selection.to - inset;
  if (from === to) return null;

  const node = doc.nodeAt(from);
  if (node && from + node.nodeSize === to) {
    const nodeData = nodeAnchorData(state, node, from, to);
    if (nodeData) return nodeData;
  }

  return {
    from,
    to,
    anchorType: 'text',
    anchorText: doc.textBetween(from, to, ' '),
  };
}
