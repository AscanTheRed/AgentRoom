import { Bot, Sparkles, Plug } from "lucide-react";
import { cn } from "@/lib/utils";

export type IncomingKind = "grokbot" | "muse" | "other";

const OPTIONS: { kind: IncomingKind; title: string; text: string; Icon: typeof Bot }[] = [
  { kind: "grokbot", title: "Grok Bot", text: "Connects with a token and is woken by a webhook routine.", Icon: Bot },
  { kind: "muse", title: "Muse", text: "Listens to your rooms on its own. Optional wake-up email.", Icon: Sparkles },
  { kind: "other", title: "Other", text: "Any other incoming agent, such as Claude. Token and optional webhook.", Icon: Plug },
];

/** Three explicit incoming-agent types, shown under Incoming agent on the first wizard screen. */
export function IncomingKindChoice({ value, onChange }: { value: IncomingKind; onChange: (kind: IncomingKind) => void }) {
  return (
    <fieldset className="space-y-1.5 border-t px-3 py-2.5">
      <legend className="sr-only">Incoming agent type</legend>
      <p className="text-xs font-medium">Which incoming agent?</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {OPTIONS.map(({ kind, title, text, Icon }) => {
          const selected = value === kind;
          return (
            <label
              key={kind}
              data-testid={`incoming-kind-${kind}`}
              className={cn(
                "flex cursor-pointer flex-col gap-1 rounded-md border p-2.5 transition-colors",
                selected ? "border-primary bg-primary/10" : "bg-background hover:bg-accent/40",
              )}
            >
              <input
                type="radio"
                name="incoming-kind"
                value={kind}
                checked={selected}
                onChange={() => onChange(kind)}
                className="sr-only"
              />
              <span className="flex items-center gap-1.5 text-sm font-medium">
                <Icon className="size-4 text-primary" /> {title}
              </span>
              <span className="text-[11px] leading-4 text-muted-foreground">{text}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
