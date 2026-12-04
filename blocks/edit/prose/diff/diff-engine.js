import {
  EditorState,
  Y,
  ySyncPluginKey,
  yUndoPluginKey,
} from 'da-y-wrapper';
import * as parser from 'da-parser';

let engine;
let loading;
let failed = false;

export function loadDiffEngine() {
  loading ??= import('../../../../deps/da-merge/dist/resolve.js')
    .then((mod) => {
      const adapter = mod.createParserAdapter({ parser, Y, EditorState });
      engine = { ...mod, ...mod.createResolve({ DOMParser, ...adapter }) };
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

export function applyResolution(view, method, options) {
  const tr = engine[method]({ state: view.state, site: currentSite(), ...options });
  if (!tr) return false;
  const ydoc = ySyncPluginKey.getState(view.state)?.doc;
  const metadata = ydoc?.getMap('daMetadata');
  if (metadata) yUndoPluginKey.getState(view.state)?.undoManager?.addToScope(metadata);
  view.dispatch(tr);
  const transact = (fn) => ydoc.transact(fn, ySyncPluginKey);
  if (metadata) engine.recordHashes(metadata, tr.getMeta(engine.HASHES_META), { transact });
  return true;
}
