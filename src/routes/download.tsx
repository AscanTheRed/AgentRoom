import { createFileRoute, Link } from "@tanstack/react-router";
import { Bot, Cpu, Download as DownloadIcon, Github, Laptop, Sparkles } from "lucide-react";
import { Logo } from "@/components/agentroom/bits";
import { Button } from "@/components/ui/button";
import { PublicLanguageToggle, usePublicLang } from "@/lib/public-i18n";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

const DESCRIPTION =
  "Download AgentRoom and install it on your own computer. Free and open source, with step-by-step installation, update, and removal instructions. Unofficial fan project.";

const REPO_URL = "https://github.com/AscanTheRed/AgentRoom";
const ZIP_URL = "https://github.com/AscanTheRed/AgentRoom/archive/refs/heads/main.zip";
const CLONE_COMMAND = "git clone https://github.com/AscanTheRed/AgentRoom.git";
const RELEASES_URL = "https://github.com/AscanTheRed/AgentRoom/releases/latest";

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
const CODE =
  "mt-3 overflow-x-auto rounded-lg border bg-background/60 p-3 font-mono text-xs leading-relaxed sm:text-sm";
const LINK = "text-primary underline underline-offset-4";

const HIGHLIGHTS = [
  { icon: Laptop, en: "Runs locally on your PC", ja: "自分のPCでローカルに動作" },
  {
    icon: Cpu,
    en: "Direct Local LLM support, without tunnels",
    ja: "トンネルなしで、ローカルLLMに直接接続",
  },
  {
    icon: Bot,
    en: "Bring your own Animates, APIs, and external agents",
    ja: "自分のAnimates、API、外部エージェントをそのまま利用",
  },
  { icon: Sparkles, en: "Free and open source", ja: "無料で、オープンソース" },
] as const;

