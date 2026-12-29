import { Link, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import ReactMarkdown from "react-markdown";
import { cn } from "@/lib/utils";

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-semibold tracking-tight", className)}>
      <img src="/favicon.svg" alt="" className="size-6 rounded-md" />
      AgentRoom
    </span>
  );
}

const ROLE_STYLES: Record<string, string> = {
  companion: "bg-companion/15 text-companion",
  advisor: "bg-advisor/15 text-advisor",
  specialist: "bg-specialist/15 text-specialist",
};
const ROLE_LABELS: Record<string, string> = { companion: "Companion", advisor: "Advisor", specialist: "Specialist" };

export function roleLabel(role: string | null): string {
  return (role && ROLE_LABELS[role]) || "Agent";
}

export function RoleBadge({ role, className }: { role: string | null; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wide",
        (role && ROLE_STYLES[role]) || "bg-muted text-muted-foreground",
        className,
      )}
    >
      {roleLabel(role)}
    </span>
  );
}

const CONNECTOR_LABELS: Record<string, string> = { openai_compatible: "API", mcp_remote: "MCP Server", external: "Incoming agent", local_browser: "Local LLM" };

/** How an agent is connected, in the words the Add agent wizard uses. A Local LLM agent keeps that name on both of its roads. */
export function connectorLabel(connector: string, localRunner?: string | null): string {
  if (localRunner) return "Local LLM";
  return CONNECTOR_LABELS[connector] ?? "Agent";
}

const STATUS: Record<string, { label: string; dot: string; text: string }> = {
  connected: { label: "Connected", dot: "bg-success", text: "text-success" },
  needs_auth: { label: "Needs Auth", dot: "bg-warning", text: "text-warning" },
  error: { label: "Error", dot: "bg-destructive", text: "text-destructive" },
  missing_webhook_and_secret: { label: "Missing webhook & secret", dot: "bg-yellow-400", text: "text-yellow-500" },
  missing_webhook: { label: "Missing webhook", dot: "bg-yellow-400", text: "text-yellow-500" },
  missing_secret: { label: "Missing secret", dot: "bg-yellow-400", text: "text-yellow-500" },
};

export function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, dot: "bg-muted-foreground", text: "text-muted-foreground" };
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium", s.text)}>
      <span className={cn("size-1.5 rounded-full", s.dot)} />
      {s.label}
    </span>
  );
}

export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cn("md text-sm", className)}>
      <ReactMarkdown
        components={{
          a: ({ href, children: label }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {label}
            </a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

export function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <div className="flex h-full min-h-60 flex-1 items-center justify-center p-6">
      <div className="max-w-sm text-center">
        <h2 className="text-lg font-semibold">This didn't load</h2>
        <p className="mt-2 text-sm text-muted-foreground">{error instanceof Error ? error.message : "Something went wrong."}</p>
        <button
          onClick={() => {
            void router.invalidate();
            reset();
          }}
          className="mt-4 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          Try again
        </button>
      </div>
    </div>
  );
}

export function RoomNotFound() {
  return (
    <div className="flex h-full min-h-60 flex-1 items-center justify-center p-6">
      <div className="max-w-sm text-center">
        <h2 className="text-lg font-semibold">Room not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">It may have been removed, or you are not a member of it.</p>
        <Link to="/app" className="mt-4 inline-flex rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
          Back to rooms
        </Link>
      </div>
    </div>
  );
}
