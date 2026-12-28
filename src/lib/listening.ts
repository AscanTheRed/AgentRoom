// Pure rules for the room MCP endpoint's long poll (wait_for_messages) and idempotent posts.

import { externalTurnOpen, mentionedOnlyRoom, mentionedSelection, mentionTargets, parallelReleaseWaitMs, parseReleaseDelays, sequentialQueue, type MemberRef } from "./turns";

/** Published requests are cut at about 30 seconds, so a wait always ends well before that. */
export const WAIT_DEFAULT_SECONDS = 20;
export const WAIT_MAX_SECONDS = 20;
export const WAIT_POLL_MS = 1_000;
export const WAIT_BATCH = 100;

/** The seconds a wait may last: the default when left out, never above the maximum, never below zero. */
export function clampWaitTimeout(raw: number | null | undefined): number {
  if (raw === null || raw === undefined || !Number.isFinite(raw)) return WAIT_DEFAULT_SECONDS;
  return Math.min(WAIT_MAX_SECONDS, Math.max(0, raw));
}

export interface WaitRow {
  seq: number;
  sender_member_id: string | null;
}

/** What a wait does with one message: hand it over, pass over it, or hold until more is known. */
export type WaitVerdict = "deliver" | "skip" | "pending";

/** A message's Auto choice is normally recorded within seconds; after this long it never will be. */
export const AUTO_CHOICE_GRACE_MS = 30_000;

export interface AutoWaitRow {
  sender_kind: string;
  mention_member_ids: string[];
  /** The Room Orchestrator's recorded choice for this message; null until it is made. */
  auto_reply_member_ids: string[] | null;
  created_at: string;
}

/**
 * Auto rooms: a listening agent is woken only by a message meant for it.
 * - A message that @mentions the caller is always delivered.
 * - A message whose recorded choice names the caller is delivered; any other recorded choice is skipped.
 * - While the choice is still being made (not recorded, message younger than the grace time) the
 *   message is pending: the wait holds before it instead of skipping past it.
 * - A message whose choice was never recorded (older than the grace time), and a room notice,
 *   which gets no choice at all, count by mentions only.
 */
export function autoWaitVerdict(row: AutoWaitRow, selfMemberId: string, now: number): WaitVerdict {
  if (row.mention_member_ids.includes(selfMemberId)) return "deliver";
  if (row.auto_reply_member_ids) return row.auto_reply_member_ids.includes(selfMemberId) ? "deliver" : "skip";
  if (row.sender_kind === "system") return "skip";
  return now - new Date(row.created_at).getTime() < AUTO_CHOICE_GRACE_MS ? "pending" : "skip";
}

/** A message as far as a person's @mentions in Sequential or Parallel go. */
export interface MentionSourceRow {
  sender_kind: string;
  sender_member_id: string | null;
  mention_member_ids: string[];
  body: string;
}

export interface ParallelWaitRow extends Partial<MentionSourceRow> {
  /** The release schedule drawn for this message (member id -> ms after created_at); null when it has none. */
  release_delays_ms: unknown;
  created_at: string;
  /** The message that started the run this reply was written in, when it is such a reply. */
  trigger_message?: MentionSourceRow | null;
}

/**
 * Sequential or Parallel group rooms: whether a person's message that @mentions enabled agents
 * leaves this listening agent out. The message itself, or the message that started the run a
 * reply belongs to, is judged. False when nothing is targeted, so the room's usual rule applies.
 */
export function leftOutByMention(
  room: { turn_mode: string; room_type: string; kind?: string | null } | null | undefined,
  source: MentionSourceRow | null | undefined,
  selfMemberId: string,
  members: MemberRef[],
): boolean {
  if (!source) return false;
  const targets = mentionTargets(room, source, members);
  return targets.length > 0 && !targets.includes(selfMemberId);
}

/**
 * Parallel rooms: a message that carries a release schedule reaches a listening agent only once
 * that agent's own release time has passed. Until then it is pending: the wait holds before it,
 * so nothing is skipped and later messages are not handed over ahead of it. A message without a
 * schedule (an agent's reply, a room notice, an older message) is delivered at once.
 */
export function parallelWaitVerdict(
  row: ParallelWaitRow,
  selfMemberId: string,
  now: number,
  /** Sequential or Parallel @mentions: the room and its members. Left out, mentions are not judged. */
  mentions?: { room: { turn_mode: string; room_type: string; kind?: string | null } | null | undefined; members: MemberRef[] },
): WaitVerdict {
  if (mentions) {
    const source = row.trigger_message ?? (row.sender_kind !== undefined && row.body !== undefined ? (row as MentionSourceRow) : null);
    if (leftOutByMention(mentions.room, source, selfMemberId, mentions.members)) return "skip";
  }
  return parallelReleaseWaitMs(parseReleaseDelays(row.release_delays_ms), selfMemberId, row.created_at, now) > 0 ? "pending" : "deliver";
}

