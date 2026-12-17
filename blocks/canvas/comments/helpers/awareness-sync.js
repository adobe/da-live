export function createAwarenessSync({ wsProvider, commentsStore: store }) {
  const awareness = wsProvider?.awareness;

  let lastVersion = 0;

  // Other editors read only these comments; changes in the same millisecond still differ.
  const broadcastChange = ({ changed = [], deleted = [] } = {}) => {
    lastVersion = Math.max(Date.now(), lastVersion + 1);
    try {
      awareness?.setLocalStateField('comments', { version: lastVersion, changed, deleted });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('[comments] broadcast failed', err);
    }
  };

  let onRemoteUpdate = null;
  if (awareness) {
    const lastSeenVersions = new Map();
    onRemoteUpdate = ({ added, updated, removed }) => {
      removed?.forEach((id) => lastSeenVersions.delete(id));
      const myId = awareness.clientID;
      const changed = new Set();
      const deleted = new Set();
      let reloadAll = false;
      [...added, ...updated]
        .filter((id) => id !== myId)
        .forEach((id) => {
          const comments = awareness.getStates().get(id)?.comments;
          const v = comments?.version;
          if (!v || v === lastSeenVersions.get(id)) return;
          lastSeenVersions.set(id, v);
          // Editors on an older da-live send only the version.
          if (!Array.isArray(comments.changed) || !Array.isArray(comments.deleted)) {
            reloadAll = true;
            return;
          }
          comments.changed.forEach((c) => changed.add(c));
          comments.deleted.forEach((c) => deleted.add(c));
        });
      if (reloadAll) {
        store?.refresh();
      } else if (changed.size || deleted.size) {
        store?.refreshIds({ changed: [...changed], deleted: [...deleted] });
      }
    };
    awareness.on('update', onRemoteUpdate);
  }

  return {
    broadcastChange,

    getCurrentUser() {
      return awareness?.getLocalState()?.user ?? null;
    },

    getPresentUsers() {
      if (!awareness) return [];
      return [...awareness.getStates().values()].map((state) => state.user).filter(Boolean);
    },

    onCurrentUserChange(fn) {
      if (!awareness) return () => {};
      let prevUserId = awareness.getLocalState()?.user?.id;
      const wrapped = () => {
        const nextUserId = awareness.getLocalState()?.user?.id;
        if (nextUserId === prevUserId) return;
        prevUserId = nextUserId;
        fn();
      };
      awareness.on('update', wrapped);
      return () => awareness.off('update', wrapped);
    },

    destroy() {
      if (onRemoteUpdate) {
        awareness?.off('update', onRemoteUpdate);
        onRemoteUpdate = null;
      }
    },
  };
}
