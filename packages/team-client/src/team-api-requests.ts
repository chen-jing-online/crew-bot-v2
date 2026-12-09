import {
  type AgentMemory,
  type AgentMemorySelectionState,
  type AttachmentSummary,
  BROWSER_SECRET_RESPONSE_PATH,
  type CancelQueuedMessageInput,
  type CrewBotDesktopApi,
  decodeChannel,
  decodeChannelMemories,
  decodeChannelMemory,
  decodeChannelPage,
  decodeChannelRoutine,
  decodeChannelRoutineRun,
  decodeChannelRoutineRuns,
  decodeChannelRoutines,
  decodeChannelSummaries,
  decodeInstalledSkills,
  type InstalledSkill,
  isAgentMemory,
  isAgentMemorySelectionState,
  isAttachmentSummary,
  isRoutine,
  isRoutineFlowCanvas,
  isRoutineFlowLink,
  isRoutineRun,
  type LocalBrowserSecretResponse,
  type PinnedMessagesSnapshot,
  type ReorderQueueInput,
  type RespondToApprovalInput,
  type RespondToBrowserTakeoverInput,
  remoteBrowserSecretResponse,
  type SetAgentMemoryInclusionInput,
  type SetMessagePinnedInput,
  type SteerQueuedMessageInput,
  type UpdateQueuedMessageInput,
} from "@crewbot/contracts/ipc";
import { guardedDecoder, guardedListDecoder } from "@crewbot/contracts/ipc-decoding";
import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@crewbot/contracts/team-api-routes";
import {
  AGENT_MEMORIES_PAGE_ROUTE,
  AGENT_MEMORIES_PAGE_SIZE,
  AGENT_MEMORY_INCLUSION_ROUTE,
  AGENT_MEMORY_SELECTION_PAGE_ROUTE,
} from "@crewbot/contracts/team-protocol/agent-memories-v1";
import { BROWSER_SECRET_VAULT_ROUTES } from "@crewbot/contracts/team-protocol/browser-secret-vault-v1";
import { CHANNEL_ROUTES } from "@crewbot/contracts/team-protocol/channels-v1";
import { CONTEXT_RESET_ROUTES } from "@crewbot/contracts/team-protocol/context-reset-v1";
import {
  decodeLiveVoiceSessionResponse,
  LIVE_VOICE_ROUTES,
  type LiveVoiceSessionResponse,
  type LiveVoiceStartRequest,
} from "@crewbot/contracts/team-protocol/live-voice-v1";
import { decodeMessagePinsResponse, MESSAGE_PINS_ROUTES } from "@crewbot/contracts/team-protocol/message-pins-v1";
import { ROUTINE_FLOWS_ROUTES } from "@crewbot/contracts/team-protocol/routine-flows-v1";
import { decodeTeamProtocolV2Json, type TeamProtocolV2Json } from "@crewbot/contracts/team-protocol/v2";
import { Effect, Schema } from "effect";
import type { RemoteFileUpload } from "./file-upload";
import {
  createOnceAgentRoutine,
  createOnceChannelRoutine,
  isOnceSchedule,
  listOnceAgentRoutines,
  listOnceChannelRoutines,
  type RoutinesOncePost,
  requireReleasedScheduleOn,
  updateAgentRoutineOnce,
  updateChannelRoutineOnce,
} from "./routines-once";

export class TeamRequestError extends Schema.TaggedError<TeamRequestError>()("TeamRequestError", {
  cause: Schema.Defect(),
}) {}

/** One request to the selected host. It rejects when the host fails or `decode` rejects the body. */
export type TeamApiRequest = <T>(
  method: string,
  path: string,
  decode: (value: unknown) => T,
  body?: TeamProtocolV2Json,
  upload?: RemoteFileUpload,
) => Promise<T>;

const teamCall = <A>(operation: () => Promise<A>) =>
  Effect.tryPromise({
    try: operation,
    catch: (cause) => new TeamRequestError({ cause }),
  });

function ignoreResponse(): void {}