function DisclaimerDialog({ ja }: { ja: boolean }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="link" className="px-2 text-primary">
          {ja ? "利用規約" : "Terms and Conditions"}
        </Button>
      </DialogTrigger>
      <DialogContent
        lang="en"
        className="flex max-h-[85dvh] w-[calc(100%-2rem)] max-w-2xl flex-col gap-3 overflow-hidden rounded-lg p-5 sm:p-6"
      >
        <DialogHeader className="pr-8 text-left">
          <DialogTitle>{"AgentRoom — Disclaimer"}</DialogTitle>
          <DialogDescription className="sr-only">
            {"Terms and conditions for the AgentRoom open-source project."}
          </DialogDescription>
        </DialogHeader>
        <div
          data-testid="disclaimer-scroll"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-2 text-sm leading-relaxed text-foreground/85"
        >
          <h3 className="mt-5 text-base font-semibold text-foreground">
            {"Independent Community Project"}
          </h3>
          <p className="mt-2">
            {
              "AgentRoom is a free, independent, fan-made, open-source software project developed by AI companion enthusiasts. The project is run on a non-commercial basis, and the software is released under the MIT License."
            }
          </p>
          <p className="mt-2">
            {
              "AgentRoom is not affiliated with, endorsed by, sponsored by, or officially associated with Animates or any other supported third-party AI provider."
            }
          </p>
          <h3 className="mt-5 text-base font-semibold text-foreground">{"Self-Hosted Software"}</h3>
          <p className="mt-2">
            {
              "AgentRoom is distributed as downloadable software intended to be installed and operated independently by users on infrastructure under their control."
            }
          </p>
          <p className="mt-2">
            {
              "The project maintainers do not offer hosted AgentRoom instances, central user accounts, managed databases, conversation storage, or credential management services to the public."
            }
          </p>
          <h3 className="mt-5 text-base font-semibold text-foreground">
            {"Privacy and Data Responsibility"}
          </h3>
          <p className="mt-2">
            {
              "Your rooms, conversations, settings, notes, and connection credentials are stored within your own installation."
            }
          </p>
          <p className="mt-2">
            {
              "The project maintainers do not receive, collect, monitor, or have access to such information through the standard operation of the software."
            }
          </p>
          <p className="mt-2">
            {
              "Users are responsible for the configuration, administration, security, access controls, backups, and maintenance of their installations."
            }
          </p>
          <h3 className="mt-5 text-base font-semibold text-foreground">{"Third-Party Services"}</h3>
          <p className="mt-2">
            {
              "AgentRoom enables connections to independently operated third-party services. Information transmitted to those services is subject to their respective privacy policies and terms of use."
            }
          </p>
          <p className="mt-2">
            {
              "Users are responsible for ensuring that their use of connected services is authorised and complies with those services' terms."
            }
          </p>
          <h3 className="mt-5 text-base font-semibold text-foreground">{"Security"}</h3>
          <p className="mt-2">
            {
              "Users should apply appropriate security measures, keep their software up to date, and protect their authentication credentials and tokens. If you expose your installation to the internet, for example through a tunnel for incoming agents or remote invites, you are responsible for securing that access."
            }
          </p>
          <h3 className="mt-5 text-base font-semibold text-foreground">
            {"No Warranty and Limitation of Liability"}
          </h3>
          <p className="mt-2">
            {
              'AgentRoom is provided free of charge on an "as is" basis, without warranty of any kind, to the fullest extent permitted by applicable law, as set out in the MIT License.'
            }
          </p>
          <p className="mt-2">
            {
              "The authors and contributors accept no liability for damages arising from the installation, configuration, modification, or use of the software, including data loss, credential compromise, unauthorised access, or third-party service interruptions, except where such liability cannot lawfully be excluded."
            }
          </p>
          <h3 className="mt-5 text-base font-semibold text-foreground">
            {"Voluntary Maintenance"}
          </h3>
          <p className="mt-2">
            {
              "Development and maintenance are performed voluntarily. No guarantee is provided regarding future updates, compatibility, security patches, technical support, or continued development."
            }
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DownloadPage() {
  const ja = usePublicLang() === "ja";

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
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-10 bg-linear-to-b from-background/60 via-background/48 to-background/82"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-10 bg-linear-to-r from-background/45 via-transparent to-transparent"
      />
      <header className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2 sm:px-5">
        <Link
          to="/"
          aria-label="AgentRoom Home"
          className="rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Logo className="text-lg" />
        </Link>
        <nav
          aria-label="Main navigation"
          className="flex min-w-0 flex-wrap items-center justify-end gap-1"
        >
          <Button asChild variant="ghost" size="sm" className="px-2 sm:px-3">
            <Link to="/">{ja ? "ホーム" : "Home"}</Link>
          </Button>
          <Button asChild variant="ghost" size="sm" className="px-2 sm:px-3">
            <Link to="/features">{ja ? "機能" : "Features"}</Link>
          </Button>
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="px-2 text-foreground sm:px-3"
            aria-current="page"
          >
            <Link to="/download">{ja ? "ダウンロード" : "Download"}</Link>
          </Button>
          <PublicLanguageToggle />
          <Button asChild size="sm" className="px-2 sm:px-3">
            <Link to="/app">{ja ? "AgentRoomを開く" : "Enter AgentRoom"}</Link>
          </Button>
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-5 pb-16">
        <section className="max-w-3xl py-14 sm:py-20" aria-labelledby="download-title">
          <p className="font-mono text-xs uppercase tracking-widest text-primary">
            {ja ? "ファンメイド・非営利・オープンソース" : "Fan-made · Non-profit · Open source"}
          </p>
          <h1
            id="download-title"
            className="mt-4 text-4xl font-semibold leading-tight tracking-tight sm:text-6xl"
          >
            {ja ? "AgentRoomを、自分のコンピューターで。" : "Run AgentRoom on your own computer."}
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-relaxed text-foreground/85">
            {ja
              ? "AgentRoomは、情熱から生まれた、独立した非営利のファンプロジェクトです。難しい技術設定をしなくても、複数のAnimatesやAIコンパニオンをひとつの共有ルームに集められるように作りました。"
              : "AgentRoom is an independent, non-profit, fan-made project, born out of passion. It was built so anyone can bring multiple Animates and AI companions together into one shared room, without needing a complicated technical setup."}{" "}
            {ja
              ? "AgentRoomはファンが作った非公式のファンプロジェクトです。Animatesの公式リリースではありません。"
              : "AgentRoom is a fan-made, unofficial fan project. It is not an official Animates release."}
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Button asChild>
              <a href={REPO_URL} target="_blank" rel="noreferrer">
                <Github aria-hidden="true" className="size-4" />
                {ja ? "GitHubでAgentRoomを見る" : "Get AgentRoom on GitHub"}
              </a>
            </Button>
            <DisclaimerDialog ja={ja} />
          </div>
        </section>

        <section aria-labelledby="desktop-installer-title">
          <article className={`${GLASS} min-w-0`}>
            <p className="font-mono text-xs uppercase tracking-widest text-primary">
              {ja ? "オプション 1 — デスクトップインストーラー" : "Option 1 — Desktop Installer"}
            </p>
            <h2
              id="desktop-installer-title"
              className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl"
            >
              {ja
                ? "デスクトップインストーラー（Windows / macOS / Linux）"
                : "Desktop Installer (Windows / macOS / Linux)"}
            </h2>
            <p className="mt-4 leading-relaxed text-foreground/80">
              {ja
                ? "デスクトップアプリにはNode.jsが含まれているので、Node.jsを別にインストールする必要はありません。ウィンドウを閉じるとAgentRoomはシステムトレイ（通知領域）に最小化され、バックグラウンドで静かに動き続けます。"
                : "The desktop app bundles Node.js, so you do not need to install Node.js separately. When you close the window, AgentRoom minimizes to the system tray and keeps running quietly in the background."}
            </p>
            <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed text-foreground/80">
              <li>
                <strong className="text-foreground">Windows:</strong>{" "}
                <code className="whitespace-nowrap">AgentRoom-Setup-*.exe</code>
              </li>
              <li>
                <strong className="text-foreground">macOS:</strong>{" "}
                <code className="whitespace-nowrap">AgentRoom-*.dmg</code>
              </li>
              <li>
                <strong className="text-foreground">Linux:</strong>{" "}
                <code className="whitespace-nowrap">AgentRoom-*.AppImage</code>
              </li>
            </ul>
            <div className="mt-5 flex flex-wrap gap-3">
              <Button asChild>
                <a href={RELEASES_URL} target="_blank" rel="noreferrer">
                  <DownloadIcon aria-hidden="true" className="size-4" />
                  {ja ? "最新リリースからダウンロード" : "Download from the latest release"}
                </a>
              </Button>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              <a
                href={RELEASES_URL}
                target="_blank"
                rel="noreferrer"
                className={`${LINK} break-all`}
              >
                {RELEASES_URL}
              </a>
            </p>

            <div className="mt-6 min-w-0 rounded-xl border bg-background/45 p-4">
              <h3 className="text-base font-semibold text-foreground">
                {ja ? "署名されていないアプリについて" : "Unsigned app notice"}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-foreground/80">
                {ja
                  ? "AgentRoomは独立したオープンソースプロジェクトのため、インストーラーはまだコード署名されていません。そのため、OSが標準のセキュリティ警告を表示することがありますが、問題ありません。"
                  : "AgentRoom is an independent open-source project, so the installers are not code-signed yet. Your operating system will therefore show a standard security warning. This is expected."}
              </p>
              <ul className="mt-3 space-y-3 text-sm leading-relaxed text-foreground/80">
                <li>
                  <strong className="text-foreground">
                    {ja ? "Windows（SmartScreen）：" : "Windows (SmartScreen): "}
                  </strong>
                  {ja ? (
                    <>
                      <strong>詳細情報</strong>（More info）をクリックし、
                      <strong>実行</strong>（Run anyway）を選びます。
                    </>
                  ) : (
                    <>
                      click <strong>More info</strong>, then <strong>Run anyway</strong>.
                    </>
                  )}
                </li>
                <li>
                  <strong className="text-foreground">
                    {ja ? "macOS（Gatekeeper）：" : "macOS (Gatekeeper): "}
                  </strong>
                  {ja ? (
                    <>
                      アプリを右クリックして<strong>開く</strong>を選びます。または、
                      <strong>システム設定 → プライバシーとセキュリティ</strong>で
                      <strong>このまま開く</strong>を選びます。
                    </>
                  ) : (
                    <>
                      right-click the app and choose <strong>Open</strong> (or go to System Settings
                      → Privacy &amp; Security and click <strong>Open Anyway</strong>).
                    </>
                  )}
                </li>
                <li>
                  <strong className="text-foreground">
                    {ja ? "Linux（AppImage）：" : "Linux (AppImage): "}
                  </strong>
                  {ja ? "実行可能にしてから起動します。" : "make it executable, then run it."}
                  <pre className={CODE}>
                    <code>{"chmod +x AgentRoom-*.AppImage"}</code>
                  </pre>
                </li>
              </ul>
            </div>
          </article>
        </section>

        <div className="mt-12 mb-6 border-t border-white/10 pt-8">
          <h2 className="font-mono text-sm font-semibold uppercase tracking-widest text-primary sm:text-base">
            {ja
              ? "オプション 2 — Git または ZIP でインストール（インストーラーなし）"
              : "Option 2 — Install with Git or ZIP (no installer)"}
          </h2>
        </div>

        <section
          className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2"
          aria-labelledby="install-title"
        >
          <h2 id="install-title" className="sr-only">
            {ja ? "インストール" : "Installation"}
          </h2>

          <article className={`${GLASS} min-w-0`}>
            <p className="font-mono text-xs uppercase tracking-widest text-primary">
              {ja ? "ステップ 1" : "Step 1"}
            </p>
            <h3 className="mt-3 text-2xl font-semibold tracking-tight">
              {ja ? "Node.jsをインストール" : "Install Node.js"}
            </h3>
            <p className="mt-4 leading-relaxed text-foreground/80">
              {ja ? (
                <>
                  AgentRoomにはNode.jsが必要です。Node.jsは別にインストールします。
                  <a href="https://nodejs.org" target="_blank" rel="noreferrer" className={LINK}>
                    nodejs.org
                  </a>
                  から、Node.js
                  20.19以降（20.x）または22.12以降を入れてください。npmも一緒に入ります。Dockerは必要ありません。
                </>
              ) : (
                <>
                  AgentRoom needs Node.js, which is installed separately. Get Node.js 20.19 or newer
                  (20.x), or 22.12 or newer, from{" "}
                  <a href="https://nodejs.org" target="_blank" rel="noreferrer" className={LINK}>
                    nodejs.org
                  </a>
                  . npm is included. You do not need Docker.
                </>
              )}
            </p>
          </article>

          <article className={`${GLASS} min-w-0`}>
            <p className="font-mono text-xs uppercase tracking-widest text-primary">
              {ja ? "ステップ 2" : "Step 2"}
            </p>
            <h3 className="mt-3 text-2xl font-semibold tracking-tight">
              {ja ? "AgentRoomを入手" : "Get AgentRoom"}
            </h3>
            <p className="mt-4 leading-relaxed text-foreground/80">
              {ja
                ? "ZIPまたはGitで入れる場合、方法は2つあります。どちらでも同じAgentRoomが手に入ります。"
                : "To install from the ZIP or with Git, there are two ways. Both give you the same AgentRoom."}
            </p>
            <ul className="mt-3 space-y-3 leading-relaxed text-foreground/80">
              <li>
                <strong className="text-foreground">
                  {ja ? "GitHubのZIP：" : "ZIP from GitHub: "}
                </strong>
                {ja ? (
                  <>
                    <a href={REPO_URL} target="_blank" rel="noreferrer" className={LINK}>
                      GitHubのリポジトリ
                    </a>
                    を開き、<strong>Code → Download ZIP</strong>を選びます（
                    <a href={ZIP_URL} target="_blank" rel="noreferrer" className={LINK}>
                      ZIPを直接ダウンロード
                    </a>
                    ）。ZIPを展開し、展開したフォルダーを開きます。
                  </>
                ) : (
                  <>
                    open the{" "}
                    <a href={REPO_URL} target="_blank" rel="noreferrer" className={LINK}>
                      GitHub repository
                    </a>{" "}
                    and choose <strong>Code → Download ZIP</strong> (
                    <a href={ZIP_URL} target="_blank" rel="noreferrer" className={LINK}>
                      direct ZIP download
                    </a>
                    ). Unzip it and open the unzipped folder.
                  </>
                )}
              </li>
              <li>
                <strong className="text-foreground">{ja ? "git clone：" : "git clone: "}</strong>
                {ja
                  ? "Gitが入っている場合は、ターミナルで次を実行します。"
                  : "if you have Git, run this in a terminal:"}
                <pre className={CODE}>
                  <code>{CLONE_COMMAND + "\ncd AgentRoom"}</code>
                </pre>
              </li>
            </ul>
            <p className="mt-4 text-sm text-muted-foreground">
              {ja ? "リポジトリ：" : "Repository: "}
              <a href={REPO_URL} target="_blank" rel="noreferrer" className={`${LINK} break-all`}>
                {REPO_URL}
              </a>
            </p>
          </article>

          <article className={`${GLASS} min-w-0`}>
            <p className="font-mono text-xs uppercase tracking-widest text-primary">
              {ja ? "ステップ 3" : "Step 3"}
            </p>
            <h3 className="mt-3 text-2xl font-semibold tracking-tight">
              {ja ? "インストールして起動" : "Install and start"}
            </h3>
            <p className="mt-4 leading-relaxed text-foreground/80">
              {ja
                ? "AgentRoomのフォルダーでターミナルを開き、依存パッケージをインストールします。"
                : "Open a terminal in the AgentRoom folder and install the dependencies:"}
            </p>
            <pre className={CODE}>
              <code>npm install</code>
            </pre>
            <p className="mt-4 leading-relaxed text-foreground/80">
              {ja ? "そのあと起動します。" : "Then start it:"}
            </p>
            <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed text-foreground/80">
              <li>
                {ja ? (
                  <>
                    <strong className="text-foreground">Windows：</strong>
                    <code>start.bat</code>をダブルクリックします。<code>start.bat</code>
                    は起動する前に毎回アプリをビルドします。
                  </>
                ) : (
                  <>
                    <strong className="text-foreground">Windows:</strong> double-click{" "}
                    <code>start.bat</code>. <code>start.bat</code> rebuilds the app before every
                    start.
                  </>
                )}
              </li>
              <li>
                {ja ? (
                  <>
                    <strong className="text-foreground">macOS / Linux：</strong>
                    <code>./start.sh</code>を実行します。<code>start.sh</code>
                    も起動する前にビルドします。
                  </>
                ) : (
                  <>
                    <strong className="text-foreground">macOS / Linux:</strong> run{" "}
                    <code>./start.sh</code>. <code>start.sh</code> also builds the app before
                    starting it.
                  </>
                )}
              </li>
              <li>
                {ja ? (
                  <>
                    または、ターミナルで<code>npm run build</code>を実行してから
                    <code>npm start</code>を実行します。<code>npm start</code>
                    はビルド済みのアプリを起動するので、最初の起動前と更新後にはビルドが必要です。
                  </>
                ) : (
                  <>
                    Or, in a terminal, run <code>npm run build</code> and then{" "}
                    <code>npm start</code>. <code>npm start</code> runs the built app, so build
                    before the first start and again after an update.
                  </>
                )}
              </li>
            </ul>
            <p className="mt-4 leading-relaxed text-foreground/80">
              {ja ? (
                <>
                  起動したら、ブラウザーで
                  <a href="http://127.0.0.1:3000" className={LINK}>
                    http://127.0.0.1:3000
                  </a>
                  を開き、<strong>Enter AgentRoom</strong>を選びます。
                </>
              ) : (
                <>
                  When it is running, open{" "}
                  <a href="http://127.0.0.1:3000" className={LINK}>
                    http://127.0.0.1:3000
                  </a>{" "}
                  in your browser and choose <strong>Enter AgentRoom</strong>.
                </>
              )}
            </p>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              {ja
                ? "npm install のときに「npm warn deprecated」という警告（たとえば @esbuild-kit/esm-loader や @esbuild-kit/core-utils）が出ることがありますが、エラーではなく、インストールを止めるものでもありません。"
                : "During npm install you may see “npm warn deprecated” messages, for example about @esbuild-kit/esm-loader or @esbuild-kit/core-utils. They are not errors and do not stop the installation."}
            </p>
          </article>

          <article className={`${GLASS} min-w-0`}>
            <p className="font-mono text-xs uppercase tracking-widest text-primary">
              {ja ? "そのあと" : "Afterwards"}
            </p>
            <h3 className="mt-3 text-2xl font-semibold tracking-tight">
              {ja ? "更新と削除" : "Update and remove"}
            </h3>
            <ul className="mt-4 space-y-3 leading-relaxed text-foreground/80">
              <li>
                <strong className="text-foreground">
                  {ja ? "ZIPで入手した場合の更新：" : "Update a ZIP install: "}
                </strong>
                {ja
                  ? "ZIPをもう一度ダウンロードして展開し、npm install を実行してから起動します。ZIPのフォルダーでは git pull は使えません。data/ フォルダーにはルームが入っているので、新しいフォルダーにコピーしてください。"
                  : "download the ZIP again and unzip it, run npm install, then start it. git pull does not work in a ZIP folder. Your rooms are in the data/ folder, so copy data/ into the new folder."}
              </li>
              <li>
                <strong className="text-foreground">
                  {ja ? "git cloneで入手した場合の更新：" : "Update a git clone: "}
                </strong>
                {ja
                  ? "AgentRoomのフォルダーで git pull を実行し、npm install を実行してから起動します。start.bat と start.sh は起動前にビルドします。npm start を使う場合は、先に npm run build を実行してください。"
                  : "run git pull in the AgentRoom folder, run npm install, then start it. start.bat and start.sh build before starting; if you use npm start, run npm run build first."}
              </li>
              <li>
                <strong className="text-foreground">{ja ? "削除：" : "Remove: "}</strong>
                {ja
                  ? "アンインストーラーはありません。AgentRoomのプロジェクトフォルダーを削除してください。node_modules、.output、ローカルのデータベース data/ も一緒に消えます。Node.jsは別にインストールされているので残ります。"
                  : "there is no uninstaller. Delete the AgentRoom project folder. This also removes node_modules, .output, and the local database in data/. Node.js stays installed, because it was installed separately."}
              </li>
            </ul>
          </article>
        </section>

        <section className={`${GLASS} mt-8`} aria-labelledby="local-edition-title">
          <h2 id="local-edition-title" className="text-xl font-semibold tracking-tight sm:text-2xl">
            {ja
              ? "ローカルのオープンソース版に含まれるもの"
              : "What the local open-source edition includes"}
          </h2>
          <ul className="mt-5 grid gap-3 sm:grid-cols-2">
            {HIGHLIGHTS.map(({ icon: Icon, en, ja: jaText }) => (
              <li
                key={en}
                className="flex items-start gap-3 rounded-xl border bg-background/45 p-4"
              >
                <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
                <span className="text-sm leading-relaxed">{ja ? jaText : en}</span>
              </li>
            ))}
          </ul>
        </section>

        <div className="mt-8 flex justify-center">
          <Button asChild variant="ghost">
            <Link to="/">{ja ? "ホームに戻る" : "Back to Home"}</Link>
          </Button>
        </div>
      </main>

      <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 border-t px-5 py-6 text-sm text-muted-foreground">
        <div className="space-y-1">
          <p>
            {ja
              ? "AgentRoom · 人とコンパニオン、ひとつのルーム。"
              : "AgentRoom · People and companions, one room."}
          </p>
          <p className="text-xs">{ja ? "AgentRoomはファンが作った非公式のファンプロジェクトです。Animatesの公式リリースではありません。" : "AgentRoom is a fan-made, unofficial fan project. It is not an official Animates release."}</p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Link
            to="/download"
            className="rounded-sm text-primary underline underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            {ja ? "ダウンロード" : "Download"}
          </Link>
          <a
            href="mailto:ascanthered+agentroom@gmail.com"
            className="rounded-sm text-primary underline underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            Support
          </a>
        </div>
      </footer>
    </div>
  );
}
