import {
  EditorState,
  Y,
  ySyncPluginKey,
  yUndoPluginKey,
} from 'da-y-wrapper';
import * as parser from 'da-parser';
import { getNx } from '../../../../scripts/utils.js';

let engine;
let loading;
let failed = false;

export function loadDiffEngine() {
  loading ??= import(`${getNx().replace(/\/nx2$/, '/nx')}/deps/da-merge/dist/resolve.js`)
    .then((mod) => {
      const adapter = mod.createParserAdapter({ parser, Y, EditorState });
      engine = { ...mod, ...mod.createResolve({ DOMParser, ...adapter }) };
      failed = false;
      return engine;
    })
    .catch((error) => {
      loading = undefined;
      failed = true;
      throw error;
    });
  return loading;
}

export const getDiffEngine = () => engine;

export const hasDiffEngineFailed = () => failed;

export const resetDiffEngineFailure = () => {
  failed = false;
};

function currentSite() {
  const path = window.location.hash.split('#').find((part) => part.startsWith('/'));
  return path?.split('/')[2] || undefined;
}

const SYNC_STATE_KEY = 'syncstate';

const ydocOf = (state) => ySyncPluginKey.getState(state)?.doc;

function syncStateOf(state) {
  const metadata = ydocOf(state)?.getMap('daMetadata');
  const key = metadata && [...metadata.keys()]
    .find((name) => name.toLowerCase() === SYNC_STATE_KEY);
  const value = key && metadata.get(key);
  return typeof value === 'string' ? value : undefined;
}

export const hasSyncState = (state) => !!syncStateOf(state);

export function getFinishState(state) {
  const value = syncStateOf(state);
  const metadata = ydocOf(state)?.getMap('daMetadata');
  const stored = value && engine?.getSyncState(metadata);
  const pending = Object.keys(stored?.pending ?? {});
  if (!pending.length) return null;
  const open = new Set(engine.groups(state.doc).map(({ id }) => id));
  if (pending.some((id) => open.has(id))) return null;
  return { value, pending };
}

export function applyResolution(view, method, options) {
  const tr = engine[method]({ state: view.state, site: currentSite(), ...options });
  if (!tr) return false;
  const ydoc = ydocOf(view.state);
  const metadata = ydoc?.getMap('daMetadata');
  if (metadata) yUndoPluginKey.getState(view.state)?.undoManager?.addToScope(metadata);
  view.dispatch(tr);
  const transact = (fn) => ydoc.transact(fn, ySyncPluginKey);
  if (metadata) engine.recordDecision(metadata, tr.getMeta(engine.HASHES_META), { transact });
  return true;
}

export function finishMerge(view) {
  const ydoc = ydocOf(view.state);
  const metadata = ydoc?.getMap('daMetadata');
  if (!engine || !metadata) return { committed: [], pending: [] };
  const undoManager = yUndoPluginKey.getState(view.state)?.undoManager;
  undoManager?.addToScope(metadata);
  undoManager?.stopCapturing();
  const result = engine.commitReview({
    state: view.state,
    metadata,
    transact: (fn) => ydoc.transact(fn, ySyncPluginKey),
    site: currentSite(),
  });
  undoManager?.stopCapturing();
  return result;
}

export function resolveAndFinish(view, method, options) {
  const applied = applyResolution(view, method, options);
  if (applied && getFinishState(view.state)) finishMerge(view);
  return applied;
}
