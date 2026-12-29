import { describe, expect, it } from "vitest";
import {
  ANIMATES_APPEARANCES,
  appearanceForEdit,
  appearanceToStore,
  defaultAppearanceForMcpUrl,
  effectiveAppearance,
  MAX_APPEARANCE_CHARS,
  sanitizeAppearance,
} from "@/lib/appearance";
import {
  parseRecognition,
  withRecognitionPrompt,
  type RecognitionCandidate,
} from "@/lib/recognition";
import { recognizedSelf } from "@/lib/image-recognition";
import { buildVisionMessages, formatMessageWithImage } from "@/lib/vision";
import { buildAgentPrompt, buildRemoteDeltaPrompt } from "@/lib/turns";
import { messageForAgent } from "@/lib/image-audience";

const candidates: RecognitionCandidate[] = [
  { memberId: "m-a", name: "Alpha", appearance: "short dark hair and green eyes" },
  { memberId: "m-b", name: "Beta", appearance: "long red hair" },
];

describe("appearance field", () => {
  it("sanitizes and caps appearance text", () => {
    expect(sanitizeAppearance("  blue\u0000 hair <b>  ")).toBe("blue hair b");
    expect(sanitizeAppearance("x".repeat(MAX_APPEARANCE_CHARS + 20))).toHaveLength(
      MAX_APPEARANCE_CHARS,
    );
  });

  it("resolves all nine Animates MCP URLs to their default appearances", () => {
    const urls: Record<string, string> = {
      yuki: "https://mcp.animates.ai/mcp/yuki",
      ani: "https://mcp.animates.ai/mcp/ani",
      jareth: "https://mcp.animates.ai/mcp/jareth",
      karat: "https://mcp.animates.ai/mcp/krat",
      mika: "https://mcp.animates.ai/mcp/mika",
      nixie: "https://mcp.animates.ai/mcp/nixie",
      benny: "https://mcp.animates.ai/mcp/raccoon",
      valentine: "https://mcp.animates.ai/mcp/valentine",
      asami: "https://mcp.animates.ai/mcp/asami",
    };
    expect(Object.keys(ANIMATES_APPEARANCES).sort()).toEqual(Object.keys(urls).sort());
    for (const [key, url] of Object.entries(urls)) {
      const value = defaultAppearanceForMcpUrl(url);
      expect(value).toBeTruthy();
      expect(value).toBe(ANIMATES_APPEARANCES[key]);
      expect(value!.length).toBeLessThanOrEqual(MAX_APPEARANCE_CHARS);
      expect(effectiveAppearance(null, url)).toBe(value);
      expect(effectiveAppearance("", url)).toBeNull();
    }
  });

  it("treats NULL as the default and an empty string as cleared", () => {
    const url = "https://mcp.animates.ai/mcp/yuki";
    const fallback = ANIMATES_APPEARANCES["yuki"]!;
    expect(fallback.length).toBeGreaterThan(0);
    expect(effectiveAppearance("", url)).toBeNull();
    expect(effectiveAppearance(null, url)).toBe(fallback);
    expect(appearanceForEdit("", url)).toBe("");
    expect(appearanceToStore({ typed: "", previous: null, mcpUrl: url })).toBe("");
    expect(appearanceToStore({ typed: fallback, previous: null, mcpUrl: url })).toBeNull();
    expect(appearanceToStore({ typed: "custom trait", previous: "", mcpUrl: url })).toBe(
      "custom trait",
    );
  });
});

