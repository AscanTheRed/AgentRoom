import { useContext, useEffect, useState } from "react";
import { QueryClient, QueryClientContext, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronDown, ChevronRight, Globe } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { publicUrlQuery } from "@/lib/queries";
import { savePublicUrlSetting } from "@/lib/settings.functions";

const FALLBACK_QC = new QueryClient();

export function usePublicUrl(): string {
  const client = useContext(QueryClientContext);
  const query = useQuery({ ...publicUrlQuery(), enabled: Boolean(client) }, client ?? FALLBACK_QC);
  return client ? (query.data?.publicUrl ?? "") : "";
}

export function effectiveOrigin(publicUrl: string | undefined): string {
  const clean = (publicUrl ?? "").trim().replace(/\/+$/, "");
  if (clean) return clean;
  if (typeof window !== "undefined") return window.location.origin;
  return "";
}

export function isLocalOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "0.0.0.0";
  } catch {
    return true;
  }
}

export function PublicUrlConfig({
  compact = false,
  idPrefix = "public-url",
}: {
  compact?: boolean;
  idPrefix?: string;
}) {
  const queryClient = useQueryClient();
  const { data } = useQuery(publicUrlQuery());
  const save = useServerFn(savePublicUrlSetting);
  const [value, setValue] = useState(data?.publicUrl ?? "");
  const [showGuide, setShowGuide] = useState(false);

  useEffect(() => {
    setValue(data?.publicUrl ?? "");
  }, [data?.publicUrl]);

  const mutation = useMutation({
    mutationFn: () => save({ data: { publicUrl: value } }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: ["public-url"] });
      toast.success(res.publicUrl ? "Public URL saved" : "Public URL cleared");
    },
    onError: (e) => toast.error(e.message),
  });

  const dirty = value.trim() !== (data?.publicUrl ?? "");
  const inputId = `${idPrefix}-input`;

  return (
    <div className="space-y-2.5 rounded-lg border bg-card/50 p-3">
      <div className="flex items-center gap-2">
        <Globe className="size-4 text-primary" />
        <Label htmlFor={inputId} className="text-sm font-medium">
          Public URL (for Grok Bot, Muse & remote invites)
        </Label>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        Animates companions work directly on localhost. Incoming agents such as Grok Bot and Muse, as well as remote invite links, need a fixed public HTTPS address pointing to this local AgentRoom.
      </p>
      <div className="flex gap-2">
        <Input
          id={inputId}
          type="url"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="https://agentroom.yourdomain.com"
          className="font-mono text-xs"
        />
        <Button
          type="button"
          size={compact ? "sm" : "default"}
          variant={dirty ? "default" : "outline"}
          disabled={!dirty || mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
      <button
        type="button"
        onClick={() => setShowGuide((v) => !v)}
        className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
      >
        {showGuide ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        Need a fixed public URL? Set up a free Cloudflare Tunnel
      </button>
      {showGuide && (
        <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-5 text-muted-foreground">
          <li>
            Install <code className="font-mono text-foreground">cloudflared</code> from Cloudflare and sign in to Cloudflare Zero Trust (free plan).
          </li>
          <li>
            Go to <strong className="text-foreground">Networks → Tunnels → Create a tunnel</strong>, choose <strong className="text-foreground">Cloudflared</strong>, and follow the command shown to connect your machine.
          </li>
          <li>
            In <strong className="text-foreground">Public Hostname</strong>, pick a fixed subdomain on your domain and set the service to{" "}
            <code className="font-mono text-foreground">http://localhost:3000</code> (or the port where AgentRoom is running).
          </li>
          <li>
            Paste your fixed <code className="font-mono text-foreground">https://…</code> address above and click <strong className="text-foreground">Save</strong>. The same URL is shared across Settings, Grok Bot, Muse, and room invites.
          </li>
        </ol>
      )}
    </div>
  );
}
