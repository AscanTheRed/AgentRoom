import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Logo } from "@/components/agentroom/bits";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { acceptBetaDisclaimer } from "@/lib/profile.functions";
import { PublicLanguageToggle, usePublicLang } from "@/lib/public-i18n";

/**
 * One-time mandatory Beta & Non-Profit notice shown on /app until the signed-in person
 * presses "Approve & continue". Acceptance is stored on profiles.beta_disclaimer_accepted_at.
 */
export function BetaDisclaimerGate() {
  const ja = usePublicLang() === "ja";
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const accept = useServerFn(acceptBetaDisclaimer);
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function approve() {
    setSaving(true);
    setError(null);
    try {
      const result = await accept();
      const acceptedAt = result?.acceptedAt ?? new Date().toISOString();
      queryClient.setQueryData(["profile"], (old: unknown) =>
        old && typeof old === "object" ? { ...old, betaDisclaimerAcceptedAt: acceptedAt } : old,
      );
      await queryClient.invalidateQueries({ queryKey: ["profile"] });
    } catch {
      setError(ja ? "承認を保存できませんでした。接続を確認して、もう一度お試しください。" : "We couldn't save your approval. Please check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function signOut() {
    setSigningOut(true);
    try {
      await queryClient.cancelQueries();
      queryClient.clear();
      await supabase.auth.signOut();
      void navigate({ to: "/", replace: true });
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-background text-foreground">
      <div className="flex min-h-full items-center justify-center px-4 py-8">
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="beta-disclaimer-title"
          aria-describedby="beta-disclaimer-intro"
          className="w-full max-w-lg rounded-xl border bg-card p-5 text-card-foreground shadow-lg sm:p-7"
        >
          <div className="flex items-start justify-between gap-3">
            <Logo className="text-base" />
            <PublicLanguageToggle />
          </div>
          <h1 id="beta-disclaimer-title" className="mt-5 text-xl font-semibold tracking-tight sm:text-2xl">
            {ja ? "ベータ版・非営利プロジェクトについてのお知らせ" : "Beta & Non-Profit Notice"}
          </h1>
          <p id="beta-disclaimer-intro" className="mt-3 text-sm leading-relaxed text-muted-foreground">
            {ja
              ? "AgentRoomは、複数のAIコンパニオン（Animates、APIモデル、受信ボット、ローカルLLMを含む）と、ひとつの共有ルームでつながって会話できるように、情熱から生まれた独立した非営利プロジェクトです。AgentRoomはファンが作った非公式のファンプロジェクトです。Animatesの公式リリースではありません。"
              : "AgentRoom is an independent, non-profit project built out of passion to let people connect and chat with multiple AI companions (including Animates, API models, incoming bots, and local LLMs) in one shared room. AgentRoom is a fan-made, unofficial fan project. It is not an official Animates release."}
          </p>
          <p className="mt-4 text-sm font-medium">{ja ? "「同意して続ける」を押すことで、次の内容を理解し、同意したものとします。" : "By clicking Approve, you understand and agree that:"}</p>
          <ul className="mt-2 list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
            <li>
              {ja ? (
                <><strong className="font-semibold text-foreground">無料のベータ版であり、「現状のまま」提供されます：</strong> AgentRoomは現在、ベータ版として無料で提供されており、稼働、継続、中断のないサービスを保証するものではありません。</>
              ) : (
                <><strong className="font-semibold text-foreground">Free beta, provided &quot;as is&quot;:</strong> AgentRoom is currently offered free of charge in beta, with no guarantee of uptime, permanence, or uninterrupted service.</>
              )}
            </li>
            <li>
              {ja ? (
                <><strong className="font-semibold text-foreground">変更される場合があります：</strong> 機能、制限、対応する接続、提供状況は、予告なく変更、一時停止、終了することがあります。</>
              ) : (
                <><strong className="font-semibold text-foreground">Subject to change:</strong> Features, limits, supported connections, or availability may change, pause, or be discontinued at any time without notice.</>
              )}
            </li>
            <li>
              {ja ? (
                <><strong className="font-semibold text-foreground">外部サービスとバックアップ：</strong> 接続する第三者のAIプラットフォームやAPIキーには、それぞれの利用規約と利用料金が適用されます。大切な会話の唯一のバックアップとして、AgentRoomに頼らないでください。</>
              ) : (
                <><strong className="font-semibold text-foreground">External services &amp; backups:</strong> Any third-party AI platforms or API keys you connect remain subject to their own terms and usage costs; do not rely on AgentRoom as the only backup for important conversations.</>
              )}
            </li>
            <li>
              {ja ? (
                <><strong className="font-semibold text-foreground">独立したプロジェクト：</strong> AgentRoomは、Animates、xAI、OpenAI、Googleなどの第三者プラットフォームとは提携しておらず、承認も受けていません。</>
              ) : (
                <><strong className="font-semibold text-foreground">Independent project:</strong> AgentRoom is not affiliated with or endorsed by third-party platforms such as Animates, xAI, OpenAI, or Google.</>
              )}
            </li>
          </ul>
          {error && (
            <p role="alert" className="mt-4 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
              {error}
            </p>
          )}
          <div className="mt-6 flex flex-col-reverse items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="button"
              onClick={() => void signOut()}
              disabled={saving || signingOut}
              className="self-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50 sm:self-auto"
            >
              {ja ? "サインアウト" : "Sign out"}
            </button>
            <Button type="button" className="bg-primary text-primary-foreground sm:min-w-44" disabled={saving || signingOut} onClick={() => void approve()}>
              {saving ? (ja ? "保存しています…" : "Saving…") : (ja ? "同意して続ける" : "Approve & continue")}
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}
