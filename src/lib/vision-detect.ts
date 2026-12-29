// Vision capability auto-detection for LM Studio (/api/v1/models and /api/v0/models) and Ollama (/api/show).
// Usable from both the browser (for Direct local_browser agents) and the server (for tunnel/API agents).

import { assertPublicHttpsUrl } from "./url-safety";

type BaseUrlRule = (raw: string, label?: string) => URL;

function normalizeModelName(raw: string): string {
  return raw.trim().toLowerCase();
}

function modelMatches(candidate: unknown, target: string): boolean {
  if (typeof candidate !== "string" || !candidate.trim()) return false;
  const a = normalizeModelName(candidate);
  const b = normalizeModelName(target);
  if (a === b) return true;
  // Also match when one side has an org/publisher prefix (e.g. "pub/darkidol-aria-12b" vs "darkidol-aria-12b").
  const aBase = a.includes("/") ? a.slice(a.lastIndexOf("/") + 1) : a;
  const bBase = b.includes("/") ? b.slice(b.lastIndexOf("/") + 1) : b;
  return aBase === bBase && aBase.length > 0;
}

function entryMatchesModel(entry: Record<string, unknown>, model: string): boolean {
  return (
    modelMatches(entry["id"], model) ||
    modelMatches(entry["key"], model) ||
    modelMatches(entry["model_key"], model) ||
    modelMatches(entry["name"], model) ||
    modelMatches(entry["display_name"], model)
  );
}

/** Identifiers an LM Studio v1 model can be addressed by, including custom loaded instance names. */
function lmStudioIds(rec: Record<string, unknown>): string[] {
  const ids: unknown[] = [rec["key"], rec["id"]];
  const loaded = rec["loaded_instances"];
  if (Array.isArray(loaded)) {
    for (const instance of loaded) {
      if (instance && typeof instance === "object") ids.push((instance as Record<string, unknown>)["id"]);
    }
  }
  if (Array.isArray(rec["variants"])) ids.push(...rec["variants"]);
  return ids.filter((id): id is string => typeof id === "string" && Boolean(id.trim()));
}

/** Parses LM Studio GET /api/v1/models response for capabilities.vision (or type "vlm"). */
export function detectLmStudioVisionFromV1(payload: unknown, model: string): boolean | null {
  const list = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object"
      ? Array.isArray((payload as Record<string, unknown>)["models"])
        ? ((payload as Record<string, unknown>)["models"] as unknown[])
        : Array.isArray((payload as Record<string, unknown>)["data"])
          ? ((payload as Record<string, unknown>)["data"] as unknown[])
          : null
      : null;
  if (!list) return null;
  const target = normalizeModelName(model);
  const exact = list.filter(
    (item) =>
      item !== null &&
      typeof item === "object" &&
      lmStudioIds(item as Record<string, unknown>).some((id) => normalizeModelName(id) === target),
  );
  for (const item of exact.length > 0 ? exact : list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (exact.length === 0 && !entryMatchesModel(rec, model) && !lmStudioIds(rec).some((id) => modelMatches(id, model))) continue;
    const caps = rec["capabilities"];
    if (caps && typeof caps === "object" && !Array.isArray(caps)) {
      const vision = (caps as Record<string, unknown>)["vision"];
      if (typeof vision === "boolean") return vision;
    }
    if (Array.isArray(caps)) {
      if (caps.some((c) => typeof c === "string" && c.toLowerCase() === "vision")) return true;
      return false;
    }
    if (typeof rec["vision"] === "boolean") return rec["vision"];
    if (typeof rec["type"] === "string") {
      if (rec["type"].toLowerCase() === "vlm") return true;
      if (rec["type"].toLowerCase() === "llm") return false;
    }
  }
  return null;
}

