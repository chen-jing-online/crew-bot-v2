import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AgentSummary,
  type ConversationWithReadState,
  defaultProviderModel,
  type QueuedMessageReceipt,
  type SendMessageInput,
} from "@crewbot/contracts/ipc";
import {
  KNOWLEDGE_MAX_FILE_BYTES,
  type KnowledgeCitation,
  type OnnxModelPreset,
  type OnnxRuntimeStatus,
} from "@crewbot/contracts/knowledge";
import type { KbBuildProgressEvent } from "@crewbot/contracts/knowledge-builder";
import { type DynamicRecord, isDynamicRecord } from "@crewbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@crewbot/contracts/team-api-routes";
import { TEAM_CURRENT_CAPABILITIES } from "@crewbot/contracts/team-protocol/current";
import {
  KNOWLEDGE_BUILDER_CAPABILITY,
  KNOWLEDGE_CAPABILITY,
  KNOWLEDGE_CODECS,
  KNOWLEDGE_ROUTES,
  knowledgeDocumentBlobPath,
} from "@crewbot/contracts/team-protocol/knowledge-v1";
import {
  TEAM_APP_VERSION_HEADER,
  TEAM_CAPABILITIES_HEADER,
  TEAM_PROTOCOL_VERSION_HEADER,
} from "@crewbot/contracts/team-protocol/v1";
import { TEAM_PROTOCOL_V9 } from "@crewbot/contracts/team-protocol/v9";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import type { KbBuilderLlmDriver } from "../../backend/knowledge/kb-builder-session";
import { KnowledgeError, type StatfsFn } from "../../backend/knowledge/kb-cas";
import { KbDatabase } from "../../backend/knowledge/kb-db";
import type {
  KnowledgeHostEnvelopeLike,
  KnowledgeHostFactory,
  KnowledgeHostHandle,
} from "../../backend/knowledge/knowledge-host-supervisor";
import { KnowledgeService } from "../knowledge-service";
import { TeamApiServer } from "../team-api-server";
import { TeamStore } from "../team-store";
import type { TeamApiAgents, TeamApiBrowser, TeamApiMailbox } from "./dependencies";

const TEST_PASSWORD = "kb-team-api-test-password";

const FAKE_PRESETS: OnnxModelPreset[] = [
  {
    id: "bge-small-zh-v1.5",
    name: "BGE Small ZH v1.5",
    repoId: "Xenova/bge-small-zh-v1.5",
    modelscopeRepoId: "BAAI/bge-small-zh-v1.5",
    dim: 512,
    maxTokens: 512,
    approxSizeMb: 95,
    license: "MIT",
    recommended: true,
    pooling: "cls",
    queryPrefix: "为这个句子生成表示以用于检索相关文章：",
    passagePrefix: "",
    languages: ["zh", "en"],
    description: "Compact Chinese/English retrieval model.",
    installed: false,
  },
];

function createFakeKnowledgeHost(): KnowledgeHostHandle {
  const messageListeners = new Set<(message: unknown) => void>();
  const exitListeners = new Set<(code: number) => void>();
  let downloadedModels: string[] = [];

  const emit = (message: unknown) => {
    for (const listener of messageListeners) listener(message);
  };

  const statusSnapshot = (): OnnxRuntimeStatus => ({
    runtimeInstalled: true,
    runtimeVersion: "1.20.0",
    activeModelId: downloadedModels[0] ?? "bge-small-zh-v1.5",
    downloadedModelIds: [...downloadedModels],
    downloadingModelId: null,
    presets: FAKE_PRESETS.map((preset) => ({
      ...preset,
      installed: downloadedModels.includes(preset.id),
    })),
  });

  return {
    postMessage(envelope: KnowledgeHostEnvelopeLike) {
      const { id, command } = envelope;
      switch (command.type) {
        case "init":
        case "maintain":
        case "shutdown":
        case "cancel-onnx-download":
          emit({ type: "response", id, ok: true, result: { ok: true } });
          return;
        case "index-document":
          emit({
            type: "response",
            id,
            ok: true,
            result: {
              docId: command.docId,
              kbId: "kb-stub",
              status: "ready",
              chunkCount: 1,
              totalPages: 1,
              noTextPages: 0,
              errorMessage: null,
            },
          });
          return;
        case "resume-pending":
          emit({ type: "response", id, ok: true, result: { resumedCount: 0, docIds: [] } });
          return;
        case "reindex-all":
          emit({ type: "response", id, ok: true, result: { queuedCount: 1, docIds: ["doc-1"] } });
          return;
        case "search":
          emit({ type: "response", id, ok: true, result: [] });
          return;
        case "test-search":
          emit({
            type: "response",
            id,
            ok: true,
            result: {
              query: command.query,
              hits: [],
              usedVector: false,
              usedRerank: false,
              rerankFallbackWarning: null,
              latencyMs: 2,
            },
          });
          return;
        case "test-embedding":
          emit({
            type: "response",
            id,
            ok: true,
            result: { ok: true, backend: "local_onnx", model: "bge-small-zh-v1.5", dim: 512, latencyMs: 4 },
          });
          return;
        case "list-onnx-presets":
          emit({
            type: "response",
            id,
            ok: true,
            result: FAKE_PRESETS.map((preset) => ({
              ...preset,
              installed: downloadedModels.includes(preset.id),
            })),
          });
          return;
        case "onnx-status":
          emit({ type: "response", id, ok: true, result: statusSnapshot() });
          return;
        case "download-onnx-model":
          if (!downloadedModels.includes(command.modelId)) downloadedModels = [...downloadedModels, command.modelId];
          emit({ type: "response", id, ok: true, result: statusSnapshot() });
          return;
        case "delete-onnx-model":
          downloadedModels = downloadedModels.filter((entry) => entry !== command.modelId);
          emit({ type: "response", id, ok: true, result: { ok: true } });
          return;
      }
    },
    onMessage(listener) {
      messageListeners.add(listener);
    },
    onExit(listener) {
      exitListeners.add(listener);
    },
    kill() {
      for (const listener of exitListeners) listener(0);
    },
  };
}

function unimplemented(name: string): never {
  throw new Error(`Unexpected test stub call: ${name}`);
}

function assertJsonObject(value: unknown): DynamicRecord {
  if (!isDynamicRecord(value)) throw new Error("Expected JSON object response.");
  return value;
}

function assertJsonArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("Expected JSON array response.");
  return value;
}

async function expectJsonObject(response: Response): Promise<DynamicRecord> {
  return assertJsonObject(await response.json());
}

async function expectJsonArray(response: Response): Promise<unknown[]> {
  return assertJsonArray(await response.json());
}

function expectStringField(obj: DynamicRecord, key: string): string {
  const value = obj[key];
  if (typeof value !== "string") throw new Error(`Expected string field "${key}".`);
  return value;
}

function createStubAgents(options: {
  agents: AgentSummary[];
  citations: KnowledgeCitation[];
  recordedSends: SendMessageInput[];
}): TeamApiAgents {
  return {
    preferredProvider: () => "codex",
    newAgentProvider: () => "codex",
    getStatus: () => unimplemented("getStatus"),
    getRuntimeSnapshot: () => unimplemented("getRuntimeSnapshot"),
    getUsage: () => unimplemented("getUsage"),
    getAnalytics: () => unimplemented("getAnalytics"),
    getHostAnalytics: () => unimplemented("getHostAnalytics"),
    listModels: () => [],
    listAgents: () => options.agents,
    sidebarChatIds: () => new Set(options.agents.map((a) => a.id)),
    listConversationReads: () => ({}),
    generateProfile: () => unimplemented("generateProfile"),
    askSideQuestion: () => unimplemented("askSideQuestion"),
    saveSkillSuggestion: () => unimplemented("saveSkillSuggestion"),
    saveProfile: () => unimplemented("saveProfile"),
    createAgent: () => unimplemented("createAgent"),
    committedAgentDuplication: () => null,
    duplicateAgent: () => unimplemented("duplicateAgent"),
    commitAgentDuplication: () => unimplemented("commitAgentDuplication"),
    updateAgent: () => unimplemented("updateAgent"),
    deleteAgent: () => unimplemented("deleteAgent"),
    getMemorySelection: () => unimplemented("getMemorySelection"),
    setMemoryInclusion: () => unimplemented("setMemoryInclusion"),
    listMemories: () => [],
    createMemory: () => unimplemented("createMemory"),
    updateMemory: () => unimplemented("updateMemory"),
    deleteMemory: () => unimplemented("deleteMemory"),
    clearMemories: () => unimplemented("clearMemories"),
    listRoutines: () => [],
    createRoutine: () => unimplemented("createRoutine"),
    updateRoutine: () => unimplemented("updateRoutine"),
    deleteRoutine: () => unimplemented("deleteRoutine"),
    testRoutine: () => unimplemented("testRoutine"),
    listRoutineRuns: () => [],
    listChannelMemories: () => [],
    createChannelMemory: () => unimplemented("createChannelMemory"),
    updateChannelMemory: () => unimplemented("updateChannelMemory"),
    deleteChannelMemory: () => unimplemented("deleteChannelMemory"),
    clearChannelMemories: () => unimplemented("clearChannelMemories"),
    listChannelRoutines: () => [],
    createChannelRoutine: () => unimplemented("createChannelRoutine"),
    updateChannelRoutine: () => unimplemented("updateChannelRoutine"),
    deleteChannelRoutine: () => unimplemented("deleteChannelRoutine"),
    testChannelRoutine: () => unimplemented("testChannelRoutine"),
    listChannelRoutineRuns: () => [],
    setAvatar: () => unimplemented("setAvatar"),
    resolveAvatar: () => unimplemented("resolveAvatar"),
    readConversation: () => unimplemented("readConversation"),
    readConversationFor: (agentId) =>
      Effect.succeed<ConversationWithReadState>({
        agentId,
        threadId: `thread-${agentId}`,
        activeTurnId: null,
        revision: 1,
        messages: [
          {
            id: "msg-cited-1",
            turnId: "turn-1",
            author: "assistant",
            source: "assistant",
            text: "报销单须在30日内提交 [cite:chunk-valid-1]。",
            status: "completed",
            createdAt: "2026-01-01T00:00:00.000Z",
            citations: options.citations,
          },
        ],
        readState: {
          unreadCount: 0,
          firstUnreadMessageId: null,
          throughMessageId: null,
        },
      }),
    readConversationPageFor: () => unimplemented("readConversationPageFor"),
    searchConversationMessages: () => unimplemented("searchConversationMessages"),
    searchConversationFiles: () => unimplemented("searchConversationFiles"),
    markConversationRead: () => unimplemented("markConversationRead"),
    markConversationUnread: () => unimplemented("markConversationUnread"),
    prepareImportedAttachments: () => unimplemented("prepareImportedAttachments"),
    discardDraftAttachment: () => unimplemented("discardDraftAttachment"),
    resolveSharedFile: () => unimplemented("resolveSharedFile"),
    resolveWorkspaceFile: () => unimplemented("resolveWorkspaceFile"),
    resolveLocalWorkspaceFile: () => unimplemented("resolveLocalWorkspaceFile"),
    listWorkspaceDirectory: () => unimplemented("listWorkspaceDirectory"),
    sendMessage: (input) => {
      options.recordedSends.push(input);
      return Effect.succeed<QueuedMessageReceipt>({
        messageId: `msg-${options.recordedSends.length}`,
        deliveries: [
          {
            id: `del-${options.recordedSends.length}`,
            recipientAgentId: input.agentId,
            status: "queued",
            position: 1,
          },
        ],
      });
    },
    listQueue: () => unimplemented("listQueue"),
    acknowledgeFailedTurn: () => unimplemented("acknowledgeFailedTurn"),
    setMessageReaction: () => unimplemented("setMessageReaction"),
    deleteConversationMessage: () => unimplemented("deleteConversationMessage"),
    listPinnedMessages: () => unimplemented("listPinnedMessages"),
    setMessagePinned: () => unimplemented("setMessagePinned"),
    cancelQueuedMessage: () => unimplemented("cancelQueuedMessage"),
    listWaits: () => unimplemented("listWaits"),
    cancelWait: () => unimplemented("cancelWait"),
    steerQueuedMessage: () => unimplemented("steerQueuedMessage"),
    updateQueuedMessage: () => unimplemented("updateQueuedMessage"),
    editQueuedMessage: () => unimplemented("editQueuedMessage"),
    reorderQueue: () => unimplemented("reorderQueue"),
    interrupt: () => unimplemented("interrupt"),
    clearAgentContext: () => unimplemented("clearAgentContext"),
    deleteAgentHistory: () => unimplemented("deleteAgentHistory"),
    clearChannelContext: () => unimplemented("clearChannelContext"),
    compactChannelContext: () => unimplemented("compactChannelContext"),
    deleteChannelHistory: () => unimplemented("deleteChannelHistory"),
    compactAgentContext: () => unimplemented("compactAgentContext"),
    agentIdForRequest: () => undefined,
    respondToPrompt: () => unimplemented("respondToPrompt"),
    respondToApproval: () => unimplemented("respondToApproval"),
    respondToBrowserSecret: () => unimplemented("respondToBrowserSecret"),
    respondToBrowserTakeover: () => unimplemented("respondToBrowserTakeover"),
    on: () => undefined,
    off: () => undefined,
  };
}

