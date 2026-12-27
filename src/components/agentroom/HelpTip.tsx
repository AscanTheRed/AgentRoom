import { useState, type ReactElement, type ReactNode } from "react";
import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * A small "i" button that explains the thing next to it. Opens on mouse hover, on keyboard focus
 * and on a touch tap; closes on leaving, Escape, or a tap elsewhere.
 */
export function HelpTip({ label, children, className, side = "top" }: { label: string; children: ReactNode; className?: string; side?: "top" | "bottom" | "left" | "right" }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Help: ${label}`}
          data-help-tip=""
          className={cn(
            "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
          onPointerEnter={(e) => {
            if (e.pointerType === "mouse") setOpen(true);
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") setOpen(false);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onClick={(e) => {
            // A tap or click always shows the tip; it never toggles it away under the finger.
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }}
        >
          <Info className="size-3.5" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side={side}
        role="tooltip"
        className="w-72 max-w-[calc(100vw-2rem)] p-3 text-xs leading-relaxed"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <p className="mb-1 font-medium text-foreground">{label}</p>
        <div className="space-y-1.5 text-muted-foreground">{children}</div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Rich help attached to the control it explains. A nested provider gives these longer explanations
 * a deliberate 600 ms delay without changing the short hints elsewhere in the app.
 */
export function HoverHelp({
  label,
  content,
  children,
  side = "bottom",
}: {
  label: string;
  content: ReactNode;
  children: ReactElement;
  side?: "top" | "bottom" | "left" | "right";
}) {
  return (
    <TooltipProvider delayDuration={600} skipDelayDuration={0}>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent
          side={side}
          className="w-96 max-w-[calc(100vw-2rem)] border border-border bg-popover p-3 text-left text-xs leading-relaxed text-popover-foreground shadow-md"
        >
          <p className="mb-1 font-medium">{label}</p>
          <div className="space-y-1.5 text-muted-foreground">{content}</div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** A short hover and keyboard-focus label for a button that already says what it does to screen readers. */
export function Hint({ text, children, side = "bottom" }: { text: string; children: ReactElement; side?: "top" | "bottom" | "left" | "right" }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} className="max-w-64">
        {text}
      </TooltipContent>
    </Tooltip>
  );
}
