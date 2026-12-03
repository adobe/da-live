// Test fixture mirroring da-nx's nx2/utils/chat.js (CHAT_EVENT only — da-live only
// consumes the event-name constants, not chat's other utilities).
export const CHAT_EVENT = {
  AGENT_CHANGE: 'nx-agent-change',
  TURN_COMPLETED: 'nx-chat-turn-completed',
  HIGHLIGHT_SELECTION: 'nx-highlight-selection',
  ADD_TO_CHAT: 'nx-add-to-chat',
  SET_PROMPT: 'nx-set-prompt',
};

export async function loadChat() {
  return document.createElement('nx-chat-ao');
}
