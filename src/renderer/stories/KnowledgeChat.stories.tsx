import type { KnowledgeCitation } from "@crewbot/contracts/knowledge";
import { BookOpen, IconButton, X } from "@crewbot/ui";
import type { AgentMessage, KnowledgeComposerBase } from "@crewbot/ui/data";
import AgentSettingsPanel from "@crewbot/ui/features/conversation/AgentSettingsPanel";
import { ChatMessageRow } from "@crewbot/ui/features/conversation/ChatMessageRow";
import { KnowledgeMountedPills, UserMessageKbTrace } from "@crewbot/ui/features/conversation/KnowledgeMountedPills";
import { KnowledgePickerPopover } from "@crewbot/ui/features/conversation/KnowledgePickerPopover";
import { KnowledgeDocumentPreviewBody } from "@crewbot/ui/features/knowledge/KnowledgeDocumentPreview";
import type { KnowledgePort } from "@crewbot/ui/features/knowledge/knowledge-port";
import { createMemo, createSignal, Show } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { ChannelKnowledgePolicySection } from "../src/features/channels/ChannelEditor";
import {
  buildKnowledgeMessageTrace,
  disableKnowledgeForTurn,
  removeSelectedKbId,
  resetKnowledgeToDefault,
  resolveEffectiveKnowledgeSelection,
  toggleSelectedKbId,
} from "../src/features/conversation/kb-message-trace";
import { createMockKnowledge, type MockKnowledgeOptions } from "../src/preview/mock-knowledge";
import { STORY_AGENT, STORY_AGENT_STATUS, STORY_MODELS, storyRuntimeSettings } from "./fixtures";

const STORY_BASES: readonly KnowledgeComposerBase[] = [
  {
    id: "kb-eng",
    name: "Engineering Handbook",
    description: "Architecture and release guides",
    iconName: "code",
    docCount: 14,
    defaultOpen: true,
  },
  {
    id: "kb-product",
    name: "Product Docs",
    description: "Launch specs and pricing",
    iconName: "sparkles",
    docCount: 9,
    defaultOpen: false,
  },
  {
    id: "kb-security",
    name: "Security Runbooks",
    description: "Incident playbooks",
    iconName: "scale",
    docCount: 6,
    defaultOpen: false,
  },
];

const STORY_CITATIONS: readonly KnowledgeCitation[] = [
  {
    index: 1,
    chunkId: "chunk-rag-1",
    kbId: "kb-engineering",
    kbName: "Engineering Handbook",
    docId: "doc-rag-spec",
    docTitle: "hybrid-rag-spec.md",
    pageStart: null,
    pageEnd: null,
    headingPath: "Indexing Pipeline > Chunking Strategy",
    snippet:
      "Documents are split into 800-character segments with 120-character overlap while respecting Markdown heading boundaries.",
  },
  {
    index: 2,
    chunkId: "chunk-rag-2",
    kbId: "kb-engineering",
    kbName: "Engineering Handbook",
    docId: "doc-rag-spec",
    docTitle: "hybrid-rag-spec.md",
    pageStart: 2,
    pageEnd: 2,
    headingPath: "Citation Verification",
    snippet:
      "Assistant replies emit verifiable inline markers that resolve strictly against the active turn's ACL-approved chunks.",
  },
];

function createStoryKnowledgePort(options: MockKnowledgeOptions = {}, canManage = true): KnowledgePort {
  const api = createMockKnowledge(options);
  return {
    canManage,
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
    downloadDocument: async () => undefined,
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
  };
}