function decodeAttachment(value: unknown): AttachmentSummary {
  if (!isAttachmentSummary(value)) throw new Error("The host returned an invalid attachment.");
  return value;
}

/** Sends a file as an attachment draft. The host keeps it until a message uses it or it is discarded. */
export const uploadAttachmentDraft = Effect.fn("TeamClient.uploadAttachmentDraft")(function* (
  request: TeamApiRequest,
  upload: RemoteFileUpload,
): Effect.fn.Return<AttachmentSummary, TeamRequestError> {
  const query = new URLSearchParams({ name: upload.name, mime: upload.mimeType });
  return yield* teamCall(() =>
    request("POST", `${TEAM_API_ROUTES.attachments}?${query}`, decodeAttachment, undefined, upload),
  );
});

export const discardAttachmentDraft = Effect.fn("TeamClient.discardAttachmentDraft")(function* (
  request: TeamApiRequest,
  attachmentId: string,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() => request("DELETE", TEAM_API_ROUTES.attachment(attachmentId), ignoreResponse));
});

export const interruptAgentTurn = Effect.fn("TeamClient.interruptAgentTurn")(function* (
  request: TeamApiRequest,
  agentId: string,
  turnId: string,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() => request("POST", TEAM_API_ROUTES.agent.interrupt(agentId), ignoreResponse, { turnId }));
});

export const cancelQueuedMessage = Effect.fn("TeamClient.cancelQueuedMessage")(function* (
  request: TeamApiRequest,
  { agentId, deliveryId }: CancelQueuedMessageInput,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", TEAM_API_ROUTES.agent.queueCancel(agentId), ignoreResponse, { deliveryId }),
  );
});

export const steerQueuedMessage = Effect.fn("TeamClient.steerQueuedMessage")(function* (
  request: TeamApiRequest,
  { agentId, deliveryId, expectedTurnId }: SteerQueuedMessageInput,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", TEAM_API_ROUTES.agent.queueSteer(agentId), ignoreResponse, { deliveryId, expectedTurnId }),
  );
});

export const updateQueuedMessage = Effect.fn("TeamClient.updateQueuedMessage")(function* (
  request: TeamApiRequest,
  { agentId, ...update }: UpdateQueuedMessageInput,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() => request("POST", TEAM_API_ROUTES.agent.queueUpdate(agentId), ignoreResponse, update));
});

export const reorderQueue = Effect.fn("TeamClient.reorderQueue")(function* (
  request: TeamApiRequest,
  { agentId, deliveryIds }: ReorderQueueInput,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", TEAM_API_ROUTES.agent.queueReorder(agentId), ignoreResponse, { deliveryIds }),
  );
});

/** Starts a new chat with the agent. Send it only to a host that serves `context-reset-v1`. */
export const clearAgentContext = Effect.fn("TeamClient.clearAgentContext")(function* (
  request: TeamApiRequest,
  agentId: string,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() => request("POST", CONTEXT_RESET_ROUTES.clear, ignoreResponse, { agentId }));
});

/**
 * Starts GPT live voice in the chat of `agentId` with the WebRTC offer of the client's peer, and
 * answers the session id and the answer of OpenAI. Send it only to a host that serves `live-voice-v1`.
 */
export const startLiveVoice = Effect.fn("TeamClient.startLiveVoice")(function* (
  request: TeamApiRequest,
  input: LiveVoiceStartRequest,
): Effect.fn.Return<LiveVoiceSessionResponse, TeamRequestError> {
  return yield* teamCall(() => request("POST", LIVE_VOICE_ROUTES.start, decodeLiveVoiceSessionResponse, { ...input }));
});

/** Ends a GPT live voice session. The host then sends its `live-voice` end event. */
export const stopLiveVoice = Effect.fn("TeamClient.stopLiveVoice")(function* (
  request: TeamApiRequest,
  sessionId: string,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() => request("POST", LIVE_VOICE_ROUTES.stop, ignoreResponse, { sessionId }));
});

