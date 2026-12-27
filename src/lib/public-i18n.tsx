import { useEffect, useSyncExternalStore } from "react";

export type PublicLang = "en" | "ja";

export const PUBLIC_LANG_KEY = "agentroom-public-lang";

let current: PublicLang = "en";
let hydrated = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function readStored(): PublicLang | null {
  try {
    const stored = window.localStorage.getItem(PUBLIC_LANG_KEY);
    return stored === "ja" || stored === "en" ? stored : null;
  } catch {
    return null;
  }
}

function applyDocumentLang(lang: PublicLang) {
  if (typeof document === "undefined") return;
  document.documentElement.lang = lang === "ja" ? "ja" : "en";
}

/** Read the saved public language after mount. SSR and the first client render stay English. */
export function hydratePublicLang() {
  if (typeof window === "undefined" || hydrated) return;
  hydrated = true;
  const stored = readStored();
  if (stored && stored !== current) {
    current = stored;
    applyDocumentLang(current);
    emit();
  } else {
    applyDocumentLang(current);
  }
}

export function getPublicLang(): PublicLang {
  return current;
}

export function setPublicLang(lang: PublicLang) {
  current = lang === "ja" ? "ja" : "en";
  hydrated = true;
  try {
    window.localStorage.setItem(PUBLIC_LANG_KEY, current);
  } catch {
    // Private mode can block storage; the in-memory choice still applies for this visit.
  }
  applyDocumentLang(current);
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getServerLang(): PublicLang {
  return "en";
}

export function usePublicLang(): PublicLang {
  const lang = useSyncExternalStore(subscribe, getPublicLang, getServerLang);
  useEffect(() => {
    hydratePublicLang();
  }, []);
  return lang;
}

/** Test helper: restore the English default and forget hydration. */
export function resetPublicLangForTests() {
  current = "en";
  hydrated = false;
  applyDocumentLang("en");
  emit();
}

export function PublicLanguageToggle({ className = "" }: { className?: string }) {
  const lang = usePublicLang();
  const item = "rounded-full px-1.5 py-0.5 text-[11px] font-medium leading-none transition-colors sm:px-2 sm:text-xs";
  const active = "bg-primary text-primary-foreground";
  const idle = "text-muted-foreground hover:text-foreground";
  return (
    <div
      role="group"
      aria-label={lang === "ja" ? "言語" : "Language"}
      data-testid="public-language-toggle"
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-full border border-border/80 bg-background/50 p-0.5 backdrop-blur-sm ${className}`}
    >
      <button type="button" aria-pressed={lang === "en"} className={`${item} ${lang === "en" ? active : idle}`} onClick={() => setPublicLang("en")}>
        EN
      </button>
      <span aria-hidden="true" className="px-0.5 text-[11px] text-muted-foreground">
        |
      </span>
      <button type="button" aria-pressed={lang === "ja"} className={`${item} ${lang === "ja" ? active : idle}`} onClick={() => setPublicLang("ja")}>
        日本語
      </button>
    </div>
  );
}
