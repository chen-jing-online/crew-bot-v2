import { CONVERSATION_TRACE_STEP_LIMIT, type ConversationTurnTrace } from "@crewbot/contracts/ipc";
import { sourceText } from "@crewbot/i18n/source";
import { redactSecrets } from "@crewbot/logging";
import { Effect } from "effect";
import { z } from "zod";
import type { AgentStore } from "../agent-store";
import type { ProviderSession } from "../database/provider-sessions";
import { crewBotToolResult } from "./routine-tools";
import { type ToolOperationFailed, toolStep } from "./tool-operation";

const RELATIVE_BOUND = /^(\d{1,4})([mhdw])$/;
const DATE_BOUND = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const UNIT_MS: Readonly<Record<string, number>> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

/**
 * A time bound as an ISO instant: a relative age such as `24h` or `7d` before `now`, a date (midnight
 * of the host's time zone), or an ISO date and time. Null when the text is none of them.
 */
function windowBound(text: string, now: number): string | null {
  if (text.length > 40) return null;
  const relative = RELATIVE_BOUND.exec(text);
  const unit = relative ? UNIT_MS[relative[2] ?? ""] : undefined;
  if (relative && unit !== undefined) return new Date(now - Number(relative[1]) * unit).toISOString();
  const date = DATE_BOUND.exec(text);
  if (date) {
    const day = new Date(Number(date[1]), Number(date[2]) - 1, Number(date[3]));
    // `Date` rolls 2026-02-30 over to March; refuse a day that does not exist.
    return day.getDate() === Number(date[3]) && day.getMonth() === Number(date[2]) - 1 ? day.toISOString() : null;
  }
  // Only an ISO time: V8 parses loose text such as "1" or "June" as a year-2001 date.
  const time = ISO_TIME.test(text) ? Date.parse(text) : Number.NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/**
 * The tool steps of a turn trace, in the form of a capture. Null when the turn has no tool step.
 * Thinking and answers stay out: the answers are in the history, and reasoning stays with the provider.
 */
function traceSteps(trace: ConversationTurnTrace): string | null {
  const steps = trace.steps.flatMap((step) => {
    if (step.kind !== "tool") return [];
    const status = step.failed ? "failed" : step.endedAt === null ? "unfinished" : "completed";
    const name = step.command ? `$ ${step.command}` : `tool ${step.text ?? "step"}`;
    return [[`${name} (${status})`, ...(step.error ? [step.error] : [])].join("\n")];
  });
  if (!steps.length) return null;
  // The trace keeps only the first steps of a turn.
  const cut = trace.steps.length >= CONVERSATION_TRACE_STEP_LIMIT ? ["(later steps left out)"] : [];
  return ["[work steps]", ...steps, ...cut, "[end work steps]"].join("\n");
}

const id = z.string().min(1).max(512);
const cursorText = z.string().min(1).max(4096);
/** Messages one search call reads before it returns a cursor, whether or not they match. */
const SEARCH_SCAN_ROWS = 200;
const searchShape = {
  // An empty query matches every message. `windowBound` limits `after`, which keeps the catalog schema small.
  query: z.string().trim().max(200).optional(),
  after: z
    .string()
    .trim()
    .refine((text) => windowBound(text, Date.now()) !== null, "Use 24h, 7d, a date or an ISO time.")
    .optional(),
  cursor: cursorText.optional(),
  limit: z.number().int().min(1).max(10).optional(),
};
const readShape = {
  messageId: id.optional(),
  before: cursorText.optional(),
  offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  limit: z.number().int().min(1).max(20).optional(),
  includeWorkSteps: z.boolean().optional(),
  workStepsOffset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
};
const searchSchema = z.strictObject(searchShape);
const readSchema = z
  .strictObject(readShape)
  .refine(
    (value) =>
      !(value.messageId && value.before) &&
      (value.offset === undefined || Boolean(value.messageId)) &&
      (value.workStepsOffset === undefined || Boolean(value.messageId && value.includeWorkSteps)),
  );
const cursorSchema = z.strictObject({
  version: z.literal(1),
  threadId: id,
  resetMessageId: id.nullable(),
  anchorMessageId: id,
  query: z.string().nullable(),
});

/**
 * The thread that a cursor from an earlier answer continues, or null for text that is not a cursor.
 * The cursor is not signed: the caller checks that the thread is one of the agent's own conversations.
 */
export function historyCursorThread(text: unknown): string | null {
  if (typeof text !== "string" || !cursorText.safeParse(text).success) return null;
  return readCursor(text)?.threadId ?? null;
}

/** The fields of a cursor from an earlier answer. Throws for text that is not a cursor. */
function decodeCursor(text: string) {
  return cursorSchema.parse(JSON.parse(Buffer.from(text, "base64url").toString("utf8")));
}

/** The fields of a cursor from an earlier answer, or null for text that is not a cursor. */
function readCursor(text: string) {
  try {
    return decodeCursor(text);
  } catch {
    return null;
  }
}

/** A `before` that is not a cursor is a message of the chat that is read. The error names the argument. */
const beforeMessageSchema = (inChat: (messageId: string) => boolean) =>
  z.object({
    before: z.string().refine(inChat, "Use nextCursor or a messageId from an earlier answer of this chat."),
  });

export const HISTORY_TOOL_DEFINITIONS = [
  {
    name: "history_search",
    description:
      "Search this chat after its latest reset, newest first. Omit query to list recent messages. after: 24h, 7d or a date. history_read gives more.",
    shape: searchShape,
  },
  {
    name: "history_read",
    description:
      "Read this chat after its latest reset. Read a messageId with offset for large text; for older messages, before is nextCursor or a messageId. Optional captured work steps contain no raw reasoning; continue them with workStepsOffset from nextWorkStepsOffset. Channels use channel_history.",
    shape: readShape,
  },
];

interface HistoryToolOptions {
  store: AgentStore;
  redact(text: string): string;
  capturedSteps(session: ProviderSession): Effect.Effect<Map<string, string> | null, ToolOperationFailed>;
}

interface HistoryEntry {
  messageId: string;
  author: string;
  createdAt: string;
  text: string;
  offset: number;
  nextOffset: number | null;
  totalCharacters: number;
  attachments: { id: string; name: string; mimeType: string; size: number }[];
  workSteps?: string;
  workStepsOffset?: number;
  nextWorkStepsOffset?: number | null;
  attachmentsOmitted?: number;
}

/** Owns bounded model-facing history output. Scope is supplied by the authenticated router. */
export class HistoryTools {
  readonly #options: HistoryToolOptions;
  constructor(options: HistoryToolOptions) {
    this.#options = options;
  }

  /** One search or read of one conversation, as a tool answer. */
  readonly call = (agentId: string, threadId: string, tool: string, args: unknown) =>
    this.#page(agentId, threadId, tool, args).pipe(Effect.map(crewBotToolResult));

  readonly #page = Effect.fn("HistoryTools.page")(function* (
    this: HistoryTools,
    agentId: string,
    threadId: string,
    tool: string,
    args: unknown,
  ) {
    const search = tool === "history_search" ? yield* toolStep(() => searchSchema.parse(args ?? {})) : null;
    const read = search ? null : yield* toolStep(() => readSchema.parse(args ?? {}));
    const searchQuery = search ? (search.query ?? "") : undefined;
    const after = search?.after === undefined ? null : windowBound(search.after, Date.now());
    const store = this.#options.store;
    const redact = (text: string) => this.#options.redact(redactSecrets(text));
    const query = search ? (search.query ?? "") : undefined;
    const limit = search?.limit ?? read?.limit ?? (search ? 5 : 10);
    const searchCursor = search?.cursor;
    // A history_read `before` can also be a messageId of an earlier answer: models often send one (#7055).
    const cursor = searchCursor
      ? yield* toolStep(() => decodeCursor(searchCursor))
      : read?.before
        ? readCursor(read.before)
        : null;
    const beforeMessageId = read?.before !== undefined && cursor === null ? read.before : null;
    if (beforeMessageId !== null)
      yield* toolStep(() =>
        beforeMessageSchema(
          (messageId) => store.database.readConversationMessages(agentId, threadId, [messageId]).length === 1,
        ).parse({ before: beforeMessageId }),
      );
    if (cursor && (cursor.threadId !== threadId || cursor.query !== (query ?? null)))
      throw new Error(sourceText("error.agent.historyUnavailable"));
    // Search matches redacted text in fixed scan batches. A SQL match on stored text would let
    // hits and misses reveal a redacted secret one character at a time.
    const scanLimit = search ? SEARCH_SCAN_ROWS : limit;
    const selection = {
      limit: read?.messageId ? 1 : scanLimit + 1,
      ...(cursor ? { before: cursor.anchorMessageId } : beforeMessageId ? { before: beforeMessageId } : {}),
      ...(read?.messageId ? { messageId: read.messageId } : {}),
    };
    const page = yield* toolStep(() => store.database.readAgentHistory(agentId, threadId, selection));
    if (cursor && cursor.resetMessageId !== page.resetMessageId)
      throw new Error(sourceText("error.agent.historyUnavailable"));
    const nextCursor = (messageId: string) =>
      Buffer.from(
        JSON.stringify({
          version: 1,
          threadId,
          resetMessageId: page.resetMessageId,
          anchorMessageId: messageId,
          query: query ?? null,
        }),
      ).toString("base64url");
    const result: { messages: HistoryEntry[]; nextCursor: string | null; order: string } = {
      messages: [],
      nextCursor: null,
      order: "newest-first",
    };
    const maximum = search ? 8000 : 16000;
    const sessions = read?.includeWorkSteps ? store.database.listProviderSessions(threadId) : [];
    const captures = new Map<string, Map<string, string> | null>();
    const traces = new Map<string, string | null>();
    let more = page.messages.length > scanLimit;
    for (const row of page.messages.slice(0, scanLimit)) {
      if (result.messages.length === limit) {
        more = true;
        break;
      }
      const message = row.message;
      // Newest first: the first message before the window ends the search.
      if (after !== null && message.createdAt < after) {
        more = false;
        break;
      }
      const text = redact(message.text);
      const match = searchQuery === undefined ? 0 : text.toLowerCase().indexOf(searchQuery.toLowerCase());
      if (match < 0) {
        result.nextCursor = nextCursor(message.id);
        continue;
      }
      let offset = read?.offset ?? 0;
      if (offset > text.length) throw new Error(sourceText("error.agent.historyUnavailable"));
      if (search) offset = Math.max(0, match - 100);
      const excerpt = text.slice(offset, offset + (search ? 400 : 12000));
      const entry: HistoryEntry = {
        messageId: message.id,
        author: message.author,
        createdAt: message.createdAt,
        text: excerpt,
        offset,
        nextOffset: offset + excerpt.length < text.length ? offset + excerpt.length : null,
        totalCharacters: text.length,
        attachments: search
          ? []
          : (message.attachments ?? []).map((file) => ({
              id: file.id,
              name: redact(file.name),
              mimeType: redact(file.mimeType),
              size: file.size,
            })),
      };
      if (read?.includeWorkSteps) {
        const session = sessions.find((candidate) => candidate.id === row.providerSessionId);
        if (session && !captures.has(session.id)) captures.set(session.id, yield* this.#options.capturedSteps(session));
        let steps = session && message.turnId ? captures.get(session.id)?.get(message.turnId) : undefined;
        // Only a session that a provider switch or a rotation replaced has a capture. A turn of the
        // current session, such as a routine run, has the trace that the chat shows.
        const turnId = message.turnId;
        if (!steps && turnId) {
          if (!traces.has(turnId)) {
            const trace = yield* toolStep(() => store.database.readTurnTrace(threadId, turnId));
            traces.set(turnId, trace ? traceSteps(trace) : null);
          }
          steps = traces.get(turnId) ?? undefined;
        }
        const stepText = redact(steps ?? "Captured work steps are unavailable.");
        const stepOffset = read.workStepsOffset ?? 0;
        if (stepOffset > stepText.length) throw new Error(sourceText("error.agent.historyUnavailable"));
        let size = Math.min(4000, stepText.length - stepOffset);
        while (JSON.stringify(JSON.stringify(stepText.slice(stepOffset, stepOffset + size))).length > 6000)
          size = Math.floor(size / 2);
        entry.workSteps = stepText.slice(stepOffset, stepOffset + size);
        entry.workStepsOffset = stepOffset;
        entry.nextWorkStepsOffset = stepOffset + size < stepText.length ? stepOffset + size : null;
      }
      result.messages.push(entry);
      result.nextCursor = nextCursor(message.id);
      if (JSON.stringify(crewBotToolResult(result)).length > maximum) {
        if (result.messages.length > 1) {
          result.messages.pop();
          result.nextCursor = nextCursor(result.messages.at(-1)?.messageId ?? message.id);
          more = true;
          break;
        }
        // Even a single large message must be readable. Cut only after whole-value redaction.
        entry.attachmentsOmitted = entry.attachments.length;
        entry.attachments = [];
        let low = 0;
        let high = entry.text.length;
        const original = entry.text;
        while (low < high) {
          const mid = Math.ceil((low + high) / 2);
          entry.text = original.slice(0, mid);
          entry.nextOffset = offset + mid;
          if (JSON.stringify(crewBotToolResult(result)).length <= maximum) low = mid;
          else high = mid - 1;
        }
        entry.text = original.slice(0, low);
        entry.nextOffset = offset + low < text.length ? offset + low : null;
      }
    }
    if (!more) result.nextCursor = null;
    // File reads yield. Recheck reset and message existence before any content leaves the process.
    for (const entry of result.messages) {
      const checked = yield* toolStep(() =>
        store.database.readAgentHistory(agentId, threadId, { messageId: entry.messageId, limit: 1 }),
      );
      if (
        checked.resetMessageId !== page.resetMessageId ||
        checked.messages.length !== 1 ||
        JSON.stringify(checked.messages[0]?.message) !==
          JSON.stringify(page.messages.find((row) => row.message.id === entry.messageId)?.message)
      )
        throw new Error(sourceText("error.agent.historyUnavailable"));
    }
    if (JSON.stringify(crewBotToolResult(result)).length > maximum)
      throw new Error(sourceText("error.agent.historyUnavailable"));
    return result;
  }).bind(this);
}