/** The pinned messages of all chats of an agent, the newest pin first. Send it only to a host with `message-pins-v1`. */
export const listMessagePins = Effect.fn("TeamClient.listMessagePins")(function* (
  request: TeamApiRequest,
  agentId: string,
): Effect.fn.Return<PinnedMessagesSnapshot, TeamRequestError> {
  return yield* teamCall(() => request("POST", MESSAGE_PINS_ROUTES.list, decodeMessagePinsResponse, { agentId }));
});

export const setMessagePinned = Effect.fn("TeamClient.setMessagePinned")(function* (
  request: TeamApiRequest,
  { agentId, taskId, messageId, pinned }: SetMessagePinnedInput,
): Effect.fn.Return<PinnedMessagesSnapshot, TeamRequestError> {
  return yield* teamCall(() =>
    request("POST", MESSAGE_PINS_ROUTES.set, decodeMessagePinsResponse, {
      agentId,
      taskId: taskId ?? null,
      messageId,
      pinned,
    }),
  );
});

/** The agent's skills that a message can tag. Send it only to a host that serves `installed-skills`. */
export const listInstalledSkills = Effect.fn("TeamClient.listInstalledSkills")(function* (
  request: TeamApiRequest,
  agentId: string,
): Effect.fn.Return<InstalledSkill[], TeamRequestError> {
  return yield* teamCall(() => request("GET", TEAM_API_ROUTES.agent.skills(agentId), decodeInstalledSkills));
});

export const deleteAgent = Effect.fn("TeamClient.deleteAgent")(function* (
  request: TeamApiRequest,
  agentId: string,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() => request("DELETE", TEAM_API_ROUTES.agent.one(agentId), ignoreResponse));
});

export const respondToApproval = Effect.fn("TeamClient.respondToApproval")(function* (
  request: TeamApiRequest,
  input: RespondToApprovalInput,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() => request("POST", TEAM_API_ROUTES.respond.approval, ignoreResponse, { ...input }));
});

export const respondToBrowserTakeover = Effect.fn("TeamClient.respondToBrowserTakeover")(function* (
  request: TeamApiRequest,
  input: RespondToBrowserTakeoverInput,
): Effect.fn.Return<void, TeamRequestError> {
  return yield* teamCall(() => request("POST", TEAM_API_ROUTES.respond.browserTakeover, ignoreResponse, { ...input }));
});

export const respondToBrowserSecret = Effect.fn("TeamClient.respondToBrowserSecret")(function* (
  request: TeamApiRequest,
  input: LocalBrowserSecretResponse,
): Effect.fn.Return<void, TeamRequestError> {
  // The released route carries only the released fields. A save goes on `browser-secret-vault-v1`, which
  // the caller offers only to an owner or admin of a host that serves it.
  const path =
    input.decision === "submit" && input.saveToVault
      ? BROWSER_SECRET_VAULT_ROUTES.respond
      : BROWSER_SECRET_RESPONSE_PATH;
  return yield* teamCall(() => request("POST", path, ignoreResponse, { ...remoteBrowserSecretResponse(input) }));
});

/** The channel calls of the desktop IPC surface, which a remote desktop sends to the host the same way. */
export type TeamChannelsApi = Pick<
  CrewBotDesktopApi["agent"],
  | "listChannels"
  | "readChannel"
  | "channelCommand"
  | "listChannelMemories"
  | "createChannelMemory"
  | "updateChannelMemory"
  | "deleteChannelMemory"
  | "clearChannelMemories"
  | "listChannelRoutines"
  | "createChannelRoutine"
  | "updateChannelRoutine"
  | "deleteChannelRoutine"
  | "testChannelRoutine"
  | "listChannelRoutineRuns"
>;

/**
 * A host with channel-picture-v1 names a channel image by its `crewbot-avatar:` URL, which a browser
 * cannot open. Without it, the channel shows its icon or its member faces.
 */
function withoutHostImage<T extends { imageUrl?: string | null }>(channel: T): T {
  return channel.imageUrl ? { ...channel, imageUrl: null } : channel;
}

/**
 * Every channel route is a POST with the channel in the body, except the list. With `once`, for a host
 * with `routines-once-v1`, the routine list adds the `once` routines and every routine update goes to
 * its routes. With `keepHostImage`, a channel keeps the host's image URL, for a caller that reads the
 * image through the `channel-picture-v1` image route.
 */