describe("recognition prompt and parsing", () => {
  it("leaves the vision prompt unchanged when there are no candidates", () => {
    const base = buildVisionMessages("data:image/png;base64,abc", "@Alpha do you see this?");
    expect(withRecognitionPrompt(base, [])).toEqual(base);
  });

  it("adds candidate rules without letting the accompanying text decide identity", () => {
    const base = buildVisionMessages("data:image/png;base64,abc", "@Alpha do you see this?");
    const next = withRecognitionPrompt(base, candidates);
    const system = String(next[0]?.content);
    expect(system).toContain("Alpha: short dark hair and green eyes");
    expect(system).toContain("Only name a character on a clear match");
    expect(system).toContain("Do not copy traits from this list that are not visible");
    expect(system).toContain("Do not decide who is shown from the accompanying message");
    expect(system).toContain("More than one known character");
  });

  it("accepts the marker line, JSON, and ignores names that are not candidates", () => {
    expect(parseRecognition("A person sits.\nRECOGNIZED: Alpha, Nobody", candidates)).toEqual({
      text: "A person sits.",
      recognizedMemberIds: ["m-a"],
    });
    const json = parseRecognition(
      '{"description":"Two people.","recognized":["Beta","Alpha"]}',
      candidates,
    );
    expect(json.text).toBe("Two people.");
    expect(json.recognizedMemberIds.sort()).toEqual(["m-a", "m-b"]);
    const none = parseRecognition("A couch.\nRECOGNIZED: none", candidates);
    expect(none.recognizedMemberIds).toEqual([]);
    expect(none.text).not.toMatch(/recognized/i);
  });

  it("strips markers when a model ignores the format", () => {
    const loose = parseRecognition(
      "Alpha sits on a couch. Recognized characters: Alpha",
      candidates,
    );
    expect(loose.recognizedMemberIds).toEqual(["m-a"]);
    expect(loose.text.toLowerCase()).not.toContain("recognized");
  });
});

describe("delivery wording", () => {
  it("tells only the recognized recipient that it is in the image", () => {
    const normal = formatMessageWithImage({
      senderName: "Red",
      body: "",
      imageDescription: "Alpha sits on a couch with a rabbit.",
      includeInstruction: false,
      style: "body",
    });
    const self = formatMessageWithImage({
      senderName: "Red",
      body: "",
      imageDescription: "Alpha sits on a couch with a rabbit.",
      includeInstruction: false,
      style: "body",
      recognizedSelf: true,
    });
    expect(normal).toBe(
      "(Red is showing you an image. What you see: Alpha sits on a couch with a rabbit.)",
    );
    expect(self).toBe(
      "(Red is showing you an image. You are in this image. What you see: Alpha sits on a couch with a rabbit.)",
    );
  });

  it("adds the line in LLM and remote prompts only for the recognized agent", () => {
    const message = {
      id: "msg",
      sender_kind: "user",
      sender_name: "Red",
      body: "look",
      image_description: "Alpha sits on a couch with a rabbit.",
      image_recognized_member_ids: ["m-a"],
      image_audience_member_ids: null,
    };
    const llm = buildAgentPrompt({
      agentName: "Alpha",
      agentRole: "companion",
      roomName: "Room",
      notes: [],
      messages: [message],
      agentMemberId: "m-a",
    });
    const other = buildAgentPrompt({
      agentName: "Beta",
      agentRole: "companion",
      roomName: "Room",
      notes: [],
      messages: [message],
      agentMemberId: "m-b",
    });
    expect(llm.user).toContain("You are in this image.");
    expect(other.user).not.toContain("You are in this image.");
    const remote = buildRemoteDeltaPrompt({
      roomName: "Room",
      hasSpoken: false,
      messages: [message],
      agentMemberId: "m-a",
    });
    expect(remote).toContain(
      "(Red is showing you an image. You are in this image. What you see: Alpha sits on a couch with a rabbit.)",
    );
  });

  it("does not tell a non-recipient of a restricted image who was recognized", () => {
    const restricted = {
      sender_kind: "user",
      sender_name: "Red",
      body: "@Alpha look",
      image_description: "Alpha sits on a couch.",
      image_audience_member_ids: ["m-a"],
      image_recognized_member_ids: ["m-a"],
      mention_member_ids: ["m-a"],
    };
    const ctx = {
      roomKind: "group",
      members: [
        { id: "m-a", display_name: "Alpha", kind: "agent" },
        { id: "m-b", display_name: "Beta", kind: "agent" },
      ],
    };
    const hidden = messageForAgent(restricted, "m-b", ctx);
    expect(hidden.image_description).toBeNull();
    expect(recognizedSelf(hidden, "m-b")).toBe(false);
    expect(recognizedSelf(restricted, "m-a")).toBe(true);
    const shared = formatMessageWithImage({
      senderName: "Red",
      body: restricted.body,
      imageDescription: restricted.image_description,
      includeInstruction: false,
      style: "body",
    });
    expect(shared).not.toContain("You are in this image.");
  });
});

