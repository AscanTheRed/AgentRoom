import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Outlet, useMatch } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { AgentDialog } from "@/components/agentroom/AgentDialog";
import { BetaDisclaimerGate } from "@/components/agentroom/BetaDisclaimerGate";
import { LocalNameGate } from "@/components/agentroom/LocalNameGate";
import { RouteError, RoomNotFound } from "@/components/agentroom/bits";
import { MobileBottomNav } from "@/components/agentroom/mobile/MobileBottomNav";
import { NewRoomDialog } from "@/components/agentroom/NewRoomDialog";
import { ShellContext, type AgentPreset, type MobileTab, type Shell } from "@/components/agentroom/shell-context";
import { Sidebar } from "@/components/agentroom/Sidebar";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useSidebarRealtime } from "@/hooks/use-realtime";
import type { Tables } from "@/integrations/supabase/types";
import { startAgentOAuth } from "@/lib/agents.functions";
import { agentsQuery, profileQuery, roomsQuery } from "@/lib/queries";

export const Route = createFileRoute("/_authenticated/app")({
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(profileQuery()),
      context.queryClient.ensureQueryData(roomsQuery()),
      context.queryClient.ensureQueryData(agentsQuery()),
    ]);
  },
  head: () => ({ meta: [{ title: "AgentRoom" }, { name: "robots", content: "noindex" }] }),
  component: AppLayout,
  errorComponent: RouteError,
  notFoundComponent: RoomNotFound,
});

function AppLayout() {
  const queryClient = useQueryClient();
  const startOAuth = useServerFn(startAgentOAuth);
  const [navOpen, setNavOpen] = useState(false);
  const [roomOpen, setRoomOpen] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const [agent, setAgent] = useState<Tables<"agents"> | null>(null);
  const [preset, setPreset] = useState<AgentPreset | null>(null);
  // Phones only: which Home tab is showing, and whether a room (which has its own header) is open.
  const [mobileTab, setMobileTab] = useState<MobileTab>("rooms");
  const inRoom = useMatch({ from: "/_authenticated/app/$roomId", shouldThrow: false }) !== undefined;
  useSidebarRealtime();
  // One-time Beta & Non-Profit notice: the route loader has already loaded the profile, so no flash.
  const profile = useQuery(profileQuery());

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data: unknown = event.data;
      if (data && typeof data === "object" && "type" in data && data.type === "agentroom-oauth") {
        void queryClient.invalidateQueries({ queryKey: ["agents"] });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [queryClient]);

  const connectAgent = useCallback(
    (agentId: string) => {
      const features = "popup,width=520,height=720";
      const popup = window.open("about:blank", "agentroom-oauth", features);
      startOAuth({ data: { agentId, origin: window.location.origin } })
        .then(({ url }) => {
          if (popup && !popup.closed) {
            popup.location.href = url;
          } else {
            toast("Approve access to connect this agent", {
              duration: 60_000,
              action: { label: "Open sign-in", onClick: () => window.open(url, "agentroom-oauth", features) },
            });
          }
        })
        .catch((error: unknown) => {
          popup?.close();
          toast.error(error instanceof Error ? error.message : "Sign-in could not be started.");
          void queryClient.invalidateQueries({ queryKey: ["agents"] });
        });
    },
    [startOAuth, queryClient],
  );

  const shell = useMemo<Shell>(
    () => ({
      openSidebar: () => setNavOpen(true),
      openNewRoom: () => {
        setNavOpen(false);
        setRoomOpen(true);
      },
      openAgentDialog: (target) => {
        setAgent(target && "agent" in target ? target.agent : null);
        setPreset(target && "preset" in target ? target.preset : null);
        setNavOpen(false);
        setAgentOpen(true);
      },
      connectAgent,
      mobileTab,
      setMobileTab,
    }),
    [connectAgent, mobileTab],
  );

  if (!profile.data) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background" role="status" aria-label="Loading">
        <span className="size-6 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-primary" />
      </div>
    );
  }
  if (profile.data.needsInitialName || !profile.data.displayName.trim()) return <LocalNameGate />;
  if (!profile.data.betaDisclaimerAcceptedAt) return <BetaDisclaimerGate />;

  return (
    <ShellContext.Provider value={shell}>
      <TooltipProvider delayDuration={250}>
      <div className="flex h-dvh overflow-hidden bg-background">
        <aside className="hidden w-72 shrink-0 border-r md:flex">
          <Sidebar />
        </aside>
        <Sheet open={navOpen} onOpenChange={setNavOpen}>
          <SheetContent side="left" className="w-80 p-0 md:hidden">
            <SheetTitle className="sr-only">Rooms and agents</SheetTitle>
            <SheetDescription className="sr-only">Switch rooms or manage your agents.</SheetDescription>
            <Sidebar onNavigate={() => setNavOpen(false)} />
          </SheetContent>
        </Sheet>
        <main className="flex min-w-0 flex-1">
          <Outlet />
        </main>
      </div>
      {!inRoom && <MobileBottomNav />}
      <NewRoomDialog open={roomOpen} onOpenChange={setRoomOpen} />
      <AgentDialog open={agentOpen} onOpenChange={setAgentOpen} agent={agent} preset={preset} onConnect={connectAgent} />
      </TooltipProvider>
    </ShellContext.Provider>
  );
}
