import { TextSelection, NodeSelection } from 'da-y-wrapper';
import {
  SET_SELECTED_THREAD,
  SET_PANEL_OPEN,
  SET_PENDING_ANCHOR,
  commentPluginKey,
} from '../comment-plugin.js';
import { decodeAnchor, resolveAnchor, encodeAnchor, getSelectionData } from './anchor.js';
import { createAwarenessSync } from './awareness-sync.js';
import { computeCounts, buildThreadGroups } from './thread-grouping.js';
import { buildAuthorColorMap, authorColorSet, personColorSet } from './author-colors.js';
import { createChannel } from '../../../shared/channel.js';
import { getTableInfo } from '../../../edit/prose/plugins/tableUtils.js';
import { DA_INBOX_ORIGIN } from '../../../shared/constants.js';
import { daFetch } from '../../../shared/utils.js';
import { buildRoster, likelyPeople } from './mentions.js';
import { commentRecipients, notifyComment, resolveCommentNotifications } from './notifications.js';

async function fetchMembers(path) {
  const resp = await daFetch(`${DA_INBOX_ORIGIN}/members/${path}`, { noRedirect: true });
  if (!resp.ok) throw new Error(`members ${resp.status}`);
  return resp.json();
}

export function createCommentsController({ commentsStore: store, wsProvider, path }) {
  let authorColors = null;
  let members = null;

  const getAuthorColorMap = () => {
    if (!authorColors) authorColors = buildAuthorColorMap(store);
    return authorColors;
  };

  let counts = store ? computeCounts(store) : { active: 0, resolved: 0 };
  let boundView = null;

  const healing = new Map();
  const getComment = (id) => healing.get(id) ?? store?.get(id);

  const awareness = createAwarenessSync({ wsProvider, commentsStore: store });
  const { broadcastChange } = awareness;

  const reanchor = (id, comment, range) => {
    if (!boundView || healing.has(id)) return null;
    const fresh = encodeAnchor({
      selectionData: {
        from: range.from,
        to: range.to,
        anchorType: comment.anchorType,
        anchorText: comment.anchorText,
      },
      state: boundView.state,
    });
    if (!fresh?.anchorFrom) return null;
    const healed = { ...comment, ...fresh };
    healing.set(id, healed);
    return Promise.resolve(store.set(id, healed))
      .finally(() => healing.delete(id));
  };

  const changes = createChannel();
  const emit = (reason) => changes.emit(reason);

  const getPluginState = () => (
    boundView ? commentPluginKey.getState(boundView.state) : null
  );

  const dispatchPluginMeta = (meta) => {
    if (!boundView) return;
    boundView.dispatch(boundView.state.tr.setMeta(commentPluginKey, meta));
  };

  const onStoreChange = () => {
    counts = computeCounts(store);
    authorColors = null;
    emit('counts');
  };

  if (store) store.observe(onStoreChange);

  const controller = {
    getCurrentUser: awareness.getCurrentUser,
    onCurrentUserChange: awareness.onCurrentUserChange,

    get panelOpen() {
      return Boolean(getPluginState()?.panelOpen);
    },

    get selectedThreadId() {
      return getPluginState()?.selectedThreadId ?? null;
    },

    get pendingAnchor() {
      return getPluginState()?.pendingAnchor ?? null;
    },

    get loaded() { return store ? store.loaded : true; },

    get loadError() { return Boolean(store?.loadError); },

    get available() { return Boolean(store); },

    get counts() { return counts; },

    getComment,
    getCommentCount() { return store?.size ?? 0; },

    authorColorSet(author) {
      return authorColorSet(store, author, getAuthorColorMap());
    },

    personColorSet(person) {
      return personColorSet(store, person, getAuthorColorMap());
    },

    getThreadGroups(attachedIds) {
      return buildThreadGroups({ store, attachedIds });
    },

    findThreadForComment(commentId) {
      const entry = store?.get(commentId);
      if (!entry) return null;
      return entry.threadId ?? commentId;
    },

    getAttachedThreadIds() {
      if (!boundView || !store) return null;
      const ids = new Set();
      store.forEach((comment, id) => {
        if (comment.threadId != null || comment.resolved) return;
        const anchor = healing.get(id) ?? comment;
        const { range, source } = resolveAnchor({ anchor, state: boundView.state });
        if (!range) return;
        ids.add(id);
        if (source === 'structural') reanchor(id, comment, range);
      });
      return ids;
    },

    healMoved(moved) {
      if (!boundView || !store) return;
      const writes = [];
      const healed = [];
      moved.forEach((range, id) => {
        const comment = store.get(id);
        if (!comment) return;
        const current = decodeAnchor({ anchor: comment, state: boundView.state });
        if (current?.from === range.from && current?.to === range.to) return;
        const write = reanchor(id, comment, range);
        if (!write) return;
        writes.push(write);
        healed.push(id);
      });
      if (!writes.length) return;
      Promise.allSettled(writes).then((results) => {
        const changed = healed.filter((_, i) => results[i].status === 'fulfilled');
        if (changed.length) broadcastChange({ changed });
      });
    },

    async loadRoster() {
      if (!path) return { people: [], domains: [] };
      members ??= fetchMembers(path);
      let result;
      try {
        result = await members;
      } catch {
        members = null;
        return null;
      }
      const known = [awareness.getCurrentUser(), ...awareness.getPresentUsers()];
      store?.forEach((comment) => known.push(comment.author));
      return { people: buildRoster(result.members ?? [], known), domains: result.domains ?? [] };
    },

    likelyPeople(threadId) {
      const comments = [];
      store?.forEach((comment) => comments.push(comment));
      return likelyPeople({
        threadId,
        comments,
        present: awareness.getPresentUsers(),
        self: awareness.getCurrentUser()?.email,
      });
    },

    async createRootComment({ user, anchor, body, mentions = [], now = Date.now() }) {
      const id = crypto.randomUUID();
      await store.set(id, {
        id,
        threadId: null,
        ...anchor,
        author: user,
        body,
        mentions,
        createdAt: now,
        resolved: false,
        resolvedBy: null,
        resolvedAt: null,
      });
      broadcastChange({ changed: [id] });
      const recipients = commentRecipients({ threadId: id, actor: user, mentions });
      notifyComment({ path, threadId: id, body, recipients });
      return id;
    },

    async createReply({ threadId, user, body, mentions = [], now = Date.now() }) {
      const id = crypto.randomUUID();
      await store.set(id, {
        id,
        threadId,
        author: user,
        body,
        mentions,
        createdAt: now,
      });
      broadcastChange({ changed: [id] });
      const recipients = commentRecipients({
        store,
        threadId,
        actor: user,
        mentions,
        includeParticipants: true,
      });
      notifyComment({ path, threadId, body, recipients });
      return id;
    },

    async editComment({ commentId, body, mentions, now = Date.now() }) {
      const comment = getComment(commentId);
      if (!comment) return;
      const nextMentions = mentions ?? comment.mentions ?? [];
      await store.set(commentId, { ...comment, body, mentions: nextMentions, editedAt: now });
      broadcastChange({ changed: [commentId] });
      const threadId = comment.threadId ?? commentId;
      const recipients = commentRecipients({
        threadId,
        actor: comment.author,
        mentions: nextMentions,
        previousMentions: comment.mentions,
      });
      notifyComment({ path, threadId, body, recipients });
    },

    async resolveThread({ threadId, user, now = Date.now() }) {
      const comment = getComment(threadId);
      if (!comment) return;
      await store.set(threadId, {
        ...comment,
        resolved: true,
        resolvedBy: { id: user.id, name: user.name },
        resolvedAt: now,
        reopenedBy: null,
        reopenedAt: null,
      });
      broadcastChange({ changed: [threadId] });
      resolveCommentNotifications({ path, threadId });
    },

    async unresolveThread({ threadId, user, now = Date.now() }) {
      const comment = getComment(threadId);
      if (!comment) return;
      await store.set(threadId, {
        ...comment,
        resolved: false,
        resolvedBy: null,
        resolvedAt: null,
        reopenedBy: { id: user.id, name: user.name },
        reopenedAt: now,
      });
      broadcastChange({ changed: [threadId] });
    },

    async deleteComment({ commentId }) {
      const comment = getComment(commentId);
      if (!comment) return;
      if (comment.threadId == null) {
        const replyIds = [];
        store.forEach((entry, id) => {
          if (entry.threadId === commentId) replyIds.push(id);
        });
        const ids = [...replyIds, commentId];
        await store.deleteInOrder(ids);
        broadcastChange({ deleted: ids });
        resolveCommentNotifications({ path, threadId: commentId });
      } else {
        await store.delete(commentId);
        broadcastChange({ deleted: [commentId] });
      }
    },

    scrollToThread(threadId, { behavior = 'smooth' } = {}) {
      if (!boundView || boundView.isDestroyed || !threadId || !store) return;
      const comment = getComment(threadId);
      if (!comment) return;
      const range = decodeAnchor({ anchor: comment, state: boundView.state });
      if (!range) return;
      const { anchorType } = comment;
      const isTableOrImage = anchorType === 'table' || anchorType === 'image';
      let targetEl = null;
      if (isTableOrImage) {
        targetEl = boundView.nodeDOM(range.from);
      } else {
        const { node } = boundView.domAtPos(range.from);
        targetEl = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
      }

      targetEl?.scrollIntoView({ behavior, block: 'start' });
    },

    selectThreadRange(threadId) {
      if (!boundView || boundView.isDestroyed || !threadId || !store) return false;
      const comment = getComment(threadId);
      if (!comment) return false;
      const range = decodeAnchor({ anchor: comment, state: boundView.state });
      if (!range) return false;
      const { state } = boundView;
      const isNode = comment.anchorType === 'image' || comment.anchorType === 'table';
      let selection;
      try {
        selection = isNode
          ? NodeSelection.create(state.doc, range.from)
          : TextSelection.create(state.doc, range.from, range.to);
      } catch {
        return false;
      }
      boundView.dispatch(state.tr.setSelection(selection));
      return true;
    },

    blockContext(threadId) {
      if (!boundView || boundView.isDestroyed || !threadId || !store) return null;
      const comment = getComment(threadId);
      if (comment?.anchorType !== 'table') return null;
      const range = decodeAnchor({ anchor: comment, state: boundView.state });
      if (!range) return null;
      const node = boundView.state.doc.nodeAt(range.from);
      if (node?.type.name !== 'table') return null;
      const blockName = getTableInfo(boundView.state, range.from + 3)?.tableName?.trim();
      if (!blockName) return null;
      return {
        blockName,
        innerText: node.textContent,
        selFrom: range.from,
        selTo: range.to,
      };
    },

    collapseSelection() {
      if (!boundView || boundView.isDestroyed) return;
      const { state } = boundView;
      if (state.selection.empty) return;
      const { to } = state.selection;
      boundView.dispatch(state.tr.setSelection(TextSelection.create(state.doc, to)));
    },

    notifyDocChange() {
      emit('docChange');
    },

    notifyPluginStateChange(prev, next) {
      if (!next) return;
      const prevPanel = prev?.panelOpen ?? false;
      const prevThread = prev?.selectedThreadId ?? null;
      const prevAnchor = prev?.pendingAnchor ?? null;

      if (prevPanel !== next.panelOpen) emit('panelOpen');
      if (prevThread !== next.selectedThreadId) emit('selectedThreadId');
      if (prevAnchor !== next.pendingAnchor) emit('pendingAnchor');
    },

    bindView(view) {
      boundView = view;
    },

    setPanelOpen(open) {
      const next = Boolean(open);
      const ps = getPluginState();
      if (ps && ps.panelOpen === next) return;
      dispatchPluginMeta({ type: SET_PANEL_OPEN, payload: next });
    },

    setSelectedThread(id) {
      const next = id ?? null;
      const ps = getPluginState();
      if (ps && ps.selectedThreadId === next) return;
      dispatchPluginMeta({ type: SET_SELECTED_THREAD, payload: next });
    },

    setPendingAnchor(anchor) {
      const next = anchor ?? null;
      const ps = getPluginState();
      if (ps && ps.pendingAnchor === next) return;
      dispatchPluginMeta({ type: SET_PENDING_ANCHOR, payload: next });
    },

    clearPendingAnchor() {
      this.setPendingAnchor(null);
    },

    openPanel({ pendingAnchor: anchor = null } = {}) {
      if (!boundView) return;
      const batch = [];
      if (anchor != null) {
        batch.push({ type: SET_SELECTED_THREAD, payload: null });
      }
      batch.push(
        { type: SET_PANEL_OPEN, payload: true },
        { type: SET_PENDING_ANCHOR, payload: anchor },
      );
      dispatchPluginMeta({ batch });
    },

    closePanel() {
      dispatchPluginMeta({
        batch: [
          { type: SET_PANEL_OPEN, payload: false },
          { type: SET_SELECTED_THREAD, payload: null },
          { type: SET_PENDING_ANCHOR, payload: null },
        ],
      });
    },

    requestCompose() {
      if (!boundView) return;
      const selectionData = getSelectionData(boundView.state);
      const anchor = selectionData
        ? encodeAnchor({ selectionData, state: boundView.state })
        : null;
      this.openPanel({ pendingAnchor: anchor });
    },

    on(reason, fn) {
      return changes.subscribe((r) => { if (r === reason) fn(); });
    },

    subscribe(fn) {
      const off = changes.subscribe((reason) => fn({ reason }));
      fn({ reason: 'init' });
      return off;
    },

    destroy() {
      if (store) store.unobserve(onStoreChange);
      awareness.destroy();
      boundView = null;
    },
  };

  return controller;
}
