// Character recognition for shared images: candidate list for the vision prompt, and parsing of its answer.

export interface RecognitionCandidate {
  memberId: string;
  name: string;
  appearance: string;
}

export const RECOGNIZED_MARKER = "RECOGNIZED:";

/** Extra output budget so the final RECOGNIZED line is not cut off. */
export function visionMaxTokens(candidates: readonly RecognitionCandidate[]): number {
  return candidates.length > 0 ? 600 : 450;
}

function cleanName(name: string): string {
  return name.replace(/\s+/g, " ").trim();
}

/** Adds the candidate list and recognition rules. With no candidates the messages stay unchanged. */
export function withRecognitionPrompt<T extends { role: string; content: unknown }>(
  messages: T[],
  candidates: readonly RecognitionCandidate[],
): T[] {
  if (candidates.length === 0) return messages;
  const list = candidates
    .map((c) => "- " + cleanName(c.name) + ": " + c.appearance.replace(/\s+/g, " ").trim())
    .join("\n");
  const rules = [
    "Some characters may appear in the image. Known characters in this room:",
    list,
    "If any subject in the image (a person, animal, robot, or other creature) clearly matches one of these by visible stable traits, use that character's name in the description.",
    "Only name a character on a clear match. If unsure, describe the subject without naming it. Never force a match.",
    'Traits introduced with "often" or "usually" (such as "Often wears a gothic dress." or "Usually wears headphones.") are optional hints. Their absence does not rule a character out, and clothing alone is not enough to recognize a character.',
    "Do not copy traits from this list that are not visible in the image.",
    "Do not decide who is shown from the accompanying message or from @mentions in it.",
    "More than one known character may appear in the same image.",
    'After the description, write one final line exactly like "' +
      RECOGNIZED_MARKER +
      ' name, name" listing only the known characters clearly visible, or "' +
      RECOGNIZED_MARKER +
      ' none".',
  ].join("\n");
  const names = [...new Set(candidates.map((c) => cleanName(c.name)))].join(", ");
  const reminder =
    "Known characters that may or may not be in this image: " +
    names +
    ". Use a name only for a clear visual match. End your answer with a final line " +
    RECOGNIZED_MARKER +
    " followed by the names of the known characters clearly visible, or " +
    RECOGNIZED_MARKER +
    " none.";

  let reminded = false;
  return messages.map((m) => {
    if (m.role === "system" && typeof m.content === "string")
      return { ...m, content: m.content + "\n" + rules };
    if (m.role === "user" && !reminded) {
      if (typeof m.content === "string") {
        reminded = true;
        return { ...m, content: m.content + "\n\n" + reminder };
      }
      if (Array.isArray(m.content)) {
        const at = m.content.findIndex(
          (part: unknown) =>
            typeof part === "object" &&
            part !== null &&
            (part as { type?: unknown }).type === "text" &&
            typeof (part as { text?: unknown }).text === "string",
        );
        if (at >= 0) {
          reminded = true;
          const content = [...m.content];
          const part = content[at] as { type: "text"; text: string };
          content[at] = { ...part, text: part.text + "\n\n" + reminder };
          return { ...m, content };
        }
      }
    }
    return m;
  });
}

function escapeRegExp(text: string): string {
  const special = ".*+?^" + String.fromCharCode(36) + "{}()|[]" + String.fromCharCode(92);
  return Array.from(text, (ch) => (special.includes(ch) ? String.fromCharCode(92) + ch : ch)).join(
    "",
  );
}

function trimDecor(value: string): string {
  return value
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .replace(/[^\p{L}\p{N}]+$/u, "")
    .trim();
}

const NONE =
  /^(?:none|nobody|no one|nothing|n\/a|nil|null|empty|no (?:known )?(?:characters?|matches|match|agents?)(?: (?:were|was|are|is))?(?: (?:recogni[sz]ed|visible|found))?)$/i;

