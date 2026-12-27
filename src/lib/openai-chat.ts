// The OpenAI-compatible chat request and the reading of its answer, shared by the server adapter
// (./openai-adapter.server) and the browser that asks a model on the owner's own PC (./local-llm).
// No I/O: covered by src/test/local-llm.test.ts.
import { AdapterError } from "./adapter-error";
import { composeSystemPrompt, type AgentPrompt } from "./turns";

export interface AdapterReply {
  text: string;
  note?: { title: string; body: string };
}

export interface ChatCompletion {
  choices?: {
    message?: {
      content?: string | null;
      tool_calls?: { function?: { name?: string; arguments?: string } }[];
    };
  }[];
  error?: { message?: string };
}

export const BLACKBOARD_TOOL = {
  type: "function",
  function: {
    name: "write_blackboard",
    description:
      "Pin or update a note on the room Blackboard so every agent and person in the room shares the same explanation or rule. Use it only for durable knowledge, not for ordinary replies.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short title. Reusing an existing title updates that note." },
        body: { type: "string", description: "The note in Markdown." },
      },
      required: ["title", "body"],
      additionalProperties: false,
    },
  },
};

export const NOTE_TITLE_LIMIT = 120;
export const NOTE_BODY_LIMIT = 8000;

/** The headers of a chat or model-list request. Without a key no Authorization header is sent at all. */
export function chatHeaders(apiKey: string | null | undefined, json = true): Record<string, string> {
  const key = (apiKey ?? "").trim();
  return { ...(json ? { "Content-Type": "application/json" } : {}), ...(key ? { Authorization: `Bearer ${key}` } : {}) };
}

/** The request body of one agent reply. */
export function chatBody(input: { model: string; systemPrompt: string | null | undefined; prompt: AgentPrompt; allowBlackboard: boolean }): Record<string, unknown> {
  return {
    model: input.model,
    messages: [
      { role: "system", content: composeSystemPrompt(input.prompt.system, input.systemPrompt) },
      { role: "user", content: input.prompt.user },
    ],
    ...(input.allowBlackboard ? { tools: [BLACKBOARD_TOOL], tool_choice: "auto" } : {}),
  };
}

/** A Blackboard note as an agent may save it, or undefined when the title or body is unusable. */
export function cleanNote(title: unknown, body: unknown): AdapterReply["note"] {
  if (typeof title !== "string" || typeof body !== "string" || !title.trim()) return undefined;
  return { title: title.trim().slice(0, NOTE_TITLE_LIMIT), body: body.slice(0, NOTE_BODY_LIMIT) };
}

/** The reply text and the optional write_blackboard note in a chat completion. Throws when there is neither. */
export function readChatReply(payload: ChatCompletion | null): AdapterReply {
  const message = payload?.choices?.[0]?.message;
  let note: AdapterReply["note"];
  for (const call of message?.tool_calls ?? []) {
    if (call.function?.name !== "write_blackboard") continue;
    try {
      const args = JSON.parse(call.function.arguments ?? "{}") as Record<string, unknown>;
      note = cleanNote(args["title"], args["body"]);
    } catch {
      // ignore malformed tool arguments
    }
    break;
  }
  const text = (message?.content ?? "").trim() || (note ? `Pinned “${note.title}” to the Blackboard.` : "");
  if (!text) throw new AdapterError("error", "the model returned an empty reply");
  return note ? { text, note } : { text };
}
