import { useEffect, useRef, useState } from "react";
import { Check, Pipette } from "lucide-react";
import { ACCENT_COLORS, ACCENT_KEYS, checkMarkOn, isAccentKey, isCustomAccentColor, type AccentKey, type AgentAccentColor, type CustomAccentColor } from "@/lib/accent-colors";
import { cn } from "@/lib/utils";

type Props = {
  value: string | null;
  idPrefix: string;
  defaultLabel?: string;
} & (
  | { allowCustom?: false; onChange: (value: AccentKey | null) => void }
  /** Agents only: adds a "Custom" swatch that opens the browser's color picker. */
  | { allowCustom: true; onChange: (value: AgentAccentColor | null) => void }
);

const SWATCH = "inline-flex size-7 items-center justify-center rounded-full outline-hidden ring-offset-2 ring-offset-background transition-shadow focus-visible:ring-2 focus-visible:ring-ring";

/** Swatches for a participant's message border color; "Default" leaves the usual look. */
export function AccentColorPicker(props: Props) {
  const { value, idPrefix, defaultLabel = "Default" } = props;
  const selected = isAccentKey(value) ? value : null;
  const customSelected = props.allowCustom && isCustomAccentColor(value) ? value : null;
  const nothingSelected = selected === null && customSelected === null;
  const labelId = `${idPrefix}-accent-label`;
  return (
    <div className="space-y-1.5">
      <p id={labelId} className="text-sm font-medium">
        Message border color
      </p>
      <div role="radiogroup" aria-labelledby={labelId} className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          role="radio"
          aria-checked={nothingSelected}
          onClick={() => props.onChange(null)}
          className={cn(
            "h-7 rounded-full border px-2.5 text-xs text-muted-foreground outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring",
            nothingSelected && "border-foreground text-foreground",
          )}
        >
          {defaultLabel}
        </button>
        {ACCENT_KEYS.map((key) => {
          const { label, color } = ACCENT_COLORS[key];
          const active = selected === key;
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={label}
              title={label}
              onClick={() => props.onChange(key)}
              style={{ backgroundColor: color }}
              className={cn(SWATCH, active && "ring-2 ring-foreground")}
            >
              {active && <Check className="size-4 text-black" aria-hidden />}
            </button>
          );
        })}
        {props.allowCustom && <CustomSwatch selected={customSelected} onPick={props.onChange} />}
      </div>
    </div>
  );
}

/** The "Custom" swatch: shows the custom color once one was picked, a rainbow ring with a pipette before that. */
function CustomSwatch({ selected, onPick }: { selected: CustomAccentColor | null; onPick: (value: CustomAccentColor) => void }) {
  const input = useRef<HTMLInputElement>(null);
  // The custom color stays on the swatch after the person moves on to a palette color.
  const [custom, setCustom] = useState<CustomAccentColor | null>(selected);
  useEffect(() => {
    if (selected) setCustom(selected);
  }, [selected]);
  const open = () => {
    if (custom && !selected) onPick(custom);
    const el = input.current;
    if (!el) return;
    if (typeof el.showPicker === "function") el.showPicker();
    else el.click();
  };
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        role="radio"
        aria-checked={selected !== null}
        aria-label="Custom color"
        title={custom ? `Custom color ${custom}` : "Custom color"}
        onClick={open}
        style={custom ? { backgroundColor: custom } : { backgroundImage: "conic-gradient(from 0deg, #f43f5e, #f59e0b, #84cc16, #06b6d4, #6366f1, #d946ef, #f43f5e)" }}
        className={cn(SWATCH, selected && "ring-2 ring-foreground")}
      >
        {selected ? (
          <Check className={cn("size-4", checkMarkOn(selected) === "black" ? "text-black" : "text-white")} aria-hidden />
        ) : (
          !custom && (
            <span className="inline-flex size-5 items-center justify-center rounded-full bg-background">
              <Pipette className="size-3 text-foreground" aria-hidden />
            </span>
          )
        )}
      </button>
      <input
        ref={input}
        type="color"
        tabIndex={-1}
        aria-hidden
        value={custom ?? "#888888"}
        onChange={(e) => {
          const hex = e.target.value.toLowerCase();
          if (isCustomAccentColor(hex)) {
            setCustom(hex);
            onPick(hex);
          }
        }}
        className="pointer-events-none absolute inset-0 size-full opacity-0"
      />
    </span>
  );
}