const HEDGE =
  /(?:^|[^\p{L}\p{N}])(?:not|no|never|neither|nor|without|unlike|resembles?|resembling|similar(?:ly)? to|looks? (?:a bit |somewhat |much )?like|looking like|appears? (?:to be|like)|seems? (?:to be|like)|reminds? (?:me|one|us)? ?of|maybe|perhaps|possibly|probably|might|may|could|uncertain|unsure|instead of|rather than|different from|except|whether|if)(?=$|[^\p{L}\p{N}])|(?:n['’]t)(?=$|[^\p{L}\p{N}])/iu;

/**
 * Splits the model answer into the description and the recognized candidate member ids.
 * Accepts the requested marker line (including markdown and British spelling), JSON, or,
 * when no marker is present, whole-word case-sensitive candidate names in the description.
 * Only candidate names count. With no candidates the raw text is returned unchanged.
 */
export function parseRecognition(
  raw: string,
  candidates: readonly RecognitionCandidate[],
  options: { fallback?: boolean } = {},
): { text: string; recognizedMemberIds: string[] } {
  if (candidates.length === 0) return { text: raw ?? "", recognizedMemberIds: [] };

  const ids = new Set<string>();
  const byName = new Map<string, string[]>();
  for (const c of candidates) {
    const key = cleanName(c.name).toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), c.memberId]);
  }

  const lookup = (part: string): string[] => {
    const direct = cleanName(part).toLowerCase();
    if (byName.has(direct)) return byName.get(direct)!;
    const decorated = cleanName(trimDecor(part)).toLowerCase();
    if (byName.has(decorated)) return byName.get(decorated)!;
    const value = part.replace(/\([^()]*\)|\[[^[\]]*\]/g, " ");
    const key = cleanName(trimDecor(value)).toLowerCase();
    if (byName.has(key)) return byName.get(key)!;
    const withoutPosition = key
      .replace(
        /\s*(?::|-|–|—)\s*(?:on |at |in )?(?:the )?(?:far )?(?:left|right|center|centre|middle|foreground|background|front|back)\b.*$/i,
        "",
      )
      .replace(
        /\s+(?:on|at|in|to) (?:the )?(?:far )?(?:left|right|center|centre|middle|foreground|background|front|back)\b.*$/i,
        "",
      )
      .trim();
    return byName.get(cleanName(trimDecor(withoutPosition))) ?? [];
  };

  const splitList = (value: string): string[] => {
    if (byName.has(cleanName(trimDecor(value)).toLowerCase())) return [value];
    const safe = value.replace(/\([^()]*\)|\[[^[\]]*\]/g, (m) => m.replace(/[,;&]/g, " "));
    return safe
      .split(/[,;|&+/\n]|\band\b/i)
      .map((p) => p.trim())
      .filter(Boolean);
  };

  const isNone = (value: string): boolean =>
    NONE.test(
      value
        .replace(/[*"_\x60()[\]]/g, "")
        .replace(/^[\s.!:-]+|[\s.!]+$/g, "")
        .trim(),
    );

  const accept = (value: string) => {
    if (isNone(value)) return;
    for (const part of splitList(value)) for (const id of lookup(part)) ids.add(id);
  };

  const unbullet = (line: string) => line.replace(/^\s*(?:[-*•+]|\d+[.)])\s+/, "");
  const looksLikeNames = (value: string): boolean => {
    const plain = unbullet(value).trim();
    if (isNone(plain)) return true;
    const parts = splitList(plain);
    return parts.length > 0 && parts.every((p) => lookup(p).length > 0 || isNone(p));
  };

  let text = (raw ?? "").replace(/\r\n?/g, "\n");
  let explicit = false;

  // JSON answers: {"description": "...", "recognized": [...]}
  const jsonMatch = /\{[\s\S]*\}/.exec(text);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as {
        description?: unknown;
        recognized?: unknown;
        recognised?: unknown;
      } | null;
      if (parsed && typeof parsed.description === "string") {
        const has = "recognized" in parsed || "recognised" in parsed;
        const rec = "recognized" in parsed ? parsed.recognized : parsed.recognised;
        if (has) explicit = true;
        if (Array.isArray(rec)) {
          for (const item of rec)
            if (typeof item === "string") for (const id of lookup(item)) ids.add(id);
        } else if (typeof rec === "string") accept(rec);
        const before = text.slice(0, jsonMatch.index).replace(/\x60{3}(?:json)?\s*$/i, "");
        const after = text.slice(jsonMatch.index + jsonMatch[0].length).replace(/^\s*\x60{3}/, "");
        text = [before, parsed.description, after].filter((s) => s.trim()).join("\n");
      }
    } catch {
      // Not JSON: continue with text parsing.
    }
  }

  const markerWord =
    "(?:recogni[sz]ed(?:\\s+(?:characters?|members?|agents?))?|(?:characters?|members?|agents?)\\s+recogni[sz]ed)";
  // A delimiter is required, so the ordinary word "recognized" in prose is preserved.
  const marker = new RegExp(
    "(?<![\\p{L}\\p{N}])(?:" +
      markerWord +
      ")[*_\\x60]*[ \\t]*(?:[:：=\\-–—]|>)[*_\\x60]*[ \\t]*" +
      "|(?<![\\p{L}\\p{N}])[*_\\x60#]*(?:RECOGNI[SZ]ED|Recogni[sz]ed)(?:[ \\t]+(?:CHARACTERS|characters))[*_\\x60]*[ \\t]*(?=\\r?$|\\n)" +
      "|(?<![\\p{L}\\p{N}])(?:RECOGNI[SZ]ED|Recogni[sz]ed)[*_\\x60]*[ \\t]*(?=$|\\n)",
    "giu",
  );

  let result = "";
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = marker.exec(text)) !== null) {
    let start = match.index;
    const end = start + match[0].length;
    const lineStart = text.lastIndexOf("\n", start - 1) + 1;

    // Consume opening markdown and brackets immediately before the marker.
    let open = "";
    let s = start;
    while (s > cursor && /[*_\x60]/.test(text[s - 1]!)) s--;
    if (s > cursor && /[[(<]/.test(text[s - 1]!)) {
      open = text[s - 1]!;
      s--;
      while (s > cursor && /[*_\x60]/.test(text[s - 1]!)) s--;
    }
    start = s;

    const prefix = text.slice(lineStart, Math.max(lineStart, start));
    const atLineStart = /^\s*(?:#{1,6}\s*|[-+•]\s*|\d+[.)]\s*|>\s*)?$/.test(prefix);
    const delimited = /[:：=\-–—>]/.test(match[0]);

    // Don't strip ordinary prose such as "the face was recognized - by nobody".
    if (delimited && !/[:：=>]/.test(match[0]) && !atLineStart && !/RECOGNI[SZ]ED/.test(match[0]))
      continue;
    if (match[0].includes(">") && open !== "<") continue;

    let lineEnd = text.indexOf("\n", end);
    if (lineEnd < 0) lineEnd = text.length;

    if (open === "(" || open === "[") {
      const close = open === "(" ? ")" : "]";
      let depth = 0;
      for (let i = end; i < lineEnd; i++) {
        if (text[i] === open) depth++;
        else if (text[i] === close) {
          if (depth === 0) {
            lineEnd = i + 1;
            break;
          }
          depth--;
        }
      }
    } else if (open === "<") {
      const closing = /<\/\s*[^>]+>/i.exec(text.slice(end));
      if (closing) lineEnd = end + closing.index + closing[0].length;
    }

    let value = text.slice(end, lineEnd);
    let remainder = "";
    const sentence = /^([^.\n]+?)\.\s+(\S[\s\S]*)$/.exec(value);
    if (sentence && looksLikeNames(sentence[1]!)) {
      value = sentence[1]!;
      remainder = sentence[2]!;
    }

    // Names may follow on the next line, including as a bulleted list.
    if (!trimDecor(value)) {
      let pos = lineEnd;
      let blanks = 0;
      while (pos < text.length) {
        const nextStart = pos + 1;
        let nextEnd = text.indexOf("\n", nextStart);
        if (nextEnd < 0) nextEnd = text.length;
        const line = text.slice(nextStart, nextEnd);
        if (!line.trim()) {
          if (++blanks > 1) break;
          pos = nextEnd;
          continue;
        }
        if (!looksLikeNames(line)) break;
        value += "\n" + unbullet(line);
        lineEnd = nextEnd;
        pos = nextEnd;
        if (!/^\s*(?:[-*•+]|\d+[.)])\s+/.test(line)) break;
      }
    }

    // A capitalized or lowercase ordinary word inside prose is not a bare marker.
    if (!delimited && !atLineStart && !(/RECOGNI[SZ]ED/.test(match[0]) && !trimDecor(value)))
      continue;

    explicit = true;
    accept(value.replace(/<\/?\s*[^>]*>/g, " ").trim());

    result += text.slice(cursor, atLineStart ? Math.max(cursor, lineStart) : start);
    result += remainder ? remainder : atLineStart ? "" : " ";
    cursor = lineEnd;
    marker.lastIndex = Math.max(lineEnd, end);
  }
  text = result + text.slice(cursor);

  if (!explicit && options.fallback !== false) {
    // Longer names first, so "Dark Yuki" does not also count as "Yuki".
    const names = [...new Set(candidates.map((c) => cleanName(c.name)).filter(Boolean))].sort(
      (a, b) => b.length - a.length,
    );
    let scan = text;
    for (const name of names) {
      const pattern = new RegExp(
        "(?<![\\p{L}\\p{N}_])" + escapeRegExp(name) + "(?![\\p{L}\\p{N}_])",
        "gu",
      );
      for (const found of scan.matchAll(pattern)) {
        const at = found.index ?? 0;
        const before = text.slice(0, at);
        const after = text.slice(at + found[0].length);
        // Look only within the current clause. A comma-separated list carries a hedge along.
        const sentenceBefore =
          before.split(/[.!?;\n]|\b(?:but|while|whereas|although|however)\b/iu).at(-1) ?? "";
        const parts = sentenceBefore.split(",");
        const current = parts.pop() ?? "";
        let hedged = HEDGE.test(current);
        if (!hedged && /^(?:\s*(?:and|or|&))?\s*$/i.test(current)) {
          while (parts.length > 0) {
            const prev = parts.pop() ?? "";
            if (HEDGE.test(prev)) {
              hedged = true;
              break;
            }
            if (lookup(prev).length === 0) break;
          }
        }
        const clauseAfter =
          after.split(/[.!;\n,]|\b(?:but|while|whereas|although|and)\b/iu)[0] ?? "";
        if (hedged) continue;
        if (/\bor\s*$/i.test(current)) continue;
        if (/^\s*\?/.test(after)) continue;
        if (
          /^\s+(?:is|are|was|were)\s*(?:not|n't|absent|missing|nowhere|unclear|uncertain|unknown)\b/i.test(
            clauseAfter,
          )
        )
          continue;
        if (
          /^\s+(?:isn['’]t|aren['’]t|wasn['’]t|doesn['’]t|don['’]t|cannot|can['’]t)\b/i.test(
            clauseAfter,
          )
        )
          continue;
        if (
          /^\s+(?:may|might|could|possibly|perhaps|probably|appears?|seems?)\b/i.test(clauseAfter)
        )
          continue;
        if (/^\s+or\s+(?:not|another|someone|\p{Lu})/u.test(clauseAfter)) continue;
        for (const id of byName.get(name.toLowerCase()) ?? []) ids.add(id);
      }
      scan = scan.replace(pattern, (m) => " ".repeat(m.length));
    }
  }

  text = text
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text, recognizedMemberIds: [...ids] };
}
