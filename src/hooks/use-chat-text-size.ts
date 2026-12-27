// The reader's own chat text size on phones: this browser only, shared live between every place that shows it.
import { useCallback, useSyncExternalStore } from "react";

export type ChatTextSize = "small" | "normal" | "large";

export const CHAT_TEXT_SIZE_KEY = "agentroom:chat-text-size";
export const CHAT_TEXT_SIZE_EVENT = "agentroom:chat-text-size-change";
export const CHAT_TEXT_SIZES: readonly ChatTextSize[] = ["small", "normal", "large"];
export const CHAT_TEXT_SIZE_LABEL: Record<ChatTextSize, string> = { small: "Small", normal: "Normal", large: "Large" };

export const CHAT_TEXT_SIZE_CLASS: Record<ChatTextSize, string> = {
  small: "text-[13px] leading-[1.45]",
  normal: "text-sm leading-relaxed",
  large: "text-base leading-relaxed",
};

function parse(value: string | null): ChatTextSize {
  return value === "small" || value === "large" ? value : "normal";
}

function read(): ChatTextSize {
  try {
    return parse(window.localStorage.getItem(CHAT_TEXT_SIZE_KEY));
  } catch {
    // Storage may be unavailable.
    return "normal";
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHAT_TEXT_SIZE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHAT_TEXT_SIZE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useChatTextSize(): { textSize: ChatTextSize; setTextSize: (size: ChatTextSize) => void; textSizeClass: string } {
  // The server and the first client render use Normal; the saved size follows right after.
  const textSize = useSyncExternalStore<ChatTextSize>(subscribe, read, () => "normal");
  const setTextSize = useCallback((size: ChatTextSize) => {
    try {
      window.localStorage.setItem(CHAT_TEXT_SIZE_KEY, size);
    } catch {
      // The choice still applies nowhere without storage; nothing to roll back.
    }
    window.dispatchEvent(new Event(CHAT_TEXT_SIZE_EVENT));
  }, []);
  return { textSize, setTextSize, textSizeClass: CHAT_TEXT_SIZE_CLASS[textSize] };
}
