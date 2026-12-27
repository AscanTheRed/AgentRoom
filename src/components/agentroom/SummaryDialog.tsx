import { useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import { Copy, Download, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { deliverTextFile } from "@/lib/download";
import type { SummaryResult } from "@/lib/summary";
import { Markdown } from "./bits";
import { HelpTip } from "./HelpTip";
import { useShell } from "./shell-context";

export interface SummaryOutcome {
  /** What the API agent wrote, or why it could not. */
  result: SummaryResult;
  /** The recap built without AI, shown when no API agent wrote one. */
  recap: string;
  /** The prompt with the transcript, to paste into another assistant by hand. */
  prompt: string;
}

function copy(text: string, label: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(`${label} copied`),
    () => toast.error("Copy failed. Select the text and copy it by hand."),
  );
}

/** Shows an on-demand summary with Copy and Download. Nothing is generated until the dialog opens. */
export function SummaryDialog({
  open,
  onOpenChange,
  title,
  filename,
  generate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  filename: () => string;
  generate: () => Promise<SummaryOutcome>;
}) {
  const shell = useShell();
  const { mutate, reset, data, isPending, error } = useMutation({ mutationFn: generate });
  useEffect(() => {
    if (open) mutate();
    else reset();
  }, [open, mutate, reset]);

  const written = data?.result.ok ? data.result : null;
  const text = data ? (written ? written.summary : data.recap) : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {title}
            <HelpTip label="Summary">
              <p>Made only when you ask. It covers what was discussed, what was decided and what is still open.</p>
              <p>It is written by one of your API agents. Animates companions and other MCP Server agents are never asked, so it stays out of their memory.</p>
            </HelpTip>
          </DialogTitle>
          <DialogDescription>
            {isPending ? "Writing the summary…" : written ? `Written by ${written.agentName}, an API agent.` : data ? "No API agent wrote this one: below is an automatic recap." : "What was discussed, what was decided, and what is still open."}
          </DialogDescription>
        </DialogHeader>

        {isPending && (
          <div role="status" className="space-y-2 py-6">
            <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-3 w-full animate-pulse rounded bg-muted" />
            <div className="h-3 w-5/6 animate-pulse rounded bg-muted" />
          </div>
        )}
        {error && (
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            The summary could not be made: {error.message}
          </p>
        )}
        {data && !written && (
          <div className="space-y-3 rounded-lg border border-dashed p-3 text-sm">
            <p className="text-muted-foreground">
              {data.result.ok === false && data.result.reason === "no_api_agent"
                ? "You have no API agent yet. A summary is only ever written by an API agent (such as Grok), never by an MCP Server companion, so their memory stays clean."
                : data.result.ok === false
                  ? data.result.detail
                  : ""}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                className="gap-1.5"
                onClick={() => {
                  onOpenChange(false);
                  shell.openAgentDialog({ preset: { tab: "openai" } });
                }}
              >
                <Plus className="size-3.5" /> Add an API agent
              </Button>
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => copy(data.prompt, "Prompt and transcript")}>
                <Copy className="size-3.5" /> Copy prompt + transcript
              </Button>
            </div>
          </div>
        )}
        {data && (
          <div data-testid="summary-text" className="rounded-lg border bg-card p-4">
            <Markdown>{text}</Markdown>
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" className="gap-1.5" disabled={isPending} onClick={() => mutate()}>
            <RefreshCw className="size-4" /> Try again
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" className="gap-1.5" disabled={!data} onClick={() => copy(text, "Summary")}>
              <Copy className="size-4" /> Copy
            </Button>
            <Button
              className="gap-1.5"
              disabled={!data}
              onClick={() =>
                void deliverTextFile(text, filename()).then((result) => {
                  if (result !== "cancelled") toast.success("Summary downloaded");
                })
              }
            >
              <Download className="size-4" /> Download
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