function createStubBrowser(): TeamApiBrowser {
  return {
    listTabs: () => [],
    getControlState: () => ({ sessions: [] }),
    open: () => unimplemented("browser.open"),
    activate: () => unimplemented("browser.activate"),
    navigate: () => unimplemented("browser.navigate"),
    reload: () => unimplemented("browser.reload"),
    close: () => unimplemented("browser.close"),
    capturePreview: () => unimplemented("browser.capturePreview"),
    setVisible: () => unimplemented("browser.setVisible"),
    getDisplayState: () => ({ tabs: [], activeTabId: null }),
    loadUrl: () => unimplemented("browser.loadUrl"),
    isPrivate: () => false,
    takeUserControl: () => unimplemented("browser.takeUserControl"),
    releaseUserControl: () => unimplemented("browser.releaseUserControl"),
    releaseUserControlHeldBy: () => undefined,
    startTeach: () => unimplemented("browser.startTeach"),
    stopTeach: () => unimplemented("browser.stopTeach"),
    stop: () => unimplemented("browser.stop"),
    importSignIn: () => unimplemented("browser.importSignIn"),
    startView: () => unimplemented("browser.startView"),
    dispatchViewInput: () => unimplemented("browser.dispatchViewInput"),
    copyViewSelection: () => unimplemented("browser.copyViewSelection"),
  };
}

const STUB_MAILBOX: TeamApiMailbox = {
  resolveAttachment: () => Effect.succeed(null),
};