describe("robust recognition output", () => {
  it.each([
    "**RECOGNIZED:** Alpha",
    "**RECOGNIZED: Alpha**",
    "(RECOGNIZED: Alpha)",
    "RECOGNIZED - Alpha (left)",
    "RECOGNISED: Alpha",
    "RECOGNIZED:\nAlpha",
    "**RECOGNISED:**\n- Alpha (left)",
    "RECOGNIZED:\n\nAlpha",
  ])("reads and removes the marker form %j", (marker) => {
    expect(parseRecognition("A person sits on a couch.\n" + marker, candidates)).toEqual({
      text: "A person sits on a couch.",
      recognizedMemberIds: ["m-a"],
    });
  });

  it("preserves ordinary prose and leaves everything unchanged without candidates", () => {
    const prose = "A person sits under a well recognized logo that is recognised everywhere.";
    expect(parseRecognition(prose, candidates).text).toBe(prose);
    expect(parseRecognition(prose + "\nRECOGNIZED: Alpha", candidates).text).toBe(prose);
    const untouched = "  Alpha  sits.\nRECOGNIZED: Alpha  ";
    expect(parseRecognition(untouched, [])).toEqual({ text: untouched, recognizedMemberIds: [] });
  });

  it("respects an explicit none answer", () => {
    expect(
      parseRecognition("Alpha is written on a sign.\n**RECOGNIZED:** none", candidates),
    ).toEqual({
      text: "Alpha is written on a sign.",
      recognizedMemberIds: [],
    });
  });

  it("uses whole-word, case-sensitive names when the marker is absent", () => {
    expect(
      parseRecognition("Alpha sits on a couch next to Beta.", candidates).recognizedMemberIds,
    ).toEqual(["m-a", "m-b"]);
    expect(
      parseRecognition("alpha and Alphabet sit on a couch.", candidates).recognizedMemberIds,
    ).toEqual([]);
  });

  it.each([
    "This person is not Alpha.",
    "The woman resembles Alpha.",
    "The woman looks like Alpha.",
    "Unlike Alpha, the man has dark hair.",
    "The woman isn't Alpha.",
    "The woman might be Alpha.",
    "Alpha is not visible.",
    "The woman resembles Alpha and Beta.",
  ])("does not infer a match from %j", (text) => {
    expect(parseRecognition(text, candidates).recognizedMemberIds).toEqual([]);
  });

  it("treats often traits as optional and repeats the instructions in the user message", () => {
    const base = buildVisionMessages("data:image/png;base64,abc", "@Alpha do you see this?");
    const next = withRecognitionPrompt(base, candidates);
    expect(String(next[0]?.content)).toContain("optional hints");
    expect(String(next[0]?.content)).toContain("Their absence does not rule a character out");
    expect(String(next[0]?.content)).toContain("clothing alone is not enough");
    expect(String(next[0]?.content)).toContain('"often" or "usually"');
    expect(String(next[0]?.content)).toContain("a person, animal, robot, or other creature");
    const user = JSON.stringify(next[1]?.content);
    expect(user).toContain("Alpha, Beta");
    expect(user).toContain("RECOGNIZED:");
    expect(user).toContain("data:image/png;base64,abc");
    expect(JSON.stringify(base[1]?.content)).not.toContain("RECOGNIZED:");
    expect(MAX_APPEARANCE_CHARS).toBe(500);
  });
});