/** Parses LM Studio GET /api/v0/models response for type === "vlm" (or capabilities.vision). */
export function detectLmStudioVisionFromV0(payload: unknown, model: string): boolean | null {
  const list = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object" && Array.isArray((payload as Record<string, unknown>)["data"])
      ? ((payload as Record<string, unknown>)["data"] as unknown[])
      : null;
  if (!list) return null;
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (!entryMatchesModel(rec, model)) continue;
    const caps = rec["capabilities"];
    if (caps && typeof caps === "object" && !Array.isArray(caps)) {
      const vision = (caps as Record<string, unknown>)["vision"];
      if (typeof vision === "boolean") return vision;
    }
    if (typeof rec["type"] === "string") {
      const t = rec["type"].toLowerCase();
      if (t === "vlm") return true;
      if (t === "llm") return false;
    }
  }
  return null;
}

/** Parses Ollama POST /api/show response for capabilities including "vision" (or projector_info). */
export function detectOllamaVisionFromShow(payload: unknown): boolean | null {
  if (!payload || typeof payload !== "object") return null;
  const rec = payload as Record<string, unknown>;
  if (Array.isArray(rec["capabilities"])) {
    return rec["capabilities"].some((c) => typeof c === "string" && c.toLowerCase() === "vision");
  }
  if (rec["projector_info"] && typeof rec["projector_info"] === "object") return true;
  return null;
}

/** Strips trailing /v1 (and any subpath under it) to obtain the runner's native API origin. */
export function runnerApiRoot(baseUrl: string, urlRule: BaseUrlRule = assertPublicHttpsUrl): string | null {
  try {
    const parsed = urlRule(baseUrl, "Base URL");
    const cleanPath = parsed.pathname.replace(/\/+$/, "").replace(/\/v1$/i, "");
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

async function fetchJsonQuiet(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<unknown | null> {
  try {
    const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch {
    return null;
  }
}

/**
 * Probes LM Studio (/api/v1/models, /api/v0/models) or Ollama (/api/show) for vision support.
 * Returns true if confirmed vision-capable, false if confirmed non-vision, or null if unknown/unreachable.
 */
export async function detectRunnerVision(input: {
  baseUrl: string;
  model: string;
  runner?: string | null | undefined;
  apiKey?: string | null | undefined;
  fetchImpl?: typeof fetch | undefined;
  urlRule?: BaseUrlRule | undefined;
  timeoutMs?: number | undefined;
}): Promise<boolean | null> {
  const model = input.model.trim();
  if (!model || !input.baseUrl.trim()) return null;
  const root = runnerApiRoot(input.baseUrl, input.urlRule);
  if (!root) return null;
  const fetchImpl = input.fetchImpl ?? fetch;
  const timeoutMs = input.timeoutMs ?? 5_000;
  const headers: Record<string, string> = { Accept: "application/json" };
  const key = (input.apiKey ?? "").trim();
  if (key) headers["Authorization"] = `Bearer ${key}`;

  const runner = (input.runner ?? "").toLowerCase();
  const tryLmStudio = runner === "lmstudio" || runner === "custom" || runner === "";
  const tryOllama = runner === "ollama" || runner === "custom" || runner === "";

  if (tryLmStudio) {
    const v1 = await fetchJsonQuiet(`${root}/api/v1/models`, { method: "GET", headers }, fetchImpl, timeoutMs);
    const r1 = detectLmStudioVisionFromV1(v1, model);
    if (r1 !== null) return r1;

    const v0 = await fetchJsonQuiet(`${root}/api/v0/models`, { method: "GET", headers }, fetchImpl, timeoutMs);
    const r0 = detectLmStudioVisionFromV0(v0, model);
    if (r0 !== null) return r0;
  }

  if (tryOllama) {
    const show = await fetchJsonQuiet(
      `${root}/api/show`,
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ name: model, model }),
      },
      fetchImpl,
      timeoutMs,
    );
    const rOllama = detectOllamaVisionFromShow(show);
    if (rOllama !== null) return rOllama;
  }

  return null;
}