describe("Team API knowledge-v1 routes, binary upload/blob streaming, AuthZ, and citation/selectedKbIds bridge", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function setupServer(options?: {
    statfsFn?: StatfsFn;
    builderLlm?: KbBuilderLlmDriver;
    hostFactory?: KnowledgeHostFactory;
    onBuildProgress?: (event: KbBuildProgressEvent) => void;
    omitKnowledge?: boolean;
  }) {
    const dir = await mkdtemp(join(tmpdir(), "crewbot-kb-api-"));
    const store = new TeamStore(join(dir, "team.json"));
    await Effect.runPromise(store.initialize());
    await Effect.runPromise(store.configure("KB Test Host", "owner", TEST_PASSWORD));
    const ownerSignIn = await Effect.runPromise(store.login("owner", TEST_PASSWORD));
    const invite = await Effect.runPromise(store.createInvite("member", undefined, { permanent: true }));
    const memberJoined = await Effect.runPromise(store.acceptInvite(invite.token, "alice", TEST_PASSWORD));

    const knowledge = options?.omitKnowledge
      ? undefined
      : new KnowledgeService({
          userDataPath: dir,
          sharedRoot: join(dir, "shared"),
          resolveAgentWorkspace: () => null,
          hostFactory: options?.hostFactory ?? createFakeKnowledgeHost,
          ...(options?.statfsFn ? { statfsFn: options.statfsFn } : {}),
          ...(options?.builderLlm ? { builderLlm: options.builderLlm } : {}),
          ...(options?.onBuildProgress ? { onBuildProgress: options.onBuildProgress } : {}),
        });

    const visibleAgent: AgentSummary = {
      id: "agent-visible",
      name: "Analyst",
      title: "Analyst",
      description: "Visible agent",
      notifications: true,
      provider: "codex",
      model: defaultProviderModel("codex"),
      reasoningEffort: "medium",
      workspacePath: join(dir, "ws-visible"),
      threadId: "thread-agent-visible",
      preview: "",
      updatedAt: "2026-01-01T00:00:00.000Z",
      avatarSeed: "seed-1",
      avatarHue: 185,
      avatarUrl: null,
    };
    const hiddenAgent: AgentSummary = {
      ...visibleAgent,
      id: "agent-hidden",
      name: "HiddenBot",
      threadId: "thread-agent-hidden",
      workspacePath: join(dir, "ws-hidden"),
    };

    const citations: KnowledgeCitation[] = [
      {
        index: 1,
        chunkId: "chunk-valid-1",
        kbId: "kb-1",
        kbName: "财务库",
        docId: "doc-1",
        docTitle: "报销制度.pdf",
        pageStart: 3,
        pageEnd: 3,
        headingPath: "差旅 > 报销",
        snippet: "报销单须在30日内提交。",
      },
    ];
    const recordedSends: SendMessageInput[] = [];

    const server = new TeamApiServer({
      appVersion: "1.0.0-test",
      store,
      agents: createStubAgents({ agents: [visibleAgent, hiddenAgent], citations, recordedSends }),
      mailbox: STUB_MAILBOX,
      browser: createStubBrowser(),
      knowledge,
      agentAccess: {
        copyAgent: () => Effect.void,
        get: () => ({
          revision: 1,
          everyone: {
            "agent-visible": "chat",
            "agent-hidden": "none",
          },
          roles: [],
        }),
        levels: () => ({
          revision: 1,
          everyone: {
            "agent-visible": "chat",
            "agent-hidden": "none",
          },
          roles: [],
        }),
        set: () => unimplemented("agentAccess.set"),
        subscribe: () => () => undefined,
      },
    });
    const port = await Effect.runPromise(server.start());
    const baseUrl = `http://127.0.0.1:${port}`;

    cleanups.push(async () => {
      await Effect.runPromise(server.stop());
      if (knowledge) await knowledge.close();
      await rm(dir, { recursive: true, force: true });
    });

    const headersFor = (token: string, capabilities: readonly string[] = TEAM_CURRENT_CAPABILITIES) => ({
      authorization: `Bearer ${token}`,
      [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V9),
      [TEAM_APP_VERSION_HEADER]: "1.0.0-test",
      [TEAM_CAPABILITIES_HEADER]: capabilities.join(","),
    });

    const postJson = async (
      path: string,
      token: string,
      body: unknown,
      capabilities: readonly string[] = TEAM_CURRENT_CAPABILITIES,
    ) =>
      fetch(`${baseUrl}${path}`, {
        method: "POST",
        headers: { ...headersFor(token, capabilities), "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    return {
      dir,
      baseUrl,
      ownerToken: ownerSignIn.sessionToken,
      memberToken: memberJoined.sessionToken,
      knowledge,
      recordedSends,
      citations,
      headersFor,
      postJson,
    };
  }

  it("advertises knowledge-v1 and supports JSON CRUD, binary upload, streamed blob download, ONNX, engine, and ACL routes", async () => {
    const { baseUrl, ownerToken, headersFor, postJson } = await setupServer();

    const protoResp = await fetch(`${baseUrl}${TEAM_API_ROUTES.compatibility}`, { headers: headersFor(ownerToken) });
    expect(protoResp.status).toBe(200);
    const proto = await expectJsonObject(protoResp);
    expect(proto.capabilities).toContain(KNOWLEDGE_CAPABILITY);

    // 1. Create / update / list KB
    const createdResp = await postJson(KNOWLEDGE_ROUTES.createBase, ownerToken, {
      name: "研发规范",
      description: "代码评审与发布规范",
      defaultOpen: true,
    });
    expect(createdResp.status).toBe(200);
    const kb = await expectJsonObject(createdResp);
    const kbId = expectStringField(kb, "id");
    expect(kb.name).toBe("研发规范");
    expect(kb.defaultOpen).toBe(true);

    const updatedResp = await postJson(KNOWLEDGE_ROUTES.updateBase, ownerToken, {
      kbId,
      description: "更新后的规范描述",
    });
    expect(updatedResp.status).toBe(200);

    const listBasesResp = await postJson(KNOWLEDGE_ROUTES.listBases, ownerToken, {});
    expect(listBasesResp.status).toBe(200);
    expect(await expectJsonArray(listBasesResp)).toHaveLength(1);

    // 2. Folder & note CRUD + preview
    const folderResp = await postJson(KNOWLEDGE_ROUTES.createFolder, ownerToken, {
      kbId,
      path: "后端规范",
    });
    expect(folderResp.status).toBe(200);
    const folder = await expectJsonObject(folderResp);
    const folderId = expectStringField(folder, "id");
    expect(folder.isDir).toBe(true);

    const noteResp = await postJson(KNOWLEDGE_ROUTES.createNote, ownerToken, {
      kbId,
      folderPath: "后端规范",
      title: "API 设计.md",
      content: "# API 设计\n所有接口必须携带鉴权头。",
    });
    expect(noteResp.status).toBe(200);
    const note = await expectJsonObject(noteResp);
    const noteId = expectStringField(note, "id");
    expect(note.sourcePath).toBeNull();

    const previewResp = await postJson(KNOWLEDGE_ROUTES.previewDocument, ownerToken, { docId: noteId });
    expect(previewResp.status).toBe(200);
    const preview = await expectJsonObject(previewResp);
    expect(expectStringField(preview, "text")).toContain("所有接口必须携带鉴权头");

    // 3. Binary upload + streamed blob download + sourcePath redaction
    const uploadBytes = new TextEncoder().encode("# 手册\n远程上传的文档正文内容");
    const uploadResp = await fetch(
      `${baseUrl}${KNOWLEDGE_ROUTES.uploadDocument}?kbId=${encodeURIComponent(kbId)}&folderPath=${encodeURIComponent("后端规范")}&filename=${encodeURIComponent("uploaded.md")}`,
      {
        method: "POST",
        headers: {
          ...headersFor(ownerToken),
          "content-type": "application/octet-stream",
          "content-length": String(uploadBytes.byteLength),
        },
        body: uploadBytes,
      },
    );
    expect(uploadResp.status).toBe(201);
    const uploadedDoc = await expectJsonObject(uploadResp);
    const uploadedDocId = expectStringField(uploadedDoc, "id");
    expect(uploadedDoc.sourcePath).toBeNull();
    expect(uploadedDoc.path).toBe("后端规范/uploaded.md");

    const blobResp = await fetch(`${baseUrl}${knowledgeDocumentBlobPath(uploadedDocId)}`, {
      headers: headersFor(ownerToken),
    });
    expect(blobResp.status).toBe(200);
    expect(blobResp.headers.get("x-content-type-options")).toBe("nosniff");
    expect(blobResp.headers.get("content-disposition")).toContain("uploaded.md");
    const downloadedBytes = new Uint8Array(await blobResp.arrayBuffer());
    expect(Buffer.from(downloadedBytes).equals(Buffer.from(uploadBytes))).toBe(true);

    // Folder blob download must return 404
    const dirBlobResp = await fetch(`${baseUrl}${knowledgeDocumentBlobPath(folderId)}`, {
      headers: headersFor(ownerToken),
    });
    expect(dirBlobResp.status).toBe(404);

    // Empty upload -> 400
    const emptyResp = await fetch(
      `${baseUrl}${KNOWLEDGE_ROUTES.uploadDocument}?kbId=${encodeURIComponent(kbId)}&filename=empty.pdf`,
      {
        method: "POST",
        headers: {
          ...headersFor(ownerToken),
          "content-type": "application/octet-stream",
        },
        body: new Uint8Array(0),
      },
    );
    expect(emptyResp.status).toBe(400);

    // Oversized upload (>50 MB) rejected via Content-Length with 413
    const oversizedStatus = await new Promise<number>((resolveStatus, rejectStatus) => {
      const req = httpRequest(
        `${baseUrl}${KNOWLEDGE_ROUTES.uploadDocument}?kbId=${encodeURIComponent(kbId)}&filename=huge.pdf`,
        {
          method: "POST",
          headers: {
            ...headersFor(ownerToken),
            "content-type": "application/octet-stream",
            "content-length": String(60 * 1024 * 1024),
          },
        },
        (res) => {
          res.resume();
          resolveStatus(res.statusCode ?? 0);
        },
      );
      req.on("error", rejectStatus);
      req.end();
    });
    expect(oversizedStatus).toBe(413);

    // 4. Search test, Engine settings, ONNX presets/status/download/cancel/delete, ACLs & audit
    expect((await postJson(KNOWLEDGE_ROUTES.searchTest, ownerToken, { query: "鉴权", kbIds: [kbId] })).status).toBe(
      200,
    );
    expect((await postJson(KNOWLEDGE_ROUTES.getEngineSettings, ownerToken, {})).status).toBe(200);
    expect(
      (await postJson(KNOWLEDGE_ROUTES.updateEngineSettings, ownerToken, { embeddingMode: "local_onnx" })).status,
    ).toBe(200);
    expect((await postJson(KNOWLEDGE_ROUTES.testEmbedding, ownerToken, {})).status).toBe(200);
    expect((await postJson(KNOWLEDGE_ROUTES.reindexAll, ownerToken, { kbId })).status).toBe(200);
    expect((await postJson(KNOWLEDGE_ROUTES.listOnnxPresets, ownerToken, {})).status).toBe(200);
    expect((await postJson(KNOWLEDGE_ROUTES.getOnnxStatus, ownerToken, {})).status).toBe(200);
    expect(
      (await postJson(KNOWLEDGE_ROUTES.downloadOnnxModel, ownerToken, { modelId: "bge-small-zh-v1.5" })).status,
    ).toBe(200);
    expect(
      (await postJson(KNOWLEDGE_ROUTES.cancelOnnxDownload, ownerToken, { modelId: "bge-small-zh-v1.5" })).status,
    ).toBe(200);
    expect(
      (await postJson(KNOWLEDGE_ROUTES.deleteOnnxModel, ownerToken, { modelId: "bge-small-zh-v1.5" })).status,
    ).toBe(200);

    expect(
      (await postJson(KNOWLEDGE_ROUTES.setBotKbs, ownerToken, { botId: "agent-visible", kbIds: [kbId] })).status,
    ).toBe(200);
    const botKbsResp = await postJson(KNOWLEDGE_ROUTES.getBotKbs, ownerToken, { botId: "agent-visible" });
    expect(botKbsResp.status).toBe(200);
    expect(await expectJsonArray(botKbsResp)).toHaveLength(1);

    expect(
      (
        await postJson(KNOWLEDGE_ROUTES.setChannelPolicy, ownerToken, {
          channelId: "feishu:oc_test",
          channelType: "feishu_group",
          policyMode: "RESTRICT_ALLOWLIST",
          kbIds: [kbId],
        })
      ).status,
    ).toBe(200);
    expect((await postJson(KNOWLEDGE_ROUTES.listChannelPolicies, ownerToken, {})).status).toBe(200);
    expect((await postJson(KNOWLEDGE_ROUTES.getKbBindings, ownerToken, { kbId })).status).toBe(200);
    expect((await postJson(KNOWLEDGE_ROUTES.listAuditLogs, ownerToken, { limit: 10 })).status).toBe(200);
    expect(
      (
        await postJson(KNOWLEDGE_ROUTES.revokeKbBinding, ownerToken, {
          kbId,
          targetKind: "bot",
          targetId: "agent-visible",
        })
      ).status,
    ).toBe(200);

    // Delete doc and base cleanly
    expect((await postJson(KNOWLEDGE_ROUTES.deleteDocument, ownerToken, { docId: uploadedDocId })).status).toBe(200);
    expect((await postJson(KNOWLEDGE_ROUTES.deleteBase, ownerToken, { kbId })).status).toBe(200);
  });

  it("enforces admin-only mutations, hiddenAgentIds 404 isolation, capability gate, and 401 unauthenticated", async () => {
    const { baseUrl, ownerToken, memberToken, postJson } = await setupServer();

    const created = await expectJsonObject(await postJson(KNOWLEDGE_ROUTES.createBase, ownerToken, { name: "公共库" }));
    const createdId = expectStringField(created, "id");

    // Unauthenticated -> 401
    const unauthResp = await fetch(`${baseUrl}${KNOWLEDGE_ROUTES.listBases}`, {
      method: "POST",
      headers: {
        [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V9),
        [TEAM_APP_VERSION_HEADER]: "1.0.0-test",
        [TEAM_CAPABILITIES_HEADER]: TEAM_CURRENT_CAPABILITIES.join(","),
        "content-type": "application/json",
      },
      body: "{}",
    });
    expect(unauthResp.status).toBe(401);

    // Missing `knowledge-v1` capability -> 400
    const noCapResp = await postJson(
      KNOWLEDGE_ROUTES.listBases,
      ownerToken,
      {},
      TEAM_CURRENT_CAPABILITIES.filter((cap) => cap !== KNOWLEDGE_CAPABILITY),
    );
    expect(noCapResp.status).toBe(400);

    // Non-admin member: allowed on read/searchTest, forbidden (403) on writes, engine, ONNX, ACL mutations & audit
    expect((await postJson(KNOWLEDGE_ROUTES.listBases, memberToken, {})).status).toBe(200);
    expect(
      (await postJson(KNOWLEDGE_ROUTES.searchTest, memberToken, { query: "测试", kbIds: [createdId] })).status,
    ).toBe(200);
    expect((await postJson(KNOWLEDGE_ROUTES.createBase, memberToken, { name: "非法库" })).status).toBe(403);
    expect((await postJson(KNOWLEDGE_ROUTES.updateEngineSettings, memberToken, { defaultChunkSize: 600 })).status).toBe(
      403,
    );
    expect((await postJson(KNOWLEDGE_ROUTES.listAuditLogs, memberToken, {})).status).toBe(403);
    expect(
      (await postJson(KNOWLEDGE_ROUTES.setBotKbs, memberToken, { botId: "agent-visible", kbIds: [createdId] })).status,
    ).toBe(403);

    // Hidden agent (`agent-hidden` has access level "none" for member) -> 404 on getBotKbs
    expect((await postJson(KNOWLEDGE_ROUTES.getBotKbs, memberToken, { botId: "agent-visible" })).status).toBe(200);
    expect((await postJson(KNOWLEDGE_ROUTES.getBotKbs, memberToken, { botId: "agent-hidden" })).status).toBe(404);
  });

  it("forwards selectedKbIds: [] vs omitted on POST /v1/agents/:id/messages and projects citations only for knowledge-v1 peers", async () => {
    const { baseUrl, ownerToken, recordedSends, citations, headersFor, postJson } = await setupServer();

    // Explicit `selectedKbIds: []` preserved end-to-end
    const cancelResp = await postJson("/v1/agents/agent-visible/messages", ownerToken, {
      text: "不要查知识库",
      attachmentDraftIds: [],
      replyToMessageId: null,
      selectedKbIds: [],
    });
    expect(cancelResp.status).toBe(202);
    expect(recordedSends[0]?.selectedKbIds).toEqual([]);

    // Omitted `selectedKbIds` stays undefined (not [])
    const omittedResp = await postJson("/v1/agents/agent-visible/messages", ownerToken, {
      text: "正常提问",
      attachmentDraftIds: [],
      replyToMessageId: null,
    });
    expect(omittedResp.status).toBe(202);
    expect(recordedSends[1]?.selectedKbIds).toBeUndefined();

    // Non-empty `selectedKbIds` preserved
    const selectedResp = await postJson("/v1/agents/agent-visible/messages", ownerToken, {
      text: "只查 kb-a",
      attachmentDraftIds: [],
      replyToMessageId: null,
      selectedKbIds: ["kb-a"],
    });
    expect(selectedResp.status).toBe(202);
    expect(recordedSends[2]?.selectedKbIds).toEqual(["kb-a"]);

    // GET /v1/agents/:id/conversation projects citations for `knowledge-v1` peers
    const withCapResp = await fetch(`${baseUrl}/v1/agents/agent-visible/conversation`, {
      headers: headersFor(ownerToken, TEAM_CURRENT_CAPABILITIES),
    });
    expect(withCapResp.status).toBe(200);
    const withCapBody = await expectJsonObject(withCapResp);
    const withCapMessages = Array.isArray(withCapBody.messages) ? withCapBody.messages : [];
    const firstWithCap = isDynamicRecord(withCapMessages[0]) ? withCapMessages[0] : {};
    expect(firstWithCap.citations).toEqual(citations);

    // Peers WITHOUT `knowledge-v1` do NOT receive `citations` (frozen codec strips them cleanly)
    const withoutCapResp = await fetch(`${baseUrl}/v1/agents/agent-visible/conversation`, {
      headers: headersFor(
        ownerToken,
        TEAM_CURRENT_CAPABILITIES.filter((cap) => cap !== KNOWLEDGE_CAPABILITY),
      ),
    });
    expect(withoutCapResp.status).toBe(200);
    const withoutCapBody = await expectJsonObject(withoutCapResp);
    const withoutCapMessages = Array.isArray(withoutCapBody.messages) ? withoutCapBody.messages : [];
    const firstWithoutCap = isDynamicRecord(withoutCapMessages[0]) ? withoutCapMessages[0] : {};
    expect(firstWithoutCap.citations).toBeUndefined();
  });

  it("rejects symlink escapes in importFromLibrary/importFiles and enforces pre-read size cap in refreshDocument", async () => {
    const dir = await mkdtemp(join(tmpdir(), "crewbot-kb-svc-sec-"));
    const workspaceDir = join(dir, "workspaces", "agent-sec");
    const sharedDir = join(dir, "shared");
    const outsideDir = join(dir, "outside");
    await mkdir(workspaceDir, { recursive: true });
    await mkdir(sharedDir, { recursive: true });
    await mkdir(outsideDir, { recursive: true });

    const knowledge = new KnowledgeService({
      userDataPath: dir,
      sharedRoot: sharedDir,
      resolveAgentWorkspace: (agentId) =>
        agentId === "agent-sec" ? { workspacePath: workspaceDir, additionalFolders: [] } : null,
      hostFactory: createFakeKnowledgeHost,
    });
    cleanups.push(async () => {
      await knowledge.close();
      await rm(dir, { recursive: true, force: true });
    });

    const kb = knowledge.createBase({ name: "安全测试库" });
    const legitPath = join(workspaceDir, "legit.md");
    await writeFile(legitPath, "# 合法文档\n内容正常", "utf8");
    await writeFile(join(outsideDir, "secret.md"), "# 外部机密", "utf8");
    await writeFile(join(knowledge.kbRoot, "internal.md"), "# 内部文件", "utf8");

    await symlink(knowledge.kbRoot, join(workspaceDir, "kb-link"), "junction");
    await symlink(outsideDir, join(workspaceDir, "outside-link"), "junction");

    // Legit workspace file imports cleanly
    const imported = await knowledge.importFromLibrary({
      kbId: kb.id,
      agentId: "agent-sec",
      relativePaths: ["legit.md"],
    });
    expect(imported).toHaveLength(1);
    const importedDocId = imported[0]?.id;
    expect(importedDocId).toBeDefined();

    // Symlink pointing into managed knowledge storage or outside allowedRoots MUST be rejected
    await expect(
      knowledge.importFromLibrary({
        kbId: kb.id,
        agentId: "agent-sec",
        relativePaths: ["kb-link/internal.md"],
      }),
    ).rejects.toThrow(KnowledgeError);

    await expect(
      knowledge.importFromLibrary({
        kbId: kb.id,
        agentId: "agent-sec",
        relativePaths: ["outside-link/secret.md"],
      }),
    ).rejects.toThrow(KnowledgeError);

    // importFiles must also reject symlink targets resolving into managed knowledge storage
    await expect(
      knowledge.importFiles({
        kbId: kb.id,
        filePaths: [join(workspaceDir, "kb-link", "internal.md")],
      }),
    ).rejects.toThrow(/Cannot import internal knowledge storage/);

    // refreshDocument must reject files > 50 MB via stat BEFORE readFile
    await truncate(legitPath, KNOWLEDGE_MAX_FILE_BYTES + 1);
    if (importedDocId) {
      await expect(knowledge.refreshDocument(importedDocId)).rejects.toMatchObject({
        code: "FILE_TOO_LARGE",
      });
    }
  });

  it("enforces knowledge-builder-v1 capability gate, owner-only 403 AuthZ, codec path/channel rejection (400), and 507 disk space mapping", async () => {
    // 1. Server without KnowledgeService omits capability and rejects builder routes
    const noKbServer = await setupServer({ omitKnowledge: true });
    const noKbProto = await expectJsonObject(
      await fetch(`${noKbServer.baseUrl}${TEAM_API_ROUTES.compatibility}`, {
        headers: noKbServer.headersFor(noKbServer.ownerToken),
      }),
    );
    expect(noKbProto.capabilities).not.toContain(KNOWLEDGE_BUILDER_CAPABILITY);
    expect(
      (await noKbServer.postJson(KNOWLEDGE_ROUTES.scanSource, noKbServer.ownerToken, { rootPath: noKbServer.dir }))
        .status,
    ).toBe(400);

    // 2. Server with KnowledgeService + tight disk for 507 check
    let freeBlocks = 100_000;
    const { dir, baseUrl, ownerToken, memberToken, headersFor, postJson } = await setupServer({
      statfsFn: async () => ({ bavail: freeBlocks, bsize: 4096 }),
    });

    const sourceDir = join(dir, "builder-src");
    await mkdir(sourceDir, { recursive: true });
    await writeFile(join(sourceDir, "spec.md"), "# Spec\nBuilder API authz and codec check.", "utf8");

    const protoResp = await fetch(`${baseUrl}${TEAM_API_ROUTES.compatibility}`, { headers: headersFor(ownerToken) });
    expect(protoResp.status).toBe(200);
    const proto = await expectJsonObject(protoResp);
    expect(proto.capabilities).toContain(KNOWLEDGE_BUILDER_CAPABILITY);

    // Client missing `knowledge-builder-v1` capability -> 400
    const capsWithoutBuilder = TEAM_CURRENT_CAPABILITIES.filter((cap) => cap !== KNOWLEDGE_BUILDER_CAPABILITY);
    expect(
      (await postJson(KNOWLEDGE_ROUTES.scanSource, ownerToken, { rootPath: sourceDir }, capsWithoutBuilder)).status,
    ).toBe(400);

    // Non-owner (`member`) calling ANY builder route -> 403
    const memberRequests: Array<[string, unknown]> = [
      [KNOWLEDGE_ROUTES.builderSend, { prompt: "scan" }],
      [KNOWLEDGE_ROUTES.builderCancel, { sessionId: "kbs_1" }],
      [KNOWLEDGE_ROUTES.scanSource, { rootPath: sourceDir }],
      [KNOWLEDGE_ROUTES.inspectEnv, {}],
      [
        KNOWLEDGE_ROUTES.applyBuildPlan,
        {
          plan: {
            planId: "p1",
            scanSessionId: "scan_1",
            summary: "s",
            bases: [{ refId: "b1", target: { mode: "create", name: "KB" } }],
            items: [{ fileRefId: "fref_abc_123", targetBaseRef: "b1", folderPath: "", title: "spec.md" }],
            recommendedVerifyQueries: [],
          },
        },
      ],
      [KNOWLEDGE_ROUTES.getBuildRun, { buildId: "bld_1" }],
      [KNOWLEDGE_ROUTES.resumeBuildRun, { buildId: "bld_1" }],
      [KNOWLEDGE_ROUTES.cancelBuildRun, { buildId: "bld_1" }],
      [KNOWLEDGE_ROUTES.undoBuildRun, { buildId: "bld_1" }],
      [KNOWLEDGE_ROUTES.verifyBuild, { kbId: "kb_1", queries: ["q"] }],
    ];
    for (const [routePath, payload] of memberRequests) {
      const resp = await postJson(routePath, memberToken, payload);
      expect(resp.status).toBe(403);
    }

    // Wire codec + HTTP boundary reject path fields & external channel fields inside `plan` (400)
    const applyCodec = KNOWLEDGE_CODECS.get(KNOWLEDGE_ROUTES.applyBuildPlan);
    expect(applyCodec).toBeDefined();
    if (applyCodec) {
      expect(() =>
        applyCodec.request({
          plan: {
            planId: "p_path",
            scanSessionId: "scan_1",
            summary: "bad path",
            bases: [{ refId: "b1", target: { mode: "create", name: "KB" } }],
            items: [
              {
                fileRefId: "fref_abc_123",
                targetBaseRef: "b1",
                folderPath: "",
                title: "spec.md",
                absPath: "/etc/passwd",
              },
            ],
            recommendedVerifyQueries: [],
          },
        }),
      ).toThrow();
    }

    const scanResp = await postJson(KNOWLEDGE_ROUTES.scanSource, ownerToken, { rootPath: sourceDir });
    expect(scanResp.status).toBe(200);
    const scanJson = await expectJsonObject(scanResp);
    const scanSessionId = expectStringField(scanJson, "scanSessionId");
    const items = Array.isArray(scanJson.items) ? scanJson.items : [];
    const firstItem = isDynamicRecord(items[0]) ? items[0] : {};
    const fileRefId = expectStringField(firstItem, "fileRefId");

    expect(
      (
        await postJson(KNOWLEDGE_ROUTES.applyBuildPlan, ownerToken, {
          plan: {
            planId: "p_path_http",
            scanSessionId,
            summary: "bad path",
            bases: [{ refId: "b1", target: { mode: "create", name: "KB" } }],
            items: [{ fileRefId, targetBaseRef: "b1", folderPath: "", title: "spec.md", rootPath: "/etc" }],
            recommendedVerifyQueries: [],
          },
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await postJson(KNOWLEDGE_ROUTES.applyBuildPlan, ownerToken, {
          plan: {
            planId: "p_chan_http",
            scanSessionId,
            summary: "bad channel",
            bases: [{ refId: "b1", target: { mode: "create", name: "KB" }, feishu: ["oc_1"] }],
            items: [{ fileRefId, targetBaseRef: "b1", folderPath: "", title: "spec.md" }],
            recommendedVerifyQueries: [],
          },
        })
      ).status,
    ).toBe(400);

    // Owner calling applyBuildPlan with insufficient disk space -> HTTP 507
    freeBlocks = 0;
    const disk507Resp = await postJson(KNOWLEDGE_ROUTES.applyBuildPlan, ownerToken, {
      plan: {
        planId: "p_disk_507",
        scanSessionId,
        summary: "disk full",
        bases: [{ refId: "b1", target: { mode: "create", name: "KB" } }],
        items: [{ fileRefId, targetBaseRef: "b1", folderPath: "", title: "spec.md" }],
        recommendedVerifyQueries: [],
      },
    });
    expect(disk507Resp.status).toBe(507);
  });

  it("owner builder routes (scan, env, builderSend/Cancel, apply, get/cancel/resume, verify, undo) delegate cleanly and return 200", async () => {
    let holdIndex = true;
    let indexEnteredResolve: (() => void) | undefined;
    const indexEntered = new Promise<void>((resolve) => {
      indexEnteredResolve = resolve;
    });
    let indexReleaseResolve: (() => void) | undefined;
    const indexRelease = new Promise<void>((resolve) => {
      indexReleaseResolve = resolve;
    });

    const hostFactory: KnowledgeHostFactory = () => {
      const baseHost = createFakeKnowledgeHost();
      const listeners = new Set<(message: unknown) => void>();
      let hostDbPath = "";
      const markReadyInDb = (docId: string) => {
        if (!hostDbPath) return;
        const hostDb = new KbDatabase(hostDbPath);
        try {
          hostDb.updateDocumentStatus(docId, { status: "ready", progress: 100 });
        } finally {
          hostDb.close();
        }
      };
      baseHost.onMessage((msg) => {
        for (const listener of listeners) listener(msg);
      });
      return {
        postMessage(envelope) {
          if (envelope.command.type === "init") {
            hostDbPath = envelope.command.dbPath;
          }
          if (envelope.command.type === "index-document") {
            const docId = envelope.command.docId;
            if (holdIndex) {
              indexEnteredResolve?.();
              void indexRelease.then(() => {
                markReadyInDb(docId);
                baseHost.postMessage(envelope);
              });
              return;
            }
            markReadyInDb(docId);
          }
          baseHost.postMessage(envelope);
        },
        onMessage(listener) {
          listeners.add(listener);
        },
        onExit(listener) {
          baseHost.onExit(listener);
        },
        kill() {
          baseHost.kill();
        },
      };
    };

    const progressStatuses: string[] = [];
    let cancelEvents = 0;
    let completedResolve: (() => void) | undefined;
    const completedPromise = new Promise<void>((resolve) => {
      completedResolve = resolve;
    });
    let workerCancelledResolve: (() => void) | undefined;
    const workerCancelledPromise = new Promise<void>((resolve) => {
      workerCancelledResolve = resolve;
    });

    const { dir, ownerToken, postJson } = await setupServer({
      hostFactory,
      statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      builderLlm: {
        runPrompt: async () => ({
          text: JSON.stringify({ type: "final", reply: "Ready to scan." }),
          modelLabel: "local-stub",
          isLocalModel: true,
        }),
      },
      onBuildProgress: (event) => {
        progressStatuses.push(event.status);
        if (event.status === "cancelled") {
          cancelEvents += 1;
          if (cancelEvents >= 2) {
            workerCancelledResolve?.();
          }
        }
        if (event.status === "completed") {
          completedResolve?.();
        }
      },
    });

    const sourceDir = join(dir, "owner-src");
    await mkdir(sourceDir, { recursive: true });
    await writeFile(join(sourceDir, "handbook.md"), "# Handbook\nRelease process and rollback steps.", "utf8");

    // 1. scanSource & inspectEnv
    const scanResp = await postJson(KNOWLEDGE_ROUTES.scanSource, ownerToken, { rootPath: sourceDir });
    expect(scanResp.status).toBe(200);
    const scanJson = await expectJsonObject(scanResp);
    const scanSessionId = expectStringField(scanJson, "scanSessionId");
    const items = Array.isArray(scanJson.items) ? scanJson.items : [];
    const firstItem = isDynamicRecord(items[0]) ? items[0] : {};
    const fileRefId = expectStringField(firstItem, "fileRefId");

    const envResp = await postJson(KNOWLEDGE_ROUTES.inspectEnv, ownerToken, { scanSessionId });
    expect(envResp.status).toBe(200);

    // 2. builderSend & builderCancel
    const sendResp = await postJson(KNOWLEDGE_ROUTES.builderSend, ownerToken, {
      sessionId: "kbs_team_1",
      prompt: "Help me build a KB",
      scanRootHint: sourceDir,
    });
    expect(sendResp.status).toBe(200);
    const sendJson = await expectJsonObject(sendResp);
    expect(sendJson.reply).toBe("Ready to scan.");

    const cancelTurnResp = await postJson(KNOWLEDGE_ROUTES.builderCancel, ownerToken, { sessionId: "kbs_team_1" });
    expect(cancelTurnResp.status).toBe(200);

    // 3. applyBuildPlan -> getBuildRun -> cancelBuildRun -> resumeBuildRun -> verifyBuild -> undoBuildRun
    const applyResp = await postJson(KNOWLEDGE_ROUTES.applyBuildPlan, ownerToken, {
      plan: {
        planId: "plan_team_e2e",
        scanSessionId,
        summary: "Team API build",
        bases: [{ refId: "b1", target: { mode: "create", name: "Team API KB" } }],
        items: [{ fileRefId, targetBaseRef: "b1", folderPath: "", title: "Handbook.md" }],
        recommendedVerifyQueries: ["Release process"],
      },
    });
    expect(applyResp.status).toBe(200);
    const applyJson = await expectJsonObject(applyResp);
    const runObj = assertJsonObject(applyJson.run);
    const buildId = expectStringField(runObj, "buildId");
    const targetKbIds = assertJsonArray(runObj.targetKbIds);
    const kbId = typeof targetKbIds[0] === "string" ? targetKbIds[0] : "";
    expect(kbId).not.toBe("");

    const getResp = await postJson(KNOWLEDGE_ROUTES.getBuildRun, ownerToken, { buildId });
    expect(getResp.status).toBe(200);

    await indexEntered;
    const cancelRunResp = await postJson(KNOWLEDGE_ROUTES.cancelBuildRun, ownerToken, { buildId });
    expect(cancelRunResp.status).toBe(200);
    indexReleaseResolve?.();
    await workerCancelledPromise;

    holdIndex = false;
    const resumeResp = await postJson(KNOWLEDGE_ROUTES.resumeBuildRun, ownerToken, { buildId });
    expect(resumeResp.status).toBe(200);
    await completedPromise;

    const verifyResp = await postJson(KNOWLEDGE_ROUTES.verifyBuild, ownerToken, {
      kbId,
      queries: ["Release process"],
    });
    expect(verifyResp.status).toBe(200);
    const verifyJson = await expectJsonObject(verifyResp);
    expect(verifyJson.kbId).toBe(kbId);

    const undoResp = await postJson(KNOWLEDGE_ROUTES.undoBuildRun, ownerToken, { buildId });
    expect(undoResp.status).toBe(200);
    const undoJson = await expectJsonObject(undoResp);
    expect(undoJson.status).toBe("undone");
    expect(progressStatuses).toContain("completed");
  });
});