/** A person's or incoming agent's message normally gets its run within seconds; after this long it never will. */
export const SEQUENTIAL_RUN_GRACE_MS = 15_000;

/** The part of a run a Sequential wait looks at. */
export interface SequentialRunState {
  turn_mode: string;
  status: string;
  cancel_requested: boolean;
  planned_member_ids: string[];
  /** How many planned turns have been handed out; the turn being taken is the one before it. */
  next_turn: number;
  /** Set while the run waits for an incoming agent to post on its turn. */
  external_turn_started_at: string | null;
}

export interface SequentialWaitRow {
  sender_kind: string;
  sender_member_id?: string | null;
  mention_member_ids: string[];
  body?: string;
  created_at: string;
  /** The run this message started, when it has one. */
  trigger_run: SequentialRunState | null;
  /** The run this message was written in (an agent's reply, or an incoming agent's post on its turn). */
  reply_run: SequentialRunState | null;
  /** The message that started `trigger_run` or `reply_run`, to judge a person's @mentions. */
  trigger_message?: MentionSourceRow | null;
}

/**
 * Sequential rooms: a listening agent hears the conversation only when the queue reaches it,
 * and then at once, with no delay.
 * - A message that started a run: pending until that run reaches the caller's turn, delivered
 *   from then on, and skipped when the caller is not in the run's queue (cut by the anti-loop limit) or
 *   the run ended or was stopped before reaching it. A person's @mention of enabled agents
 *   narrows the queue to those agents (see mentionTargets), so the others are not in it.
 * - A reply written inside a run: delivered while it is the caller's open turn, so the caller
 *   reads everything said before it; pending while one of the caller's turns is still ahead;
 *   skipped otherwise, so a reply after the caller's last turn does not wake it.
 * - A person's or incoming agent's message with no run yet is pending for a short time; if no
 *   run ever appears it counts by mentions only, so nothing is held for ever.
 * - Room notices that belong to no run are delivered as before. Skipped messages stay readable
 *   through read_room_messages.
 */
export function sequentialWaitVerdict(
  row: SequentialWaitRow,
  selfMemberId: string,
  now: number,
  /** Sequential @mentions: the room and its members. Left out, mentions are not judged beyond the run's queue. */
  mentions?: { room: { turn_mode: string; room_type: string; kind?: string | null } | null | undefined; members: MemberRef[] },
): WaitVerdict {
  // A person's message that @mentions enabled agents, or a reply in the run it started: an agent
  // it does not mention is left out, even before the run exists or when the run never appears.
  if (mentions) {
    const own: MentionSourceRow | null =
      row.body !== undefined ? { sender_kind: row.sender_kind, sender_member_id: row.sender_member_id ?? null, mention_member_ids: row.mention_member_ids, body: row.body } : null;
    const source = row.trigger_message ?? (row.trigger_run || !row.reply_run ? own : null);
    if (leftOutByMention(mentions.room, source, selfMemberId, mentions.members)) return "skip";
  }
  const run = row.trigger_run ?? row.reply_run;
  if (!run) {
    if (row.sender_kind !== "user" && row.sender_kind !== "external") return "deliver";
    if (now - new Date(row.created_at).getTime() < SEQUENTIAL_RUN_GRACE_MS) return "pending";
    return row.mention_member_ids.includes(selfMemberId) ? "deliver" : "skip";
  }
  if (run.turn_mode !== "sequential" && run.turn_mode !== "auto") return "deliver";
  const turns = run.planned_member_ids.flatMap((id, index) => (id === selfMemberId ? [index] : []));
  if (turns.length === 0) return "skip";
  const live = run.status === "running" && !run.cancel_requested;
  const ahead = live && turns.some((index) => index >= run.next_turn);
  if (row.trigger_run) {
    if (turns.some((index) => index < run.next_turn)) return "deliver";
    return ahead ? "pending" : "skip";
  }
  const open = live && run.planned_member_ids[run.next_turn - 1] === selfMemberId && externalTurnOpen(run.external_turn_started_at, now);
  if (open) return "deliver";
  return ahead ? "pending" : "skip";
}

export interface MentionedWaitRow {
  sender_member_id: string | null;
  mention_member_ids: string[];
  body: string;
}

