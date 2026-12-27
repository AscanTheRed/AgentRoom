// The three-tab bar at the bottom of the app on phones (below 768px). Never shown inside a room.
import { useSuspenseQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { Bot, MessageSquare, User, type LucideIcon } from "lucide-react";
import { roomsQuery } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { useShell, type MobileTab } from "../shell-context";

const TABS: readonly { tab: MobileTab; label: string; icon: LucideIcon }[] = [
  { tab: "rooms", label: "Rooms", icon: MessageSquare },
  { tab: "agents", label: "Agents", icon: Bot },
  { tab: "you", label: "You", icon: User },
];

export function MobileBottomNav() {
  const shell = useShell();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { data: rooms } = useSuspenseQuery(roomsQuery());
  const unread = rooms.reduce((sum, room) => sum + room.unread, 0);
  const onHome = pathname.replace(/\/+$/, "") === "/app";
  // Help is reached from the You tab, so it keeps that tab lit.
  const active: MobileTab = onHome ? (shell.mobileTab ?? "rooms") : "you";

  return (
    <nav aria-label="Main" data-testid="mobile-bottom-nav" className="fixed inset-x-0 bottom-0 z-30 border-t border-border/60 bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden">
      <div className="grid min-h-14 grid-cols-3">
        {TABS.map(({ tab, label, icon: Icon }) => {
          const current = active === tab;
          return (
            <button
              key={tab}
              type="button"
              aria-current={current ? "page" : undefined}
              onClick={() => {
                shell.setMobileTab?.(tab);
                if (!onHome) void navigate({ to: "/app" });
              }}
              className={cn(
                "flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                current ? "text-primary" : "text-muted-foreground",
              )}
            >
              <span className="relative">
                <Icon className="size-5" aria-hidden="true" />
                {tab === "rooms" && unread > 0 && (
                  <span data-testid="mobile-nav-unread" aria-label={`${unread} unread`} className="absolute -right-3 -top-1.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground">
                    {unread > 99 ? "99+" : unread}
                  </span>
                )}
              </span>
              {label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