export function teamChannelsApi(
  request: TeamApiRequest,
  once: () => boolean = () => false,
  keepHostImage = false,
): TeamChannelsApi {
  const image = <T extends { imageUrl?: string | null }>(channel: T): T =>
    keepHostImage ? channel : withoutHostImage(channel);
  const post = <T>(path: string, decode: (value: unknown) => T, body: unknown) =>
    request("POST", path, decode, decodeTeamProtocolV2Json(body));
  const send: RoutinesOncePost = (path, decode, body) => request("POST", path, decode, body);
  return {
    listChannels: async () => (await request("GET", CHANNEL_ROUTES.list, decodeChannelSummaries)).map(image),
    readChannel: async (input) => {
      const page = await post(CHANNEL_ROUTES.read, decodeChannelPage, input);
      return { ...page, channel: image(page.channel) };
    },
    channelCommand: async (command) => image(await post(CHANNEL_ROUTES.command, decodeChannel, command)),
    listChannelMemories: (channelId) => post(CHANNEL_ROUTES.memories, decodeChannelMemories, { channelId }),
    createChannelMemory: (input) => post(CHANNEL_ROUTES.memoryCreate, decodeChannelMemory, input),
    updateChannelMemory: (input) => post(CHANNEL_ROUTES.memoryUpdate, decodeChannelMemory, input),
    deleteChannelMemory: (input) => post(CHANNEL_ROUTES.memoryDelete, ignoreResponse, input),
    clearChannelMemories: (channelId) => post(CHANNEL_ROUTES.memoryClear, ignoreResponse, { channelId }),
    listChannelRoutines: async (channelId) => {
      const routines = post(CHANNEL_ROUTES.routines, decodeChannelRoutines, { channelId });
      if (!once()) return routines;
      const [released, onceRoutines] = await Promise.all([routines, listOnceChannelRoutines(send, channelId)]);
      return [...released, ...onceRoutines];
    },
    createChannelRoutine: (input) => {
      if (isOnceSchedule(input.schedule)) {
        requireReleasedScheduleOn(input.schedule, once());
        return createOnceChannelRoutine(send, input);
      }
      return post(CHANNEL_ROUTES.routineCreate, decodeChannelRoutine, input);
    },
    updateChannelRoutine: (input) => {
      if (once()) return updateChannelRoutineOnce(send, input);
      requireReleasedScheduleOn(input.schedule, false);
      return post(CHANNEL_ROUTES.routineUpdate, decodeChannelRoutine, input);
    },
    deleteChannelRoutine: (input) => post(CHANNEL_ROUTES.routineDelete, ignoreResponse, input),
    testChannelRoutine: (input) => post(CHANNEL_ROUTES.routineTest, decodeChannelRoutineRun, input),
    listChannelRoutineRuns: (input) => post(CHANNEL_ROUTES.routineRuns, decodeChannelRoutineRuns, input),
  };
}

const decodeRoutine = guardedDecoder(isRoutine, "routine");
const decodeRoutineRun = guardedDecoder(isRoutineRun, "routine run");
const decodeRoutines = guardedListDecoder(isRoutine, "routine list");
const decodeRoutineRuns = guardedListDecoder(isRoutineRun, "routine run list");

/** The agent routine calls of the desktop IPC surface, which a remote desktop sends to the host the same way. */
export type TeamAgentRoutinesApi = Pick<
  CrewBotDesktopApi["agent"],
  "listRoutines" | "createRoutine" | "updateRoutine" | "deleteRoutine" | "testRoutine" | "listRoutineRuns"
>;

