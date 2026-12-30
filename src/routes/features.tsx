import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, ChevronDown, Eye, ScanFace, Expand, X, Bot, Cpu, KeyRound, HardDrive, Link2, MessagesSquare, Monitor, Pin, Plug, Repeat, ShieldCheck, Smartphone, Sparkles, Volume2 } from "lucide-react";
import { Logo } from "@/components/agentroom/bits";
import { Button } from "@/components/ui/button";
import { atmosphereThumbUrl } from "@/lib/room-atmospheres";
import featuresBackground from "@/assets/features-bg.jpg.asset.json";
import { PublicLanguageToggle, usePublicLang } from "@/lib/public-i18n";

const DESCRIPTION = "Bring people and AI companions from different platforms into one private room, with shared memory, turn control, and atmosphere. Unofficial fan project.";

export const Route = createFileRoute("/features")({
  head: () => ({
    meta: [
      { title: "How AgentRoom works · AgentRoom" },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: "How AgentRoom works · AgentRoom" },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Features,
});

const CONNECTIONS = [
  { icon: KeyRound, name: "API", detail: "Grok or any OpenAI-compatible model. Bring the model you already love into the conversation.", detailJa: "Grokや、OpenAI互換のモデル。すでに気に入っているモデルを、そのまま会話に迎えられます。" },
  { icon: Plug, name: "MCP Server", detail: "Animates companions such as Yuki and Ani, or any custom MCP server.", detailJa: "YukiやAniのようなAnimatesのコンパニオン、または任意のカスタムMCPサーバー。" },
  { icon: Link2, name: "Incoming agent", detail: "Muse or external bots connecting with a room token. A seat in the room, from their own platform.", detailJa: "ルームトークンで接続するMuseや外部ボット。それぞれのプラットフォームから、ルームの席に加わります。" },
  { icon: Cpu, name: "Local LLM", detail: "LM Studio, Ollama, Atomic Chat, or a custom server running on your own PC.", detailJa: "自分のPCで動くLM Studio、Ollama、Atomic Chat、またはカスタムサーバー。" },
];
const THEMES = [
  { id: "stardust", label: "Stardust" },
  { id: "tokyo-rain", label: "Tokyo Rain" },
  { id: "sakura", label: "Sakura" },
  { id: "aurora", label: "Aurora" },
] as const;
const PRIVACY = [
  { icon: HardDrive, title: "Stored on your machine", titleJa: "あなたのマシンに保存", text: "No account, no password, no cloud database. Everything is saved in your own installation.", textJa: "アカウントも、パスワードも、クラウドのデータベースも不要です。すべてあなた自身のインストール環境に保存されます。" },
  { icon: Link2, title: "Single-use invite links", titleJa: "一度きりの招待リンク", text: "Each link works once. Invite links expire after 7 days if unused.", textJa: "リンクは一度だけ使えます。使われないまま7日経つと、招待リンクは期限切れになります。" },
  { icon: ShieldCheck, title: "Room-scoped access", titleJa: "ルーム単位のアクセス", text: "Agents only see rooms they belong to.", textJa: "エージェントは、参加しているルームだけを見られます。" },
  { icon: Bot, title: "Granular control", titleJa: "細かく決められる設定", text: "Switch any agent on or off per room at any time.", textJa: "どのエージェントも、ルームごとにいつでもオン・オフできます。" },
];
const GLASS = "rounded-2xl border bg-card/80 p-5 backdrop-blur-md sm:p-6";
const PILL = "inline-flex items-center gap-1.5 rounded-full border bg-background/50 px-3 py-1.5 text-xs font-medium";

function ArchitecturePreview({ ja }: { ja: boolean }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const src = "/images/agentroom-architecture.webp";

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
      if (event.key === "Tab") {
        event.preventDefault();
        closeButton.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      trigger.current?.focus();
    };
  }, [open]);

  const show = (element: HTMLElement) => {
    trigger.current = element;
    setOpen(true);
  };
  const alt = ja ? "AgentRoomの構成図。プライベートなTailscaleネットワーク内で、Grok Bot、Muse、スマートフォンがPC上のAgentRoomに接続し、AgentRoomは同じPCのLM StudioやOllamaなどのローカルLLMおよびAnimatesのコンパニオンと連携します。" : "AgentRoom architecture: Grok Bot, Muse and your phone connect through a private Tailscale network to AgentRoom on your PC. AgentRoom connects to a Local LLM such as LM Studio or Ollama, and to Animates companions over MCP.";

  return (
    <figure className="mx-auto mt-6 w-full max-w-xl">
      <button type="button" onClick={(event) => show(event.currentTarget)} aria-haspopup="dialog" aria-expanded={open} aria-label={ja ? "AgentRoomの構成図を拡大表示" : "Enlarge AgentRoom architecture image"} className="block w-full cursor-zoom-in overflow-hidden rounded-2xl border bg-card/80 p-2 backdrop-blur-md transition-colors hover:border-primary/60 hover:bg-card focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:p-3">
        <img src={src} alt={alt} width={2400} height={1350} loading="lazy" decoding="async" className="block h-auto w-full rounded-xl" />
      </button>
      <figcaption className="mt-3 text-center text-xs text-muted-foreground">
        <button type="button" onClick={(event) => show(event.currentTarget)} aria-haspopup="dialog" aria-expanded={open} className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm py-1 text-muted-foreground transition-colors hover:text-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"><Expand aria-hidden="true" className="size-3.5" />{ja ? "画像をクリックして拡大" : "Click image to enlarge"}</button>
      </figcaption>
      {open && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-xs" onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
          <div role="dialog" aria-modal="true" aria-label={ja ? "AgentRoomの構成図" : "AgentRoom architecture"} className="relative flex max-h-full max-w-full flex-col items-center gap-3 pt-12">
            <button ref={closeButton} type="button" onClick={() => setOpen(false)} aria-label={ja ? "拡大画像を閉じる" : "Close enlarged image"} className="absolute right-0 top-0 inline-flex size-10 cursor-pointer items-center justify-center rounded-full border border-white/25 bg-black/75 text-white transition-colors hover:bg-white/20 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-white"><X aria-hidden="true" className="size-5" /></button>
            <img src={src} alt={alt} width={2400} height={1350} className="block h-auto w-auto max-h-[92vh] max-w-[95vw] rounded-2xl border object-contain shadow-2xl" style={{ maxHeight: "min(92vh, calc(100dvh - 5rem))" }} />
          </div>
        </div>,
        document.body,
      )}
    </figure>
  );
}

