// The Small / Normal / Large choice for chat text on phones, shared by Room tools and the You tab.
import { CHAT_TEXT_SIZE_LABEL, CHAT_TEXT_SIZES, useChatTextSize } from "@/hooks/use-chat-text-size";
import { cn } from "@/lib/utils";

export function MobileTextSizeControl({ className }: { className?: string }) {
  const { textSize, setTextSize } = useChatTextSize();
  return (
    <div role="radiogroup" aria-label="Chat text size" className={cn("grid grid-cols-3 gap-1.5", className)}>
      {CHAT_TEXT_SIZES.map((size) => (
        <button
          key={size}
          type="button"
          role="radio"
          aria-checked={textSize === size}
          onClick={() => setTextSize(size)}
          className={cn(
            "h-11 rounded-lg border text-sm font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
            textSize === size ? "border-primary/60 bg-primary/15 text-primary" : "border-border/60 bg-card/60 text-foreground",
          )}
        >
          {CHAT_TEXT_SIZE_LABEL[size]}
        </button>
      ))}
    </div>
  );
}
