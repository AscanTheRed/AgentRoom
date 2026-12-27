import { createFileRoute, redirect } from "@tanstack/react-router";
import { safeReturnPath } from "@/lib/auth";

export const Route = createFileRoute("/auth")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string; mode?: string } => {
    const redir = safeReturnPath(search["redirect"]);
    const mode = typeof search["mode"] === "string" ? search["mode"] : undefined;
    return {
      ...(redir ? { redirect: redir } : {}),
      ...(mode ? { mode } : {}),
    };
  },
  beforeLoad: ({ search }) => {
    throw redirect({ to: search.redirect ?? "/app" });
  },
  component: () => null,
});
