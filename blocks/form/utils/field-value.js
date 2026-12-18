import { isAssetType } from '../assets/asset-types.js';
import { isSharedSchemaField } from './model.js';

const PRIMITIVE_KINDS = new Set(['string', 'number', 'integer', 'boolean']);

/**
 * Checks whether a node is a single field, whose value an extension can set: a text, number,
 * boolean or picker field, or an asset.
 * @param {object} [node] A node of the engine's model.
 * @returns {boolean} True for a field, false for a group, an array or an unsupported node.
 */
export function isLeafField(node) {
  if (!node) return false;
  if (isSharedSchemaField(node)) return isAssetType(node.sharedSchemaName);
  return PRIMITIVE_KINDS.has(node.kind);
}

const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Compares two JSON values. A missing value, null and an empty string are all empty, as an
 * empty input clears a field.
 * @param {unknown} a A value.
 * @param {unknown} b Another value.
 * @returns {boolean} True when they are the same value.
 */
export function sameValue(a, b) {
  const empty = (value) => value === undefined || value === null || value === '';
  if (empty(a) || empty(b)) return empty(a) && empty(b);
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length
      && a.every((item, index) => sameValue(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every((key) => sameValue(a[key], b[key]));
  }
  return a === b;
}

const isAssetValue = (value) => isPlainObject(value)
  && typeof value.src === 'string' && value.src !== ''
  && Object.keys(value).every((key) => key === 'src' || key === 'alt')
  && (value.alt === undefined || typeof value.alt === 'string');

/**
 * Checks a value an extension wants to write into a field, the way the field's own input
 * would write it: null or an empty string clears the field.
 * @param {object} node The field's node, see `isLeafField`.
 * @param {unknown} value The value.
 * @returns {{ value: unknown }|{ error: string }} The value to write, or `invalid`.
 */
export function fieldValue(node, value) {
  if (value === null || value === '') return { value: undefined };
  const valid = (() => {
    if (Array.isArray(node.enumValues)) return node.enumValues.includes(value);
    if (isSharedSchemaField(node)) return isAssetValue(value);
    if (node.kind === 'string') return typeof value === 'string';
    if (node.kind === 'boolean') return typeof value === 'boolean';
    if (node.kind === 'integer') return Number.isInteger(value);
    return typeof value === 'number' && Number.isFinite(value);
  })();
  if (!valid) return { error: 'invalid' };
  if (isSharedSchemaField(node) && !value.alt) return { value: { src: value.src } };
  return { value };
}