export function teamAgentRoutinesApi(request: TeamApiRequest, once: () => boolean = () => false): TeamAgentRoutinesApi {
  const send: RoutinesOncePost = (path, decode, body) => request("POST", path, decode, body);
  return {
    listRoutines: async (agentId) => {
      const routines = request("GET", TEAM_API_ROUTES.agent.routines(agentId), decodeRoutines);
      const onceRoutines = once() ? listOnceAgentRoutines(send, agentId) : Promise.resolve([]);
      const [released, extra] = await Promise.all([routines, onceRoutines]);
      return [...released, ...extra];
    },
    createRoutine: async ({ runIn: _runIn, ...input }) => {
      if (isOnceSchedule(input.schedule)) {
        requireReleasedScheduleOn(input.schedule, once());
        return createOnceAgentRoutine(send, input);
      }
      return request(
        "POST",
        TEAM_API_ROUTES.agent.routines(input.agentId),
        decodeRoutine,
        decodeTeamProtocolV2Json(input),
      );
    },
    updateRoutine: async ({ runIn: _runIn, ...input }) => {
      if (once()) return updateAgentRoutineOnce(send, input);
      requireReleasedScheduleOn(input.schedule, false);
      return request(
        "PATCH",
        TEAM_API_ROUTES.agent.routine(input.agentId, input.routineId),
        decodeRoutine,
        decodeTeamProtocolV2Json(input),
      );
    },
    deleteRoutine: ({ agentId, routineId }) =>
      request("DELETE", TEAM_API_ROUTES.agent.routine(agentId, routineId), ignoreResponse),
    testRoutine: ({ agentId, routineId }) =>
      request("POST", TEAM_API_ROUTES.agent.routineTest(agentId, routineId), decodeRoutineRun),
    listRoutineRuns: ({ agentId, routineId, limit }) =>
      request("GET", `${TEAM_API_ROUTES.agent.routineRuns(agentId, routineId)}?limit=${limit}`, decodeRoutineRuns),
  };
}

/** The routine canvas calls of the desktop IPC surface. Send them only to a host that serves `routine-flows-v1`. */
export type TeamRoutineFlowsApi = CrewBotDesktopApi["routineFlows"];

const decodeRoutineFlowCanvas = guardedDecoder(isRoutineFlowCanvas, "routine flow canvas");
const decodeRoutineFlowLink = guardedDecoder(isRoutineFlowLink, "routine flow link");

/** Every routine flow route is a POST with its input in the body. */
export function teamRoutineFlowsApi(request: TeamApiRequest): TeamRoutineFlowsApi {
  const post = <T>(path: string, decode: (value: unknown) => T, body: unknown) =>
    request("POST", path, decode, decodeTeamProtocolV2Json(body));
  return {
    canvas: (agentId) => post(ROUTINE_FLOWS_ROUTES.canvas, decodeRoutineFlowCanvas, { agentId }),
    savePosition: (input) => post(ROUTINE_FLOWS_ROUTES.savePosition, ignoreResponse, input),
    removePosition: (input) => post(ROUTINE_FLOWS_ROUTES.removePosition, ignoreResponse, input),
    connect: (input) => post(ROUTINE_FLOWS_ROUTES.connect, decodeRoutineFlowLink, input),
    disconnect: (input) => post(ROUTINE_FLOWS_ROUTES.disconnect, ignoreResponse, input),
    updateLink: (input) => post(ROUTINE_FLOWS_ROUTES.updateLink, decodeRoutineFlowLink, input),
  };
}
/** An Effect request lets the desktop reuse its managed request lifetime. */
export type AgentMemoriesRequest<E> = <T>(
  method: string,
  path: string,
  decode: (value: unknown) => T,
  body?: TeamProtocolV2Json,
) => Effect.Effect<T, E>;

