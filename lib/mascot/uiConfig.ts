/**
 * Single master UI feature flag for Hello Pizza Cafe Voice Mascot.
 * Set NEXT_PUBLIC_MASCOT_SHOW_CHAT_HISTORY="false" for production launch
 * to completely hide the chat history UI while keeping the side mascot,
 * live subtitle, customization cards, and backend working memory 100% active.
 */
export function isChatHistoryEnabled(): boolean {
  return process.env.NEXT_PUBLIC_MASCOT_SHOW_CHAT_HISTORY !== "false";
}

export const MASCOT_UI_CONFIG = {
  // Default true during QA/testing; flip NEXT_PUBLIC_MASCOT_SHOW_CHAT_HISTORY="false" to hide.
  get showChatHistory(): boolean {
    return isChatHistoryEnabled();
  },
} as const;