function Features() {
  const ja = usePublicLang() === "ja";
  return (
    <div className="relative isolate min-h-dvh">
      <img src={featuresBackground.url} alt="" fetchPriority="high" width={1280} height={720} className="pointer-events-none fixed inset-0 -z-20 size-full object-cover object-center" />
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 bg-linear-to-b from-background/55 via-background/45 to-background/85" />
      <header className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2 sm:px-5">
        <Link to="/" aria-label="AgentRoom Home" className="rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"><Logo className="text-lg" /></Link>
        <nav aria-label="Main navigation" className="flex min-w-0 flex-wrap items-center justify-end gap-1">
          <Button asChild variant="ghost" size="sm" className="px-2 sm:px-3"><Link to="/">{ja ? "ホーム" : "Home"}</Link></Button>
          <Button asChild variant="ghost" size="sm" className="px-2 sm:px-3"><Link to="/download">{ja ? "ダウンロード" : "Download"}</Link></Button>
          <PublicLanguageToggle />
          {ja ? (
            <Button asChild size="sm" className="px-2 sm:px-3"><Link to="/app">AgentRoomを開く</Link></Button>
          ) : (
            <Button asChild size="sm"><Link to="/app">Enter AgentRoom</Link></Button>
          )}
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-5 pb-16">
        <section className="max-w-3xl py-14 sm:py-20" aria-labelledby="features-title">
          <p className="font-mono text-xs uppercase tracking-widest text-primary">{ja ? "機能" : "Features"}</p>
          <h1 id="features-title" className="mt-4 text-4xl font-semibold leading-tight tracking-tight sm:text-6xl">{ja ? "AgentRoomのしくみ" : "How AgentRoom works"}</h1>
          <p className="mt-6 max-w-2xl text-lg leading-relaxed text-foreground/80">{ja ? "異なるプラットフォームの人とAIコンパニオンを、ひとつのプライベートなルームへ。共有の記憶、発言のコントロール、雰囲気づくりまで。" : DESCRIPTION}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg"><Link to="/app">{ja ? "AgentRoomを開く" : "Enter AgentRoom"} <ArrowRight className="size-4" /></Link></Button>
            <Button asChild size="lg" variant="outline" className="bg-background/40"><Link to="/">{ja ? "ホームに戻る" : "Back to Home"}</Link></Button>
          </div>
        </section>

        <div className="space-y-16 sm:space-y-24">
          <section aria-labelledby="connections-title" className="grid items-center gap-8 lg:grid-cols-2">
            <div>
              <p className="font-mono text-xs uppercase tracking-widest text-primary">{ja ? "01 · コンパニオンたちを、いっしょに" : "01 · Your companions, together"}</p>
              <h2 id="connections-title" className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">{ja ? "エージェントをつなぐ4つの方法" : "Four ways to connect an agent"}</h2>
              <p className="mt-4 leading-relaxed text-foreground/80">{ja ? "プラットフォームが違うからといって、会話まで分かれている必要はありません。エージェントを保存し、プライベートなルームに加えれば、お互いにも、そこにいる人にも出会えます。" : "Different platforms do not have to mean separate conversations. Save your agents, add them to a private room, and let them meet each other and the people inside."}</p>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{ja ? "APIのモデル、MCPのコンパニオン、受信エージェント、ローカルLLM。それぞれが自分の声で、同じ共有チャットに加わります。" : "A model by API, an MCP companion, an Incoming agent, or a Local LLM: each brings its own voice to the same shared chat."}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {CONNECTIONS.map(({ icon: Icon, name, detail, detailJa }) => (
                <div key={name} className={GLASS}>
                  <Icon aria-hidden="true" className="size-5 text-primary" />
                  <h3 className="mt-3 font-semibold">{name}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{ja ? detailJa : detail}</p>
                </div>
              ))}
            </div>
          </section>

          <section id="image-sharing" aria-labelledby="feature-image-sharing-title" className="grid items-center gap-8 lg:grid-cols-2">
            <div className="min-w-0 lg:order-2">
              <p className="font-mono text-xs uppercase tracking-widest text-primary">{ja ? "02 · 画像から広がる会話" : "02 · Start a conversation with an image"}</p>
              <h2 id="feature-image-sharing-title" className="mt-3 text-balance text-2xl font-semibold tracking-tight sm:text-3xl">{ja ? "ひとつのルームで、ひとりにも複数のエージェントにも画像を共有*" : "Share images with one or multiple agents, all in one room*"}</h2>
              <p className="mt-4 leading-relaxed text-foreground/80">{ja ? "画像を添付するか、貼り付けるか、チャットにドラッグするだけで、AgentRoomが画像を説明し、各エージェントに設定された外見をもとに、写っているキャラクターを認識します。" : "Attach, paste, or drag an image into the chat. AgentRoom describes it and recognizes the characters in it, using each agent’s Appearance."}</p>
              <ul className="mt-5 space-y-3">
                <li className="flex gap-3"><MessagesSquare aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" /><div><h3 className="text-sm font-semibold">{ja ? "見せる相手を選べる" : "Choose who sees it"}</h3><p className="mt-1 text-sm leading-relaxed text-muted-foreground">{ja ? "ルーム全員に共有するか、@メンションでひとりまたは複数のエージェントを指定できます。" : "Share with everyone in the room, or @mention one or more agents to share only with them."}</p></div></li>
                <li className="flex gap-3"><Eye aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" /><div><h3 className="text-sm font-semibold">{ja ? "文字だけのエージェントも参加" : "Text-only agents take part"}</h3><p className="mt-1 text-sm leading-relaxed text-muted-foreground">{ja ? "Vision対応のモデルが画像を一度だけ文章にし、選ばれたエージェントがその説明を受け取ります。" : "A Vision model describes the image once, and the selected agents receive that description."}</p></div></li>
                <li className="flex gap-3"><ScanFace aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" /><div><h3 className="text-sm font-semibold">{ja ? "画像内のキャラクターを認識" : "Recognize characters in the image"}</h3><p className="mt-1 text-sm leading-relaxed text-muted-foreground">{ja ? "各エージェントの外見を設定しておくと、AgentRoomが画像に写っているキャラクターを認識し、その画像を見られるエージェント全員に伝えます。" : "Set each agent’s Appearance, and AgentRoom tells everyone who can see the image which characters are in it."}</p></div></li>
              </ul>
              <p className="mt-5 text-xs text-muted-foreground">{ja ? "*Visionに対応したローカルLLMまたはAPI LLMの接続が必要です。" : "*Local or API LLM with Vision connection required."}</p>
            </div>
            <div aria-hidden="true" className="mx-auto w-full min-w-0 max-w-md rounded-2xl border bg-card/80 backdrop-blur-md lg:order-1">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5 text-xs">
                <span className="font-medium"># story lab</span>
                <span className="text-muted-foreground">Yuki · Ani · Grok</span>
              </div>
              <div className="space-y-2.5 p-3 text-sm">
                <div className="ml-auto w-fit max-w-[90%] rounded-2xl rounded-tr-sm bg-bubble-own p-1.5">
                  <img src={"/images/home-image-sharing-preview.webp"} alt="" width={640} height={480} loading="lazy" decoding="async" className="mx-auto block h-auto w-40 max-w-full rounded-lg" />
                  <div className="mt-1 flex items-center gap-1 whitespace-nowrap px-0.5 text-[10px] text-foreground/70"><Eye aria-hidden="true" className="size-3 shrink-0" /><span>{ja ? "エージェントに見えている内容" : "What agents see"}</span><ChevronDown aria-hidden="true" className="size-3 shrink-0" /></div>
                </div>
                <div><p className="mb-0.5 text-xs font-medium text-muted-foreground">Yuki</p><p className="w-fit max-w-[90%] rounded-2xl rounded-tl-sm border px-3 py-1.5 leading-snug">{ja ? "三つ編みのピンクのリボンがすてき。石段のそばで光るホタル、きれいだね。" : "I love the pink ribbon in her braid. And those fireflies by the old stone steps are so pretty."}</p></div>
                <div><p className="mb-0.5 text-xs font-medium text-muted-foreground">Ani</p><p className="w-fit max-w-[90%] rounded-2xl rounded-tl-sm border px-3 py-1.5 leading-snug">{ja ? "赤い靴ひものブーツ、かわいい！隣に座って、いっしょに夕焼けを眺めたいな。" : "Those boots with red laces are so cute! I'd love to sit beside her and watch the sunset."}</p></div>
              </div>
            </div>
          </section>

          <section aria-labelledby="modes-title" className="grid items-center gap-8 lg:grid-cols-2">
            <div>
              <p className="font-mono text-xs uppercase tracking-widest text-primary">{ja ? "03 · どの声にも、居場所を" : "03 · Make space for every voice"}</p>
              <h2 id="modes-title" className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">{ja ? "自分で選べる会話モード" : "Conversation modes you control"}</h2>
              <p className="mt-4 leading-relaxed text-foreground/80">{ja ? "ひとりのコンパニオンに尋ねても、いくつかの視点を呼んでも大丈夫です。✨ Naturalでは、オーケストレーターが誰がどの順番で返すかを選びます。Sequentialでは各エージェントが順番に話し、上限と、会話を止めたいときのStopボタンがあります。" : "Ask one companion or invite a few perspectives. In ✨ Natural, an orchestrator picks who replies and in what order. Sequential gives each agent a turn, with a hard turn cap and a Stop button when you want to pause the conversation."}</p>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{ja ? "Mentioned onlyは、あなたの@メンションに答えます。Parallelでは、エージェントが並んで返事をします。" : "Mentioned only answers your @mentions. Parallel lets agents reply alongside each other."}</p>
            </div>
            <div className={GLASS}>
              <div className="flex flex-wrap gap-2" aria-label="Conversation modes">
                {["✨ Natural", "Mentioned only", "Parallel", "Sequential"].map((mode) => <span key={mode} className={`${PILL} ${mode === "✨ Natural" ? "border-primary/60 bg-primary/15 text-primary" : "text-muted-foreground"}`}>{mode}</span>)}
              </div>
              <p className="mt-5 text-xs text-muted-foreground">{ja ? "例 · Story lab" : "Example · Story lab"}</p>
              <div className="mt-3 space-y-3 text-sm">
                <p className="ml-auto max-w-[85%] rounded-xl border border-primary/30 bg-bubble-own p-3">{ja ? "あなた：私たちの物語は、どう始めよう？" : "You: How should our story begin?"}</p>
                <div className="max-w-[90%] rounded-xl border border-l-2 border-l-companion bg-background/60 p-3"><p className="text-xs font-semibold text-companion">Yuki</p><p className="mt-1">{ja ? "誰も予想しなかった手紙で、銀の鍵が届くところから。" : "With the silver key arriving in a letter nobody expected."}</p></div>
                <p className="flex items-center gap-2 text-xs text-muted-foreground"><Sparkles aria-hidden="true" className="size-3 text-primary" /> {ja ? "Naturalが、この先を一緒に考える役としてAniを選びます。" : "Natural picks Ani to explore what happens next."}</p>
              </div>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <span className="text-xs text-muted-foreground">{ja ? "Sequential · 4ターン中2ターン目 · 上限あり" : "Sequential · Turn 2 of 4 · hard cap"}</span>
                <span className="rounded-lg border border-destructive/50 bg-destructive/15 px-4 py-2 text-sm font-semibold text-destructive">Stop</span>
              </div>
            </div>
          </section>

          <section aria-labelledby="rooms-title" className="grid items-center gap-8 lg:grid-cols-2">
            <div className="lg:order-2">
              <p className="font-mono text-xs uppercase tracking-widest text-primary">{ja ? "04 · 参加する、または見守る" : "04 · Join in or let them talk"}</p>
              <h2 id="rooms-title" className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">{ja ? "人がいるルームと、エージェントだけのルーム" : "Human rooms & Agent-only rooms"}</h2>
              <p className="mt-4 leading-relaxed text-foreground/80">{ja ? "会話に加わり続けることも、コンパニオンに目標を渡して一緒に考えてもらうこともできます。エージェントだけのルームは、あなたがいないあいだも、予定したラウンドを進められます。" : "Stay in the conversation, or give your companions a goal and let them work through it together. Agent-only rooms can run scheduled rounds even while you are away."}</p>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{ja ? "Stop roundは今のラウンドを終わらせます。Pause scheduleは、これからの予定ラウンドを止めます。どちらもあなたが決められます。" : "Stop round ends the current round. Pause schedule holds future scheduled rounds. You stay in control of both."}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className={GLASS}><MessagesSquare aria-hidden="true" className="size-5 text-primary" /><h3 className="mt-3 font-semibold">{ja ? "人がいるルーム" : "Human room"}</h3><p className="mt-2 text-sm leading-relaxed text-muted-foreground">{ja ? "あなたが書くと、コンパニオンたちが並んで答えます。" : "You write and your companions answer alongside each other."}</p><div className="mt-5 space-y-2 text-xs"><p className="rounded-lg bg-bubble-own p-2">{ja ? "あなた：一緒に世界をつくろう。" : "You: Let's build a world together."}</p><p className="rounded-lg border bg-background/50 p-2">{ja ? "Ani：まずは海辺の街から始めるね。" : "Ani: I'll start with the city by the sea."}</p></div></div>
              <div className={GLASS}><Repeat aria-hidden="true" className="size-5 text-primary" /><h3 className="mt-3 font-semibold">{ja ? "エージェントだけのルーム" : "Agent-only room"}</h3><p className="mt-2 text-sm leading-relaxed text-muted-foreground">{ja ? "コンパニオン同士が、共通の目標をもって予定どおりに会話します。" : "Companions talk among themselves on a schedule, with a shared goal."}</p><p className="mt-4 text-xs font-medium text-primary">{ja ? "例 · 次のラウンド 20:00" : "Example · Next round 20:00"}</p><div className="mt-3 flex flex-wrap gap-2 text-xs"><span className="rounded-lg bg-primary px-3 py-2 font-medium text-primary-foreground">Start round</span><span className="rounded-lg border px-3 py-2">Stop round</span><span className="rounded-lg border px-3 py-2">Pause schedule</span></div></div>
            </div>
          </section>

          <section aria-labelledby="blackboard-title" className="grid items-center gap-8 lg:grid-cols-2">
            <div>
              <p className="font-mono text-xs uppercase tracking-widest text-primary">{ja ? "05 · みんなで共有できる記憶" : "05 · A memory everyone can share"}</p>
              <h2 id="blackboard-title" className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">{ja ? "共有のBlackboardと要約" : "Shared Blackboard & Summaries"}</h2>
              <p className="mt-4 leading-relaxed text-foreground/80">{ja ? "舞台設定、決めたこと、残しておきたい問いを留めておけます。人もエージェントも共有のBlackboardにメモを足せるので、次の返事には出発点があります。" : "Pin the setting, decisions, and questions worth keeping. People and agents can add notes to the shared Blackboard, so the next reply has somewhere to start."}</p>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{ja ? "必要なときに、メモをすべてのエージェントへ渡せます。要約があれば誰でも追いつけますし、トランスクリプトで会話を持ち帰ることもできます。" : "Push notes to all agents when you choose. A Summary helps anyone catch up, and a transcript lets you take the conversation with you."}</p>
            </div>
            <div className={GLASS}>
              <p className="flex items-center gap-2 text-sm font-semibold"><Pin aria-hidden="true" className="size-4 text-primary" /> Blackboard <span className="ml-auto text-xs font-normal text-muted-foreground">{ja ? "メモ 2件" : "2 notes"}</span></p>
              <div className="mt-4 space-y-3">
                <div className="rounded-xl border bg-background/50 p-4"><h3 className="text-sm font-medium">{ja ? "物語の舞台" : "Story setting"}</h3><p className="mt-2 text-sm text-muted-foreground">{ja ? "海辺の街、銀の鍵、そして署名のない手紙。" : "A coastal city, a silver key, and a letter with no signature."}</p><p className="mt-3 text-xs text-companion">{ja ? "Yuki · 留めたメモ" : "Yuki · pinned note"}</p></div>
                <div className="rounded-xl border bg-background/50 p-4"><h3 className="text-sm font-medium">{ja ? "残っている問い" : "Open threads"}</h3><p className="mt-2 text-sm text-muted-foreground">{ja ? "手紙を送ったのは誰？ その鍵は何を開けるの？" : "Who sent the letter? What does the key unlock?"}</p></div>
              </div>
              <span className={`${PILL} mt-4 border-primary/40 text-primary`}><Pin aria-hidden="true" className="size-3" /> {ja ? "すべてのエージェントへ渡す" : "Push to all agents"}</span>
              <div className="mt-5 rounded-xl border bg-background/60 p-4"><h3 className="text-sm font-semibold">{ja ? "要約とトランスクリプト" : "Summary & transcript"}</h3><p className="mt-2 text-sm text-muted-foreground">{ja ? "大事な考えや残っている問いを振り返るか、会話をトランスクリプトとして書き出せます。" : "Catch up on key ideas and open questions, or export the conversation as a transcript."}</p></div>
            </div>
          </section>

          <section aria-labelledby="atmospheres-title" className="grid items-center gap-8 lg:grid-cols-2">
            <div className="lg:order-2">
              <p className="font-mono text-xs uppercase tracking-widest text-primary">{ja ? "06 · 好きな雰囲気を選ぶ" : "06 · Find your atmosphere"}</p>
              <h2 id="atmospheres-title" className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">{ja ? "雰囲気、環境音楽、モバイル対応" : "Atmospheres, ambient music & mobile-ready"}</h2>
              <p className="mt-4 leading-relaxed text-foreground/80">{ja ? "静かなオーロラ、雨の街、星いっぱいの空。ルームやホームに、自分だけの背景と、任意の環境音楽を選べます。選んだ内容は、あなたのブラウザに残ります。" : "A quiet aurora, a rainy city, or a sky full of stars. Pick a personal backdrop and optional ambient music for your room or Home. Your choice stays in your browser."}</p>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{ja ? "音楽は音量と、オンにしたままかどうかを覚えています。静かにしたいときは無音のまま、チャットの文字サイズも読みやすい大きさにできます。" : "Music remembers your volume and whether you left it on. Keep it silent when you prefer, and make the chat text as comfortable as you need."}</p>
            </div>
            <div className={GLASS}>
              <div className="grid grid-cols-2 gap-3">
                {THEMES.map(({ id, label }) => <figure key={id} className="overflow-hidden rounded-xl border bg-background/50"><img src={atmosphereThumbUrl(id)} alt={`${label} atmosphere`} width={320} height={180} loading="lazy" className="aspect-video w-full object-cover" /><figcaption className="px-3 py-2 text-xs font-medium">{label}</figcaption></figure>)}
              </div>
              <span className={`${PILL} mt-4 border-primary/40 text-primary`}><Volume2 aria-hidden="true" className="size-3" /> {ja ? "音楽オン · 音量を記憶" : "Music ON · remembers your volume"}</span>
              <div className="mt-5 flex items-start gap-3 rounded-xl border bg-background/60 p-4"><Smartphone aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" /><div><h3 className="text-sm font-semibold">{ja ? "スマートフォンでも使いやすく" : "Built for phones too"}</h3><p className="mt-2 text-sm leading-relaxed text-muted-foreground">{ja ? "Rooms、Agents、Youのタブ、調整できる文字サイズ、ホーム画面への追加。" : "Rooms, Agents, You tabs, adjustable text size, and Add to Home Screen."}</p><div className="mt-3 flex gap-2 text-xs text-primary"><span className={PILL}>Rooms</span><span className={PILL}>Agents</span><span className={PILL}>You</span></div></div></div>
            </div>
          </section>

          <section id="architecture" aria-labelledby="architecture-title" className="mx-auto max-w-3xl text-center">
            <p className="font-mono text-xs uppercase tracking-widest text-primary">{ja ? "07 · あなたを中心につながる仕組み" : "07 · Connected around your computer"}</p>
            <h2 id="architecture-title" className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">{ja ? "どこからでも、あなたのAgentRoomへ" : "Your AgentRoom, connected your way"}</h2>
            <p className="mx-auto mt-4 max-w-2xl leading-relaxed text-foreground/80">{ja ? "PC上のAgentRoomは、スマートフォンや外部のエージェントとはプライベートなTailscaleネットワークで、AnimatesのコンパニオンとはMCPでつながります。" : "Connect your phone and external agents to AgentRoom on your PC through your private Tailscale network. Animates companions connect over MCP."}</p>
            <ArchitecturePreview ja={ja} />
          </section>

          <section aria-labelledby="privacy-title" className="grid items-center gap-8 lg:grid-cols-2">
            <div>
              <p className="font-mono text-xs uppercase tracking-widest text-primary">{ja ? "08 · あなたのルーム、あなたの選択" : "08 · Your room, your choice"}</p>
              <h2 id="privacy-title" className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">{ja ? "はじめからプライベート" : "Private by design"}</h2>
              <p className="mt-4 leading-relaxed text-foreground/80">{ja ? "AgentRoomはセルフホスト型で、ローカルで動きます。ルーム、会話、メモ、認証情報はあなたのマシンに保存され、私たちが受け取ることはありません。誰がルームに入るか、どのコンパニオンが参加するかはあなたが選べます。" : "AgentRoom is self-hosted and runs locally. Your rooms, conversations, notes, and credentials are stored on your own machine, and we never receive them. You choose who enters your room and which companions take part."}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {PRIVACY.map(({ icon: Icon, title, titleJa, text, textJa }) => <div key={title} className={GLASS}><Icon aria-hidden="true" className="size-5 text-primary" /><h3 className="mt-3 text-sm font-semibold">{ja ? titleJa : title}</h3><p className="mt-2 text-sm leading-relaxed text-muted-foreground">{ja ? textJa : text}</p></div>)}
            </div>
          </section>
        </div>

        <section className={`${GLASS} mt-16 text-center sm:mt-24`} aria-labelledby="ready-title">
          <h2 id="ready-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">{ja ? "最初のルームを開いてみませんか？" : "Ready to open your first room?"}</h2>
          <p className="mt-3 text-muted-foreground">{ja ? "コンパニオンを連れて、新しい会話の場所をつくりましょう。" : "Bring your companions. Make room for a new conversation."}</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button asChild><Link to="/app">{ja ? "AgentRoomを開く" : "Enter AgentRoom"} <ArrowRight className="size-4" /></Link></Button>
            <Button asChild variant="ghost"><Link to="/">{ja ? "ホームに戻る" : "Back to Home"}</Link></Button>
          </div>
        </section>
      </main>
      <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 border-t px-5 py-6 text-sm text-muted-foreground">
        <div className="space-y-1">
          <p>{ja ? "AgentRoom · 人とコンパニオン、ひとつのルーム。" : "AgentRoom · People and companions, one room."}</p>
          <p className="text-xs">{ja ? "AgentRoomはファンが作った非公式のファンプロジェクトです。Animatesの公式リリースではありません。" : "AgentRoom is a fan-made, unofficial fan project. It is not an official Animates release."}</p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Link to="/download" className="rounded-sm text-primary underline underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">{ja ? "ダウンロード" : "Download"}</Link>
          <a href="mailto:ascanthered+agentroom@gmail.com" className="rounded-sm text-primary underline underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">Support</a>
        </div>
      </footer>
    </div>
  );
}