/** Old hosts keep their full-list route; new hosts send bounded pages in stable id order. */
export const readAgentMemories = Effect.fn("TeamClient.readAgentMemories")(function* <E>(
  request: AgentMemoriesRequest<E>,
  agentId: string,
  paged: boolean,
): Effect.fn.Return<AgentMemory[], E> {
  function decodeMemories(value: unknown): AgentMemory[] {
    if (!Array.isArray(value) || !value.every(isAgentMemory) || value.some((memory) => memory.agentId !== agentId))
      throw new Error("The host returned invalid memories.");
    return value;
  }
  if (!paged) return yield* request("GET", TEAM_API_ROUTES.agent.memories(agentId), decodeMemories);
  const memories: AgentMemory[] = [];
  let after: string | null = null;
  do {
    const page: { memories: AgentMemory[]; nextCursor: string | null } = yield* request(
      "POST",
      AGENT_MEMORIES_PAGE_ROUTE,
      (value) => {
        if (!isDynamicRecord(value) || !(value.nextCursor === null || isString(value.nextCursor)))
          throw new Error("The host returned an invalid memory page.");
        const entries = decodeMemories(value.memories);
        if (
          entries.length > AGENT_MEMORIES_PAGE_SIZE ||
          entries.some((entry, index) => {
            const previous = index === 0 ? after : entries[index - 1]?.id;
            return previous !== null && previous !== undefined && entry.id <= previous;
          }) ||
          (value.nextCursor !== null && (entries.length === 0 || value.nextCursor !== entries.at(-1)?.id))
        )
          throw new Error("The host returned an invalid memory cursor.");
        return { memories: entries, nextCursor: value.nextCursor };
      },
      { agentId, after },
    );
    memories.push(...page.memories);
    after = page.nextCursor;
  } while (after !== null);
  // Match the local store's updated_at DESC, memory_id order after collecting stable pages.
  return memories.sort((left, right) =>
    left.updatedAt !== right.updatedAt
      ? left.updatedAt > right.updatedAt
        ? -1
        : 1
      : left.id < right.id
        ? -1
        : left.id > right.id
          ? 1
          : 0,
  );
});

/** Selection pages name their owner and use strictly increasing memory IDs. */
export const readAgentMemorySelection = Effect.fn("TeamClient.readAgentMemorySelection")(function* <E>(
  request: AgentMemoriesRequest<E>,
  agentId: string,
  supported: boolean,
): Effect.fn.Return<AgentMemorySelectionState | null, E> {
  if (!supported) return null;
  const state: AgentMemorySelectionState = { selections: [], usedBytes: 0, budgetBytes: 8192 };
  let after: string | null = null;
  do {
    const page: AgentMemorySelectionState & { nextCursor: string | null } = yield* request(
      "POST",
      AGENT_MEMORY_SELECTION_PAGE_ROUTE,
      (value) => {
        if (
          !isDynamicRecord(value) ||
          value.agentId !== agentId ||
          !isAgentMemorySelectionState(value) ||
          !(value.nextCursor === null || isString(value.nextCursor))
        )
          throw new Error("The host returned invalid memory selection.");
        const entries = value.selections;
        if (
          entries.length > AGENT_MEMORIES_PAGE_SIZE ||
          entries.some((entry, index) => {
            const previous = index === 0 ? after : entries[index - 1]?.memoryId;
            return previous !== null && previous !== undefined && entry.memoryId <= previous;
          }) ||
          (value.nextCursor !== null && (entries.length === 0 || value.nextCursor !== entries.at(-1)?.memoryId))
        )
          throw new Error("The host returned an invalid selection cursor.");
        return {
          selections: entries,
          usedBytes: value.usedBytes,
          budgetBytes: value.budgetBytes,
          nextCursor: value.nextCursor,
        };
      },
      { agentId, after },
    );
    state.selections.push(...page.selections);
    state.usedBytes = page.usedBytes;
    state.budgetBytes = page.budgetBytes;
    after = page.nextCursor;
  } while (after !== null);
  return state;
});

export const setAgentMemoryInclusion = Effect.fn("TeamClient.setAgentMemoryInclusion")(function* <E>(
  request: AgentMemoriesRequest<E>,
  input: SetAgentMemoryInclusionInput,
): Effect.fn.Return<AgentMemorySelectionState, E> {
  yield* request("POST", AGENT_MEMORY_INCLUSION_ROUTE, ignoreResponse, {
    agentId: input.agentId,
    changes: input.changes.map(({ memoryId, inclusion, expectedRevision }) => ({
      memoryId,
      inclusion,
      expectedRevision,
    })),
  });
  const state = yield* readAgentMemorySelection(request, input.agentId, true);
  if (state === null) throw new Error("The host returned no memory selection.");
  return state;
});
