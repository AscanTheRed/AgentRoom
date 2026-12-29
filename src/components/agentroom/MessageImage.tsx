import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Eye, X } from "lucide-react";
import { chatImageUrl } from "@/lib/vision";
import { cn } from "@/lib/utils";

export function MessageImage({
  imagePath,
  description,
  compact = false,
  audienceHint = null,
  recognizedLabel = null,
}: {
  imagePath: string;
  description: string | null;
  compact?: boolean;
  /** Shown to people when the image was shared only with some agents, e.g. "Only Yuki can see this". */
  audienceHint?: string | null;
  /** Shown to people under the image, e.g. "Recognized: Ani". */
  recognizedLabel?: string | null;
}) {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [showDescription, setShowDescription] = useState(false);
  const src = chatImageUrl(imagePath);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxOpen]);

  return (
    <div className={cn("flex flex-col gap-1.5", compact ? "mb-1" : "mb-1.5")}>
      <button
        type="button"
        onClick={() => setLightboxOpen(true)}
        aria-label="Enlarge shared image"
        className="group relative block w-fit max-w-full overflow-hidden rounded-xl border border-border/50 bg-muted/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        <img
          src={src}
          alt="Shared image"
          loading="lazy"
          className={cn("block max-w-full cursor-zoom-in object-contain transition-opacity group-hover:opacity-95", compact ? "max-h-56" : "max-h-72")}
        />
      </button>
      {audienceHint && (
        <p className="text-[11px] text-muted-foreground" data-testid="image-audience-hint">
          {audienceHint}
        </p>
      )}
      {recognizedLabel && (
        <p className="text-[11px] text-muted-foreground" data-testid="image-recognized-label">
          {recognizedLabel}
        </p>
      )}
      {description && (
        <div className="max-w-md">
          <button
            type="button"
            onClick={() => setShowDescription((v) => !v)}
            aria-expanded={showDescription}
            className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Eye className="size-3 shrink-0" aria-hidden="true" />
            <span>{showDescription ? "Hide description" : "What agents see"}</span>
            {showDescription ? <ChevronUp className="size-3 shrink-0" /> : <ChevronDown className="size-3 shrink-0" />}
          </button>
          {showDescription && (
            <p className="mt-1 rounded-lg border border-border/50 bg-background/60 px-2.5 py-1.5 text-xs leading-relaxed text-muted-foreground">
              {description}
            </p>
          )}
        </div>
      )}
      {lightboxOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Full-size shared image"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-xs"
          onClick={() => setLightboxOpen(false)}
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(false)}
            aria-label="Close image"
            className="fixed top-4 right-4 inline-flex size-10 items-center justify-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-white"
          >
            <X className="size-5" />
          </button>
          <img
            src={src}
            alt="Shared image"
            className="max-h-[90vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
