import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveProfile } from "@/lib/profile.functions";
import { Logo } from "./bits";

/** First-entry prompt in local-first mode: asks what the user wants to be called instead of using a fake "Local User" name. */
export function LocalNameGate() {
  const queryClient = useQueryClient();
  const save = useServerFn(saveProfile);
  const [name, setName] = useState("");

  const mutation = useMutation({
    mutationFn: () => save({ data: { displayName: name.trim(), avatar: null, accentColor: null } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["profile"] });
    },
    onError: (e) => toast.error(e.message),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || mutation.isPending) return;
    mutation.mutate();
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border bg-card p-6 shadow-lg">
        <Logo className="text-lg" />
        <h1 className="mt-6 text-xl font-semibold tracking-tight">What would you like to be called?</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This name is shown to agents and anyone you invite to a room. You can change it anytime in your profile.
        </p>
        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          <div className="space-y-2">
            <Label htmlFor="initial-display-name">Your name</Label>
            <Input
              id="initial-display-name"
              autoFocus
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Alex"
            />
          </div>
          <Button type="submit" className="w-full" disabled={!name.trim() || mutation.isPending}>
            {mutation.isPending ? "Entering…" : "Continue to AgentRoom"}
          </Button>
        </form>
      </div>
    </div>
  );
}
