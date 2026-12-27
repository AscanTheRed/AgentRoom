import { createFileRoute, Outlet } from "@tanstack/react-router";

// Local-first mode: /app opens directly without any login gate.
export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  component: () => <Outlet />,
});