function ComposerPickerShowcase() {
  const defaultIds = ["kb-eng"];
  const kbNames = new Map(STORY_BASES.map((base) => [base.id, base.name]));
  const [selectedKbIds, setSelectedKbIds] = createSignal<string[] | undefined>(["kb-eng", "kb-product"]);
  const resolved = createMemo(() => resolveEffectiveKnowledgeSelection(selectedKbIds(), defaultIds));
  const trace = createMemo(() => buildKnowledgeMessageTrace(selectedKbIds(), kbNames));
  const cancelledTrace = buildKnowledgeMessageTrace([], kbNames);

  return (
    <div
      style={{
        display: "flex",
        "flex-direction": "column",
        "justify-content": "flex-end",
        gap: "16px",
        "min-height": "520px",
        padding: "24px",
        background: "var(--crewbot-bg-canvas)",
      }}
    >
      <div style={{ display: "flex", "flex-direction": "column", "align-items": "flex-end", gap: "8px" }}>
        <UserMessageKbTrace trace={trace()} />
        <UserMessageKbTrace trace={cancelledTrace} />
      </div>
      <div class="composer-tray">
        <div class="composer-context-bar">
          <KnowledgeMountedPills
            bases={STORY_BASES}
            mode={resolved().mode}
            activeIds={resolved().activeKbIds}
            hasDefaults
            onRemove={(kbId) => setSelectedKbIds((current) => removeSelectedKbId(current, kbId, defaultIds))}
            onResetToDefault={() => setSelectedKbIds(resetKnowledgeToDefault())}
          />
        </div>
        <div class="composer">
          <div class="composer-toolbar">
            <div class="composer-toolbar-start">
              <KnowledgePickerPopover
                bases={STORY_BASES}
                mode={resolved().mode}
                activeIds={resolved().activeKbIds}
                defaultIds={defaultIds}
                defaultOpen
                onToggle={(kbId) => setSelectedKbIds((current) => toggleSelectedKbId(current, kbId, defaultIds))}
                onDisableForTurn={() => setSelectedKbIds(disableKnowledgeForTurn())}
                onResetToDefault={() => setSelectedKbIds(resetKnowledgeToDefault())}
                onOpenWorkbench={fn()}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function CitedReplyAndPreviewShowcase() {
  const port = createStoryKnowledgePort();
  const [activeCitation, setActiveCitation] = createSignal<KnowledgeCitation | null>(STORY_CITATIONS[0] ?? null);

  const userMessage: AgentMessage = {
    id: "msg-user-1",
    author: "you",
    body: "How does CrewBot combine keyword and vector search, and what checks run before a release?",
    time: "10:12",
    selectedKbTrace: {
      mode: "explicit",
      items: [{ id: "kb-eng", name: "Engineering Handbook" }],
    },
  };

  const assistantMessage: AgentMessage = {
    id: "msg-agent-1",
    author: "agent",
    body: "Documents are split into 800-character segments with 120-character overlap while respecting Markdown heading boundaries [cite:chunk-rag-1]. Assistant replies emit verifiable inline markers resolved strictly against ACL-approved chunks [cite:chunk-rag-2].",
    time: "10:12",
    knowledgeCitations: [...STORY_CITATIONS],
  };

  return (
    <div
      style={{
        display: "flex",
        "flex-wrap": "wrap",
        "min-height": "640px",
        background: "var(--crewbot-bg-canvas)",
      }}
    >
      <div
        style={{
          flex: "1 1 360px",
          "min-width": "0",
          padding: "24px",
          "overflow-y": "auto",
          display: "flex",
          "flex-direction": "column",
          gap: "16px",
        }}
      >
        <ChatMessageRow
          message={userMessage}
          author={{ kind: "you", name: "You" }}
          agents={[STORY_AGENT]}
          onSelectAgent={fn()}
          onOpenLink={fn()}
          onPreview={fn()}
          onAttachmentAction={fn()}
        />
        <ChatMessageRow
          message={assistantMessage}
          author={{ kind: "agent", name: STORY_AGENT.name, agent: STORY_AGENT }}
          agents={[STORY_AGENT]}
          onSelectAgent={fn()}
          onOpenLink={fn()}
          onPreview={fn()}
          onAttachmentAction={fn()}
          onOpenKnowledgeCitation={(citation) => setActiveCitation(citation)}
        />
      </div>
      <Show when={activeCitation()}>
        {(citation) => (
          <aside
            class="kb-citation-side-panel"
            style={{
              flex: "1 1 320px",
              "max-width": "440px",
              "min-width": "0",
              height: "640px",
              "border-inline-start": "1px solid var(--crewbot-border)",
            }}
          >
            <header class="kb-citation-side-header">
              <div class="kb-citation-side-heading">
                <BookOpen class="kb-inline-icon" aria-hidden="true" />
                <h2 class="kb-citation-side-title">{citation().docTitle}</h2>
              </div>
              <IconButton variant="ghost" size="icon-sm" label="Close" onClick={() => setActiveCitation(null)}>
                <X aria-hidden="true" />
              </IconButton>
            </header>
            <div class="kb-citation-side-body">
              <KnowledgeDocumentPreviewBody
                port={port}
                docId={citation().docId}
                filename={citation().docTitle}
                initialMode="chunks"
                initialPage={citation().pageStart}
                highlightChunkId={citation().chunkId}
                onOpenLink={fn()}
                onOpenInKnowledge={fn()}
              />
            </div>
          </aside>
        )}
      </Show>
    </div>
  );
}

function AgentSettingsDefaultKbsShowcase() {
  const port = createStoryKnowledgePort();
  return (
    <main class="agent-memories-story-stage">
      <AgentSettingsPanel
        agent={STORY_AGENT}
        runtimeSettings={storyRuntimeSettings(STORY_AGENT)}
        agentStatus={STORY_AGENT_STATUS}
        modelOptions={STORY_MODELS}
        working={false}
        initialSection="knowledge"
        knowledge={{ port, onOpenWorkbench: fn(), onChanged: fn() }}
        width={640}
        maxWidth={() => 760}
        onClose={fn()}
        onUpdateAgent={fn(async () => undefined)}
        onUpdateRuntimeSettings={fn(async () => true)}
        onSetAgentAvatar={fn(async () => undefined)}
      />
    </main>
  );
}

function ChannelKbPolicyShowcase() {
  const basePort = createStoryKnowledgePort();
  const port: KnowledgePort = {
    ...basePort,
    listChannelPolicies: async () => [
      {
        channelId: "ch-desktop-1",
        channelType: "desktop_channel",
        displayName: "Engineering",
        policyMode: "RESTRICT_ALLOWLIST",
        kbIds: ["kb-engineering"],
        updatedAt: Date.now(),
      },
    ],
  };

  return (
    <div
      style={{
        "max-width": "420px",
        margin: "24px auto",
        padding: "20px",
        border: "1px solid var(--crewbot-border)",
        "border-radius": "var(--crewbot-radius-lg)",
        background: "var(--crewbot-bg-surface)",
      }}
    >
      <ChannelKnowledgePolicySection channelId="ch-desktop-1" channelName="Engineering" knowledgePort={port} />
    </div>
  );
}

const meta = {
  title: "Knowledge/Chat And Remote",
  component: ComposerPickerShowcase,
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta<typeof ComposerPickerShowcase>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ComposerPickerAndPills: Story = {
  render: () => <ComposerPickerShowcase />,
};

export const StreamingAndCitedReplyWithPreview: Story = {
  render: () => <CitedReplyAndPreviewShowcase />,
};

export const AgentSettingsDefaultKbs: Story = {
  render: () => <AgentSettingsDefaultKbsShowcase />,
};

export const ChannelKbPolicy: Story = {
  render: () => <ChannelKbPolicyShowcase />,
};