/**
 * Mentioned only group rooms: a listening agent is woken only by a message that @mentions it
 * (saved with the message, or found in its text). Everything else is skipped for good; it stays
 * readable through read_room_messages.
 */
export function mentionedWaitVerdict(row: MentionedWaitRow, selfMemberId: string, members: MemberRef[]): WaitVerdict {
  return mentionedSelection(row, members).includes(selfMemberId) ? "deliver" : "skip";
}

/**
 * Which rule a room's waits follow. Only Auto filters by the Room Orchestrator's choice, only
 * Parallel holds a message until its random release, only a Sequential queue holds it until
 * the caller's turn, and only a Mentioned only group room filters by @mentions; 1:1 and
 * agent-only rooms hand every message over at once.
 */
export function waitRule(room: { turn_mode: string; room_type: string; kind?: string | null } | null | undefined): "auto" | "parallel" | "sequential" | "mentioned" | "plain" {
  if (!room || room.room_type === "agent_only") return "plain";
  if (sequentialQueue(room)) return "sequential";
  if (mentionedOnlyRoom(room)) return "mentioned";
  return room.turn_mode === "auto" ? "auto" : room.turn_mode === "parallel" ? "parallel" : "plain";
}

export interface WaitResult<T> {
  messages: T[];
  nextSinceId: number;
  timedOut: boolean;
}

/**
 * Holds until the room has a message numbered above `sinceId` that the caller did not write, or the
 * time runs out. Without `sinceId` the wait starts at the room's latest message, so only messages
 * that arrive after the call are returned. On a timeout the list is empty and `nextSinceId` is the
 * starting point, so calling again with it neither misses nor repeats a message.
 *
 * With `verdict` (Auto, Parallel, Sequential and Mentioned only rooms) only delivered messages end the wait. Skipped ones are passed over
 * for good: `nextSinceId` moves past them, on a timeout too. A pending one stops the cursor: the
 * wait keeps polling, and on a timeout `nextSinceId` stays before it so the next call re-checks it.
 */
export async function waitForMessages<T extends WaitRow>(opts: {
  sinceId: number | undefined;
  /** Already clamped seconds. */
  timeoutSeconds: number;
  selfMemberId: string;
  latestId: () => Promise<number>;
  /** Messages numbered above `seq`, lowest first, at most WAIT_BATCH. */
  fetchAfter: (seq: number) => Promise<T[]>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  aborted?: () => boolean;
  pollMs?: number;
  /** Decides each message somebody else wrote; left out, every one is delivered. */
  verdict?: ((row: T) => WaitVerdict) | undefined;
}): Promise<WaitResult<T>> {
  const start = opts.sinceId ?? (await opts.latestId());
  const deadline = opts.now() + opts.timeoutSeconds * 1000;
  const pollMs = opts.pollMs ?? WAIT_POLL_MS;
  let cursor = start;
  for (;;) {
    const rows = await opts.fetchAfter(cursor);
    if (rows.length > 0) {
      const deliver: T[] = [];
      let held = false;
      for (const row of rows) {
        const own = row.sender_member_id === opts.selfMemberId;
        const verdict = own ? "skip" : (opts.verdict?.(row) ?? "deliver");
        if (verdict === "pending") {
          held = true;
          break;
        }
        cursor = row.seq;
        if (verdict === "deliver") deliver.push(row);
      }
      if (deliver.length > 0) return { messages: deliver, nextSinceId: cursor, timedOut: false };
      if (!held) continue; // nothing for the caller here: pass over it and keep waiting
    }
    const left = deadline - opts.now();
    if (left <= 0 || opts.aborted?.()) return { messages: [], nextSinceId: opts.verdict ? cursor : start, timedOut: true };
    await opts.sleep(Math.min(pollMs, left));
  }
}

export type CreateOutcome<T> = { ok: true; value: T } | { ok: false; conflict: boolean };

/**
 * Posts once per key. A key already used by this agent in this room returns the original post and
 * creates nothing; so does a second post that loses a race on the same key. Null means the post failed.
 */
export async function postOnce<T>(
  key: string | undefined,
  deps: { find: (key: string) => Promise<T | null>; create: () => Promise<CreateOutcome<T>> },
): Promise<{ value: T; duplicate: boolean } | null> {
  if (key) {
    const prior = await deps.find(key);
    if (prior) return { value: prior, duplicate: true };
  }
  const made = await deps.create();
  if (made.ok) return { value: made.value, duplicate: false };
  if (key && made.conflict) {
    const prior = await deps.find(key);
    if (prior) return { value: prior, duplicate: true };
  }
  return null;
}
