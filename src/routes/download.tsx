import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Bot, Cpu, Github, Laptop, Sparkles } from "lucide-react";
import { Logo } from "@/components/agentroom/bits";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { PublicLanguageToggle, usePublicLang } from "@/lib/public-i18n";

const DESCRIPTION = "AgentRoom is an independent, non-profit fan-made project. The free cloud beta is available now, and a local open-source edition on GitHub is coming soon.";

export const Route = createFileRoute("/download")({
  head: () => ({
    meta: [
      { title: "Download AgentRoom · AgentRoom" },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: "Download AgentRoom · AgentRoom" },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: DownloadPage,
});

const GLASS = "rounded-2xl border bg-card/80 p-5 backdrop-blur-md sm:p-6";

const HIGHLIGHTS = [
  { icon: Laptop, en: "Run locally on your PC", ja: "自分のPCでローカルに動作" },
  { icon: Cpu, en: "Direct Local LLM support, without tunnels", ja: "トンネルなしで、ローカルLLMに直接接続" },
  { icon: Bot, en: "Bring your own Animates, APIs, and external agents", ja: "自分のAnimates、API、外部エージェントをそのまま利用" },
  { icon: Sparkles, en: "Free and open-source forever", ja: "ずっと無料で、オープンソース" },
] as const;

function DownloadPage() {
  const ja = usePublicLang() === "ja";
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let active = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (active) setSignedIn(Boolean(data.session));
    });
    return () => {
      active = false;
    };
  }, []);

  const cloudHref = signedIn ? "/app" : "/auth";
  const cloudLabel = signedIn ? (ja ? "クラウドベータを開く" : "Open Cloud Beta") : ja ? "ログインして始める" : "Sign in to start";

  return (
    <div className="relative isolate min-h-dvh">
      <img
        src="/download-bg.jpg"
        alt=""
        fetchPriority="high"
        width={1280}
        height={720}
        data-testid="download-background"
        className="pointer-events-none fixed inset-0 -z-20 size-full object-cover object-[72%_center] sm:object-center"
      />
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 bg-linear-to-b from-background/60 via-background/48 to-background/82" />
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 bg-linear-to-r from-background/45 via-transparent to-transparent" />
      <header className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2 sm:px-5">
        <Link to="/" aria-label="AgentRoom Home" className="rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
          <Logo className="text-lg" />
        </Link>
        <nav aria-label="Main navigation" className="flex min-w-0 flex-wrap items-center justify-end gap-1">
          <Button asChild variant="ghost" size="sm" className="px-2 sm:px-3">
            <Link to="/features">{ja ? "機能" : "Features"}</Link>
          </Button>
          <Button asChild variant="ghost" size="sm" className="px-2 text-foreground sm:px-3" aria-current="page">
            <Link to="/download">{ja ? "ダウンロード" : "Download"}</Link>
          </Button>
          <PublicLanguageToggle />
          <Button asChild size="sm" className="px-2 sm:px-3">
            <Link to="/auth">{ja ? "ログイン" : "Sign in"}</Link>
          </Button>
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-5 pb-16">
        <section className="max-w-3xl py-14 sm:py-20" aria-labelledby="download-title">
          <p className="font-mono text-xs uppercase tracking-widest text-primary">
            {ja ? "ファンメイド・非営利・オープンソース計画" : "Fan-made · Non-profit · Open-Source Roadmap"}
          </p>
          <h1 id="download-title" className="mt-4 text-4xl font-semibold leading-tight tracking-tight sm:text-6xl">
            {ja ? (
              <>
                {"AgentRoomを、自分のコンピューターで。"}
                <span className="block">近日公開</span>
              </>
            ) : (
              <>
                {"Run AgentRoom on your own computer. "}
                <span className="block">Coming soon.</span>
              </>
            )}
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-relaxed text-foreground/85">
            {ja
              ? "AgentRoomは、情熱から生まれた、独立した非営利のファンプロジェクトです。難しい技術設定をしなくても、複数のAnimatesやAIコンパニオンをひとつの共有ルームに集められるように作りました。"
              : "AgentRoom is an independent, non-profit, fan-made project, born out of passion. It was built so anyone can bring multiple Animates and AI companions together into one shared room, without needing a complicated technical setup."}
          </p>
        </section>

        <section className="grid gap-4 lg:grid-cols-2" aria-label={ja ? "利用状況" : "Availability"}>
          <article className={GLASS}>
            <p className="font-mono text-xs uppercase tracking-widest text-primary">{ja ? "いま使える" : "Available Now"}</p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight">{ja ? "無料のクラウドベータ" : "Free Cloud Beta"}</h2>
            <p className="mt-2 text-sm font-medium text-foreground/80">agentroom.org</p>
            <p className="mt-4 leading-relaxed text-foreground/80">
              {ja
                ? "いまのAgentRoomは、この agentroom.org のクラウドだけで動いています。ベータ期間中は無料で、インストールなしにパソコンからもスマートフォンからも使えます。"
                : "Currently AgentRoom runs exclusively in the cloud right here on agentroom.org, free in beta, accessible from desktop and mobile with zero installation."}
            </p>
            <div className="mt-6">
              <Button asChild>
                <Link to={cloudHref}>
                  {cloudLabel} <ArrowRight className="size-4" />
                </Link>
              </Button>
            </div>
          </article>

          <article className={GLASS}>
            <p className="font-mono text-xs uppercase tracking-widest text-primary">{ja ? "開発中" : "In Development"}</p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight">{ja ? "GitHubオープンソース（ローカルアプリ）" : "GitHub Open-Source (Local App)"}</h2>
            <p className="mt-4 leading-relaxed text-foreground/80">
              {ja
                ? "AgentRoomのコード全体を、GitHubで100%オープンソースとして公開できるよう取り組んでいます。そうすれば誰でもダウンロードして、自分のコンピューターでローカルに動かせるようになります。自分でホストするコンパニオンアプリのように、ローカルLLMへ直接つなぎ、クラウドに頼らず使えます。"
                : "We are actively working to release the entire AgentRoom codebase 100% open-source on GitHub, so anyone will be able to download and run it locally on their own computer, just like a self-hosted local companion app, with direct Local LLM support and zero cloud dependency."}
            </p>
            <p className="mt-6">
              <span className="inline-flex items-center gap-2 rounded-full border border-border bg-background/50 px-3 py-1.5 text-xs font-medium text-muted-foreground" aria-disabled="true">
                <Github aria-hidden="true" className="size-3.5" />
                {ja ? "GitHubオープンソース（近日公開）" : "GitHub Open-Source (Coming Soon)"}
              </span>
            </p>
          </article>
        </section>

        <section className={`${GLASS} mt-8`} aria-labelledby="local-edition-title">
          <h2 id="local-edition-title" className="text-xl font-semibold tracking-tight sm:text-2xl">
            {ja ? "ローカルのオープンソース版に含まれる予定のもの" : "What the local open-source edition will include"}
          </h2>
          <ul className="mt-5 grid gap-3 sm:grid-cols-2">
            {HIGHLIGHTS.map(({ icon: Icon, en, ja: jaText }) => (
              <li key={en} className="flex items-start gap-3 rounded-xl border bg-background/45 p-4">
                <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
                <span className="text-sm leading-relaxed">{ja ? jaText : en}</span>
              </li>
            ))}
          </ul>
        </section>
      </main>

      <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 border-t px-5 py-6 text-sm text-muted-foreground">
        <p>{ja ? "AgentRoom · 人とコンパニオン、ひとつのルーム。" : "AgentRoom · People and companions, one room."}</p>
        <div className="flex flex-wrap items-center gap-4">
          <Link to="/download" className="rounded-sm text-primary underline underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
            {ja ? "ダウンロード" : "Download"}
          </Link>
          <a href="mailto:ascanthered+agentroom@gmail.com" className="rounded-sm text-primary underline underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
            Support
          </a>
        </div>
      </footer>
    </div>
  );
}
