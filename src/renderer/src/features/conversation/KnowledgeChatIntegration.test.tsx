import type { KnowledgeCitation, SetChannelKbPolicyInput } from "@crewbot/contracts/knowledge";
import type { AgentMessage, AgentProfile, KnowledgeComposerBase } from "@crewbot/ui/data";
import AgentSettingsPanel from "@crewbot/ui/features/conversation/AgentSettingsPanel";
import { KnowledgeMountedPills, UserMessageKbTrace } from "@crewbot/ui/features/conversation/KnowledgeMountedPills";
import { KnowledgePickerPopover } from "@crewbot/ui/features/conversation/KnowledgePickerPopover";
import { MarkdownMessageText } from "@crewbot/ui/features/conversation/MarkdownMessageText";
import { MessageBody } from "@crewbot/ui/features/conversation/MessageRendering";
import { KnowledgeDocumentPreviewBody } from "@crewbot/ui/features/knowledge/KnowledgeDocumentPreview";
import type { KnowledgePort } from "@crewbot/ui/features/knowledge/knowledge-port";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { createMemo, createSignal, Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";
import { createMockKnowledge, type MockKnowledgeOptions } from "../../preview/mock-knowledge";
import { ChannelKnowledgePolicySection } from "../channels/ChannelEditor";
import {
  buildKnowledgeMessageTrace,
  disableKnowledgeForTurn,
  removeSelectedKbId,
  resetKnowledgeToDefault,
  resolveEffectiveKnowledgeSelection,
  toggleSelectedKbId,
} from "./kb-message-trace";

const SAMPLE_BASES: readonly KnowledgeComposerBase[] = [
  {
    id: "kb-handbook",
    name: "Employee Handbook",
    description: "Policies and HR",
    iconName: "book-open",
    docCount: 12,
    defaultOpen: true,
  },
  {
    id: "kb-eng",
    name: "Engineering RFCs",
    description: "Architecture docs",
    iconName: "code",
    docCount: 28,
    defaultOpen: false,
  },
  {
    id: "kb-sales",
    name: "Sales Playbook",
    description: "Enterprise deals",
    iconName: "briefcase",
    docCount: 9,
    defaultOpen: false,
  },
];

const SAMPLE_CITATIONS: readonly KnowledgeCitation[] = [
  {
    index: 1,
    chunkId: "chk_policy_1",
    kbId: "kb-handbook",
    kbName: "Employee Handbook",
    docId: "doc_leave",
    docTitle: "Leave Policy.pdf",
    pageStart: 4,
    pageEnd: 4,
    headingPath: "Annual Leave > Carryover",
    snippet: "Employees may carry over up to 5 unused vacation days into the following calendar year.",
  },
  {
    index: 2,
    chunkId: "chk_policy_2",
    kbId: "kb-handbook",
    kbName: "Employee Handbook",
    docId: "doc_leave",
    docTitle: "Leave Policy.pdf",
    pageStart: 4,
    pageEnd: 4,
    headingPath: "Annual Leave > Approval",
    snippet: "Carryover requests are automatically tracked without extra manager paperwork.",
  },
  {
    index: 3,
    chunkId: "chk_rfc_9",
    kbId: "kb-eng",
    kbName: "Engineering RFCs",
    docId: "doc_arch",
    docTitle: "Sync Protocol.md",
    pageStart: null,
    pageEnd: null,
    headingPath: "WebRTC Framing",
    snippet: "Binary files transfer out of band over the files data channel.",
  },
];

const SAMPLE_AGENT: AgentProfile = {
  id: "agent-1",
  name: "Alex",
  title: "Knowledge Assistant",
  description: "Helps answer team questions from local documents.",
  provider: "claude",
  model: "claude-sonnet-4-5",
  reasoningEffort: "medium",
  workspacePath: "/workspace/alex",
  avatarSeed: "agent-1",
  avatarHue: 215,
  avatarColor: null,
  notifications: false,
  threadId: "thread-1",
  avatarUrl: null,
  time: "",
  preview: "",
};

const SAMPLE_KB_NAMES = new Map(SAMPLE_BASES.map((base) => [base.id, base.name]));

function createTestKnowledgePort(
  options: MockKnowledgeOptions = {},
  overrides: Partial<KnowledgePort> = {},
): KnowledgePort {
  const api = createMockKnowledge(options);
  return {
    canManage: true,
    listBases: api.listBases,
    createBase: api.createBase,
    updateBase: api.updateBase,
    deleteBase: api.deleteBase,
    listDocuments: api.listDocuments,
    createFolder: api.createFolder,
    pickFiles: api.pickFiles,
    importFiles: api.importFiles,
    importFromLibrary: api.importFromLibrary,
    createNote: api.createNote,
    updateNote: api.updateNote,
    moveDocuments: api.moveDocuments,
    renameDocument: api.renameDocument,
    deleteDocument: api.deleteDocument,
    rebuildDocument: api.rebuildDocument,
    refreshDocument: api.refreshDocument,
    getDocumentPreview: api.getDocumentPreview,
    listDocumentChunks: api.listDocumentChunks,
    getDocumentToc: api.getDocumentToc,
    getDocumentBlobInfo: api.getDocumentBlobInfo,
    getDocumentBlobUrl: (docId, page) =>
      page
        ? `crewbot-knowledge://doc/${encodeURIComponent(docId)}#page=${page}`
        : `crewbot-knowledge://doc/${encodeURIComponent(docId)}`,
    searchTest: api.searchTest,
    getEngineSettings: api.getEngineSettings,
    updateEngineSettings: api.updateEngineSettings,
    testEmbedding: api.testEmbedding,
    reindexAll: api.reindexAll,
    listOnnxPresets: api.listOnnxPresets,
    getOnnxStatus: api.getOnnxStatus,
    downloadOnnxModel: api.downloadOnnxModel,
    cancelOnnxDownload: api.cancelOnnxDownload,
    deleteOnnxModel: api.deleteOnnxModel,
    getBotKbs: api.getBotKbs,
    setBotKbs: api.setBotKbs,
    listChannelPolicies: api.listChannelPolicies,
    setChannelPolicy: api.setChannelPolicy,
    getKbBindings: api.getKbBindings,
    revokeKbBinding: api.revokeKbBinding,
    listAuditLogs: api.listAuditLogs,
    onDocProgress: api.onDocProgress,
    onOnnxDownloadProgress: api.onOnnxDownloadProgress,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
});

describe("KB-2 Chat & Remote UI integration", () => {
  it("supports composer KB picker (.ui-field-host search + 24x24 icon), mounted pills (14px icon + 18px remove), explicit [] cancellation, default restore, and user bubble trace", async () => {
    const defaultIds = ["kb-handbook"];
    const [selectedKbIds, setSelectedKbIds] = createSignal<string[] | undefined>(undefined);
    const openWorkbench = vi.fn();

    render(() => {
      const resolved = createMemo(() => resolveEffectiveKnowledgeSelection(selectedKbIds(), defaultIds));
      const trace = createMemo(() => buildKnowledgeMessageTrace(selectedKbIds(), SAMPLE_KB_NAMES));
      return (
        <StaticI18nProvider locale="en">
          <div>
            <KnowledgeMountedPills
              bases={SAMPLE_BASES}
              mode={resolved().mode}
              activeIds={resolved().activeKbIds}
              hasDefaults={defaultIds.length > 0}
              onRemove={(kbId) => setSelectedKbIds((current) => removeSelectedKbId(current, kbId, defaultIds))}
              onResetToDefault={() => setSelectedKbIds(resetKnowledgeToDefault())}
            />
            <KnowledgePickerPopover
              bases={SAMPLE_BASES}
              mode={resolved().mode}
              activeIds={resolved().activeKbIds}
              defaultIds={defaultIds}
              onToggle={(kbId) => setSelectedKbIds((current) => toggleSelectedKbId(current, kbId, defaultIds))}
              onDisableForTurn={() => setSelectedKbIds(disableKnowledgeForTurn())}
              onResetToDefault={() => setSelectedKbIds(resetKnowledgeToDefault())}
              onOpenWorkbench={openWorkbench}
            />
            <UserMessageKbTrace trace={trace()} />
          </div>
        </StaticI18nProvider>
      );
    });

    // Starts with default KB mounted pill containing KB icon and remove button.
    const mountedRegion = screen.getByRole("region", { name: "Mounted knowledge bases" });
    expect(within(mountedRegion).getByText("Employee Handbook")).toBeTruthy();
    expect(
      within(mountedRegion).getByRole("button", {
        name: "Remove Employee Handbook from this conversation",
      }),
    ).toBeInTheDocument();
    expect(mountedRegion.querySelector("[data-size='sm'] svg")).not.toBeNull();

    // Open searchable KB popover (rendered in portal with data-kb-top-layer).
    const trigger = screen.getByRole("button", { name: "Knowledge (1)" });
    await fireEvent.click(trigger);

    const searchInput = await screen.findByRole("searchbox", { name: "Search knowledge bases" });
    const popoverLayer = searchInput.closest("[data-kb-top-layer]");
    expect(popoverLayer).not.toBeNull();
    expect(popoverLayer?.querySelector("[data-size='sm'] svg")).not.toBeNull();

    // Search narrows options to Engineering RFCs and toggles it on.
    const engCheckbox = screen.getByRole("checkbox", { name: "Engineering RFCs" });
    await fireEvent.input(searchInput, { target: { value: "RFC" } });
    expect(screen.queryByRole("checkbox", { name: "Sales Playbook" })).toBeNull();
    await fireEvent.click(engCheckbox);

    expect(selectedKbIds()).toEqual(["kb-handbook", "kb-eng"]);
    expect(screen.getByText("2 KB")).toBeTruthy();
    // Explicit trace appears for the sent bubble.
    expect(screen.getByRole("region", { name: "Knowledge bases used" })).toBeTruthy();

    // Explicit "No KB this turn" switches to [] and shows the cancelled badge + trace.
    await fireEvent.click(screen.getByRole("button", { name: "No KB this turn" }));
    expect(selectedKbIds()).toEqual([]);
    expect(screen.getByText("Knowledge off this turn")).toBeTruthy();
    expect(screen.getByText("No knowledge base mounted")).toBeTruthy();

    // Restore defaults from the mounted pill strip returns to undefined.
    const restoreButtons = screen.getAllByRole("button", { name: "Restore defaults" });
    const firstRestore = restoreButtons[0];
    expect(firstRestore).toBeDefined();
    if (firstRestore) await fireEvent.click(firstRestore);
    expect(selectedKbIds()).toBeUndefined();
    expect(screen.getByText("Employee Handbook")).toBeTruthy();

    // Removing the last default pill explicitly transitions to [] (not undefined).
    await fireEvent.click(screen.getByRole("button", { name: "Remove Employee Handbook from this conversation" }));
    expect(selectedKbIds()).toEqual([]);
    expect(screen.getByText("Knowledge off this turn")).toBeTruthy();
  });

  it("renders reply-above KB trace in MessageRendering when agent message has knowledge citations", async () => {
    const agentMessage: AgentMessage = {
      id: "msg-agent-trace-1",
      author: "agent",
      body: "Carryover is capped at 5 days [cite:chk_policy_1], and binary files stream separately [cite:chk_rfc_9].",
      time: "10:15",
      knowledgeCitations: [...SAMPLE_CITATIONS],
    };

    render(() => (
      <StaticI18nProvider locale="en">
        <MessageBody
          message={agentMessage}
          agents={[SAMPLE_AGENT]}
          onSelectAgent={() => undefined}
          onOpenLink={() => undefined}
          onPreview={() => undefined}
          onAttachmentAction={() => undefined}
        />
      </StaticI18nProvider>
    ));

    const traceNote = await screen.findByRole("note", {
      name: "Searched Employee Handbook, Engineering RFCs · 3 chunks",
    });
    expect(traceNote).toHaveTextContent("Searched Employee Handbook, Engineering RFCs · 3 chunks");
  });

  it("suppresses partial/unverified [cite: markers while streaming and renders clickable pills + deduplicated strip once settled", async () => {
    const [streaming, setStreaming] = createSignal(true);
    const [body, setBody] = createSignal(
      "Carryover is capped at 5 days [cite:chk_policy_1] and see code `[cite:raw]`.\n\n```ts\nconst marker = '[cite:in_code]';\n```\n\nPending [cite:chk_pol",
    );
    const [knowledgeCitations, setKnowledgeCitations] = createSignal<readonly KnowledgeCitation[] | undefined>(
      undefined,
    );
    const opened: KnowledgeCitation[] = [];

    render(() => (
      <StaticI18nProvider locale="en">
        <MarkdownMessageText
          body={body()}
          streaming={streaming()}
          agents={[]}
          citations={[{ number: 1, label: "External Docs", url: "https://example.com/docs" }]}
          knowledgeCitations={knowledgeCitations()}
          onOpenKnowledgeCitation={(citation) => opened.push(citation)}
          onSelectAgent={() => undefined}
          onOpenLink={() => undefined}
        />
      </StaticI18nProvider>
    ));

    // Streaming: partial `[cite:chk_pol` and unverified `[cite:chk_policy_1]` are hidden; code blocks preserved.
    expect(document.body.textContent).not.toContain("chk_policy_1");
    expect(document.body.textContent).not.toContain("chk_pol");
    expect(document.body.textContent).toContain("[cite:raw]");
    expect(document.body.textContent).toContain("[cite:in_code]");
    expect(screen.queryByRole("region", { name: /Sources/ })).toBeNull();

    // Settle stream with verified citations + web citation [1] preserved.
    setBody(
      "Carryover is capped at 5 days [cite:chk_policy_1] [cite:chk_policy_2]. Web source [1] and sync spec [cite:chk_rfc_9].",
    );
    setKnowledgeCitations(SAMPLE_CITATIONS);
    setStreaming(false);

    // Inline verified citation pills render and clicking opens the exact citation payload.
    const inlinePills = await screen.findAllByRole("button", { name: "Open citation 1: Leave Policy.pdf" });
    expect(inlinePills.length).toBeGreaterThanOrEqual(2);
    const firstPill = inlinePills[0];
    expect(firstPill).toBeDefined();
    if (firstPill) await fireEvent.click(firstPill);
    expect(opened[0]).toMatchObject({
      docId: "doc_leave",
      pageStart: 4,
      chunkId: "chk_policy_1",
    });

    // Bottom strip deduplicates chunk 1 & chunk 2 (same doc + page 4) into 2 unique sources.
    const strip = screen.getByRole("region", { name: "Sources (2)" });
    expect(strip).toBeTruthy();

    // Clicking the second unique source (Sync Protocol.md) opens its chunk citation.
    const secondStripButtons = screen.getAllByRole("button", { name: "Open citation 3: Sync Protocol.md" });
    const stripButton = secondStripButtons.at(-1);
    expect(stripButton).toBeDefined();
    if (stripButton) await fireEvent.click(stripButton);
    expect(opened.at(-1)).toMatchObject({
      docId: "doc_arch",
      pageStart: null,
      chunkId: "chk_rfc_9",
    });

    // Web [1] citation remains an independent external link.
    expect(screen.getAllByRole("link", { name: /External Docs/ }).length).toBeGreaterThanOrEqual(1);
  });

  it("loads and saves default KBs in AgentSettingsPanel and enforces read-only view for non-admins", async () => {
    const basePort = createTestKnowledgePort();
    const setBotKbsSpy = vi.fn(async (input: { botId: string; kbIds: string[] }) =>
      basePort.setBotKbs ? basePort.setBotKbs(input) : [],
    );
    const onChanged = vi.fn();
    const port: KnowledgePort = {
      ...basePort,
      setBotKbs: setBotKbsSpy,
    };

    render(() => (
      <StaticI18nProvider locale="en">
        <AgentSettingsPanel
          agent={SAMPLE_AGENT}
          runtimeSettings={{
            provider: "claude",
            model: "claude-sonnet-4-5",
            reasoningEffort: "medium",
          }}
          agentStatus={{
            phase: "ready",
            cliVersion: "1.0.0",
            auth: { kind: "unknown" },
            capabilities: { chat: "ready", browser: "ready", computerUse: "unavailable" },
            message: null,
            fullAccess: true,
          }}
          modelOptions={[]}
          working={false}
          initialSection="knowledge"
          knowledge={{ port, onChanged }}
          onClose={() => undefined}
          onUpdateAgent={async () => undefined}
          onUpdateRuntimeSettings={async () => true}
          onSetAgentAvatar={async () => undefined}
        />
      </StaticI18nProvider>
    ));

    // Waits for bases from mock knowledge port to load and renders default-open badge.
    const defaultCheckbox = await screen.findByRole("checkbox", { name: "Engineering Handbook" });
    expect(defaultCheckbox).toBeTruthy();
    expect(screen.getByText("Always included (workspace default)")).toBeTruthy();

    // Toggling non-default KB saves via setBotKbs and notifies parent.
    const secondaryCheckbox = screen.getByRole("checkbox", { name: "Operations & Policies" });
    await fireEvent.click(secondaryCheckbox);

    await waitFor(() => {
      expect(setBotKbsSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          botId: "agent-1",
          kbIds: expect.arrayContaining(["kb-operations"]),
        }),
      );
      expect(onChanged).toHaveBeenCalled();
    });

    cleanup();

    // Non-admin read-only notice disables checkboxes.
    render(() => (
      <StaticI18nProvider locale="en">
        <AgentSettingsPanel
          agent={SAMPLE_AGENT}
          runtimeSettings={{
            provider: "claude",
            model: "claude-sonnet-4-5",
            reasoningEffort: "medium",
          }}
          agentStatus={{
            phase: "ready",
            cliVersion: "1.0.0",
            auth: { kind: "unknown" },
            capabilities: { chat: "ready", browser: "ready", computerUse: "unavailable" },
            message: null,
            fullAccess: true,
          }}
          modelOptions={[]}
          working={false}
          initialSection="knowledge"
          knowledge={{ port: { ...basePort, canManage: false } }}
          onClose={() => undefined}
          onUpdateAgent={async () => undefined}
          onUpdateRuntimeSettings={async () => true}
          onSetAgentAvatar={async () => undefined}
        />
      </StaticI18nProvider>
    ));

    expect(await screen.findByText("Only a server owner or admin can change default knowledge bases.")).toBeTruthy();
    const readonlyBox = await screen.findByRole("checkbox", { name: "Operations & Policies" });
    expect(readonlyBox instanceof HTMLInputElement && readonlyBox.disabled).toBe(true);
  });

  it("loads and updates channel KB policy across INHERIT_BOT, RESTRICT_ALLOWLIST, and DENY_ALL", async () => {
    const basePort = createTestKnowledgePort();
    const savedCalls: SetChannelKbPolicyInput[] = [];
    const port: KnowledgePort = {
      ...basePort,
      listChannelPolicies: async () => [
        {
          channelId: "ch-eng",
          channelType: "desktop_channel",
          displayName: "Engineering",
          policyMode: "RESTRICT_ALLOWLIST",
          kbIds: ["kb-engineering"],
          updatedAt: Date.now(),
        },
      ],
      setChannelPolicy: async (input) => {
        savedCalls.push(input);
        return {
          channelId: input.channelId,
          channelType: input.channelType,
          displayName: input.displayName ?? "Engineering",
          policyMode: input.policyMode,
          kbIds: input.kbIds ?? [],
          updatedAt: Date.now(),
        };
      },
    };

    render(() => (
      <StaticI18nProvider locale="en">
        <ChannelKnowledgePolicySection channelId="ch-eng" channelName="Engineering" knowledgePort={port} />
      </StaticI18nProvider>
    ));

    // Allowlist checkboxes appear when RESTRICT_ALLOWLIST is active.
    const opsCheckbox = await screen.findByRole("checkbox", { name: "Operations & Policies" });
    await fireEvent.click(opsCheckbox);

    await waitFor(() => {
      expect(savedCalls.at(-1)).toEqual({
        channelType: "desktop_channel",
        channelId: "ch-eng",
        displayName: "Engineering",
        policyMode: "RESTRICT_ALLOWLIST",
        kbIds: ["kb-engineering", "kb-operations"],
      });
    });

    // Switch mode via Kobalte select to DENY_ALL.
    const trigger = screen.getByRole("button", { name: /Channel knowledge policy/i });
    await fireEvent.keyDown(trigger, { key: "Enter" });
    const denyOption = await screen.findByRole("option", { name: "Deny all knowledge bases" });
    await fireEvent.click(denyOption);

    await waitFor(() => {
      expect(savedCalls.at(-1)).toEqual({
        channelType: "desktop_channel",
        channelId: "ch-eng",
        displayName: "Engineering",
        policyMode: "DENY_ALL",
        kbIds: [],
      });
    });
    expect(screen.getByText("Saved")).toBeTruthy();
  });

  it("preserves loaded chunks and shifts highlight when switching citation objects on the same document", async () => {
    const basePort = createTestKnowledgePort();
    const getDocumentPreviewSpy = vi.fn((docId: string) => basePort.getDocumentPreview(docId));
    const listDocumentChunksSpy = vi.fn((input: { docId: string; offset?: number; limit?: number }) =>
      basePort.listDocumentChunks(input),
    );
    const getDocumentBlobUrlSpy = vi.fn((docId: string, page?: number | null) =>
      basePort.getDocumentBlobUrl(docId, page),
    );
    const port: KnowledgePort = {
      ...basePort,
      getDocumentPreview: getDocumentPreviewSpy,
      listDocumentChunks: listDocumentChunksSpy,
      getDocumentBlobUrl: getDocumentBlobUrlSpy,
    };

    const citationOne: KnowledgeCitation = {
      index: 1,
      chunkId: "chunk-rag-1",
      kbId: "kb-engineering",
      kbName: "Engineering Handbook",
      docId: "doc-rag-spec",
      docTitle: "hybrid-rag-spec.md",
      pageStart: null,
      pageEnd: null,
      headingPath: "Hybrid RAG Specification > Indexing Pipeline > Chunking Strategy",
      snippet: "Documents are split into 800-character segments.",
    };
    const citationTwo: KnowledgeCitation = {
      index: 2,
      chunkId: "chunk-rag-2",
      kbId: "kb-engineering",
      kbName: "Engineering Handbook",
      docId: "doc-rag-spec",
      docTitle: "hybrid-rag-spec.md",
      pageStart: 2,
      pageEnd: 2,
      headingPath: "Hybrid RAG Specification > Citation Verification",
      snippet: "Assistant replies emit verifiable inline markers.",
    };

    const [activeCitation, setActiveCitation] = createSignal<KnowledgeCitation | null>(citationOne);

    render(() => (
      <StaticI18nProvider locale="en">
        <Show when={activeCitation()}>
          {(citation) => (
            <KnowledgeDocumentPreviewBody
              port={port}
              docId={citation().docId}
              filename={citation().docTitle}
              initialMode="chunks"
              initialPage={citation().pageStart}
              highlightChunkId={citation().chunkId}
            />
          )}
        </Show>
      </StaticI18nProvider>
    ));

    // Initial citation loads chunks and highlights chunk-rag-1 with `#2 · ` header format.
    const chunk0Heading = await screen.findByText("#1 · Hybrid RAG Specification > Indexing Pipeline");
    expect(chunk0Heading).toBeInTheDocument();
    const chunk1Heading = screen.getByText("#2 · Hybrid RAG Specification > Indexing Pipeline > Chunking Strategy");
    expect(chunk1Heading.closest("article")).toHaveAttribute("data-highlighted", "true");
    expect(getDocumentPreviewSpy).toHaveBeenCalledTimes(1);
    expect(listDocumentChunksSpy).toHaveBeenCalledTimes(1);

    // Switching the activeCitation object signal to another citation on the same docId must keep
    // loaded chunks intact, update the blob URL for page 2, and move highlight to chunk-rag-2.
    setActiveCitation(citationTwo);

    await waitFor(() => {
      const chunk2Heading = screen.getByText("#3 · Hybrid RAG Specification > Citation Verification");
      expect(chunk2Heading.closest("article")).toHaveAttribute("data-highlighted", "true");
      expect(getDocumentBlobUrlSpy).toHaveBeenCalledWith("doc-rag-spec", 2);
    });

    const chunk1After = screen.getByText("#2 · Hybrid RAG Specification > Indexing Pipeline > Chunking Strategy");
    expect(chunk1After.closest("article")).toHaveAttribute("data-highlighted", "false");
    expect(screen.getAllByRole("article").length).toBe(3);
    expect(getDocumentPreviewSpy).toHaveBeenCalledTimes(1);
    expect(listDocumentChunksSpy).toHaveBeenCalledTimes(1);
  });
});
