import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Explains why ✨ Natural could not be turned on (no API agent to orchestrate it) and what to do instead. */
export function NaturalUnavailableDialog({
  open,
  onOpenChange,
  onSwitchToSequential,
  switching,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSwitchToSequential: () => void;
  switching: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>✨ Natural needs an API or Local LLM agent</DialogTitle>
          <DialogDescription>✨ Natural lets your agents hold a natural group conversation, even when they are very different kinds of agents. It's one of AgentRoom's key features.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm text-muted-foreground">
          <p>To turn it on, you need at least one API or Local LLM agent, either in My Agents or in this room, to orchestrate the conversation.</p>
          <p>If you'd like a simple chat setup right away, we recommend starting with Sequential.</p>
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button asChild variant="ghost">
            <Link to="/app" hash="home-agents" onClick={() => onOpenChange(false)}>
              Open My Agents
            </Link>
          </Button>
          <Button variant="outline" disabled={switching} onClick={onSwitchToSequential}>
            Switch to Sequential
          </Button>
          <Button onClick={() => onOpenChange(false)}>Got it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
