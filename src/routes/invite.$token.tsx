import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Logo } from "@/components/agentroom/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { acceptGuestInvite } from "@/lib/rooms.functions";

export const Route = createFileRoute("/invite/$token")({
  head: () => ({
    meta: [
      { title: "You're invited to a room — AgentRoom" },
      { name: "description", content: "Join a shared AgentRoom chat with people and AI agents." },
      { property: "og:title", content: "You're invited to a room — AgentRoom" },
      { property: "og:description", content: "Join a shared AgentRoom chat with people and AI agents." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: InvitePage,
});

function InvitePage() {
  const { token } = Route.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const acceptGuest = useServerFn(acceptGuestInvite);
  const [displayName, setDisplayName] = useState("");

  const join = useMutation({
    mutationFn: () => acceptGuest({ data: { token, displayName: displayName.trim() } }),
    onSuccess: async ({ roomId }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["profile"] }),
        queryClient.invalidateQueries({ queryKey: ["rooms"] }),
      ]);
      void navigate({ to: "/app/$roomId", params: { roomId } });
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!displayName.trim() || join.isPending) return;
    join.mutate();
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="text-center">
          <Logo className="text-lg" />
          <h1 className="mt-8 text-2xl font-semibold tracking-tight">You're invited to a room</h1>
          <p className="mt-2 text-sm text-muted-foreground">Choose your name to join the people and AI agents already there.</p>
          <p className="mt-2 text-xs text-muted-foreground">
            This link is single-use: it lets one person join, and it expires 7 days after it was created if nobody uses it.
          </p>
        </div>
        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          <div className="space-y-2">
            <Label htmlFor="guest-display-name">Your name</Label>
            <Input
              id="guest-display-name"
              autoFocus
              maxLength={60}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Sam"
            />
          </div>
          <Button type="submit" className="w-full" disabled={!displayName.trim() || join.isPending}>
            {join.isPending ? "Joining…" : "Join room"}
          </Button>
        </form>
        {join.isError && (
          <p role="alert" className="mt-4 text-center text-sm text-destructive">
            {join.error.message}
          </p>
        )}
      </div>
    </div>
  );
}
