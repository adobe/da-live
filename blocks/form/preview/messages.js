/** Accept only the configured frame's exact, non-opaque origin. */
export function isPreviewMessage(event, frame, url) {
  if (!frame?.contentWindow || event.source !== frame.contentWindow || !url) return false;
  try {
    if (event.origin === 'null') return false;
    if ('Origin' in globalThis) {
      return globalThis.Origin.from(event.origin)
        .isSameOrigin(globalThis.Origin.from(url));
    }
    return new URL(event.origin).origin === new URL(url).origin;
  } catch {
    return false;
  }
}

export function readyProtocol(message) {
  if (message?.type === 'sc:ready' && message.v === 1) return 'sc';
  if (message?.type === 'structured-content-ready') return 'legacy';
  return null;
}

export function draftMessage(protocol, context, data) {
  const { org, site, path } = context;
  return protocol === 'sc'
    ? {
      v: 1, type: 'sc:draft', org, site, path, data,
    }
    : { type: 'structured-content', org, site, path, data };
}
