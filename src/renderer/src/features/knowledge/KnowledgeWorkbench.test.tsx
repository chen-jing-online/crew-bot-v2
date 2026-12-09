import type { KnowledgeBase, KnowledgeDocument } from "@crewbot/contracts/knowledge";
import { KnowledgeWorkbench } from "@crewbot/ui/features/knowledge/KnowledgeWorkbench";
import {
  basesShareEmbeddingSpace,
  buildKnowledgeBreadcrumb,
  buildKnowledgeFolderTree,
  buildKnowledgeMoveTargets,
  canMoveKnowledgeEntryTo,
} from "@crewbot/ui/features/knowledge/knowledge-folder";
import {
  extractKnowledgeMdOutline,
  stripFrontmatter,
  stripMdInlineMarks,
} from "@crewbot/ui/features/knowledge/knowledge-outline";
import type { KnowledgeArchitectSlotContext, KnowledgePort } from "@crewbot/ui/features/knowledge/knowledge-port";
import { PageRail } from "@crewbot/ui/features/window/PageRail";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";
import { createMockKnowledge, type MockKnowledgeOptions } from "../../preview/mock-knowledge";
import { consumePendingChatKb, pendingChatKb, requestAttachKbToChat } from "./pending-chat-kb";

const TEST_AGENTS = [
  { id: "agent-1", name: "Alex" },
  { id: "agent-2", name: "Researcher" },
] as const;

const TEST_CHANNELS = [{ id: "ch-desktop-1", name: "General" }] as const;

const originalMatchMediaDescriptor = Object.getOwnPropertyDescriptor(window, "matchMedia");

function stubViewport(options: { desktopReader: boolean; narrow?: boolean }): void {
  const narrow = options.narrow ?? false;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string): MediaQueryList => ({
      matches: query.includes("min-width: 1100px")
        ? options.desktopReader
        : query.includes("max-width: 767px")
          ? narrow
          : false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

function createPortFromMock(options: MockKnowledgeOptions = {}, overrides: Partial<KnowledgePort> = {}): KnowledgePort {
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
    listLibraryFiles: async () => [
      {
        id: "lib-1",
        agentId: "agent-1",
        agentName: "Alex",
        name: "quarterly-plan.md",
        relativePath: "docs/quarterly-plan.md",
        size: 2048,
        mimeType: "text/markdown",
      },
    ],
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
    builderSend: api.builderSend,
    builderCancel: api.builderCancel,
    scanSource: api.scanSource,
    inspectEnv: (input) => api.inspectEnv(input ?? {}),
    applyBuildPlan: api.applyBuildPlan,
    getBuildRun: api.getBuildRun,
    resumeBuildRun: api.resumeBuildRun,
    cancelBuildRun: api.cancelBuildRun,
    undoBuildRun: api.undoBuildRun,
    verifyBuild: api.verifyBuild,
    onDocProgress: api.onDocProgress,
    onOnnxDownloadProgress: api.onOnnxDownloadProgress,
    onBuildProgress: api.onBuildProgress,
    onBuilderEvent: api.onBuilderEvent,
    ...overrides,
  };
}

describe("Knowledge pure helpers", () => {
  it("builds nested folder tree, breadcrumbs, and validates cross-KB move vector reuse", () => {
    const docs = [
      { id: "d1", path: "Policies", filename: "Policies", isDir: true },
      { id: "d2", path: "Policies/2026/handbook.md", filename: "handbook.md", isDir: false },
    ];
    const tree = buildKnowledgeFolderTree(docs);
    expect(tree).toHaveLength(1);
    expect(tree[0]?.name).toBe("Policies");
    expect(tree[0]?.children[0]?.path).toBe("Policies/2026");

    expect(buildKnowledgeBreadcrumb("Policies/2026", "All files")).toEqual([
      { path: "", label: "All files" },
      { path: "Policies", label: "Policies" },
      { path: "Policies/2026", label: "2026" },
    ]);

    expect(
      canMoveKnowledgeEntryTo({ path: "Policies", filename: "Policies", isDir: true }, "Policies/2026", true),
    ).toBe(false);
    expect(
      canMoveKnowledgeEntryTo({ path: "Policies", filename: "Policies", isDir: true }, "Policies/2026", false),
    ).toBe(true);

    const baseA: KnowledgeBase = {
      id: "kb-a",
      name: "A",
      description: "",
      iconName: "book",
      iconUrl: "",
      defaultOpen: false,
      maxDocuments: 100,
      embeddingMode: "local_onnx",
      embeddingModel: "BAAI/bge-small-zh-v1.5",
      embeddingDim: 512,
      chunkSize: 800,
      chunkOverlap: 120,
      docCount: 1,
      createdAt: 0,
      updatedAt: 0,
    };
    const baseB: KnowledgeBase = { ...baseA, id: "kb-b", name: "B" };
    const baseC: KnowledgeBase = { ...baseA, id: "kb-c", name: "C", embeddingModel: "other-model", embeddingDim: 768 };

    expect(basesShareEmbeddingSpace(baseA, baseB)).toBe(true);
    expect(basesShareEmbeddingSpace(baseA, baseC)).toBe(false);

    const targets = buildKnowledgeMoveTargets(
      [baseA, baseB, baseC],
      { "kb-a": [], "kb-b": [], "kb-c": [] },
      { path: "note.md", filename: "note.md", isDir: false },
      baseA,
    );
    expect(targets[0]?.disabled).toBe(true);
    expect(targets[1]?.disabled).toBe(false);
    expect(targets[1]?.reusesVectors).toBe(true);
    expect(targets[2]?.disabled).toBe(false);
    expect(targets[2]?.reusesVectors).toBe(false);
  });

  it("extracts Markdown headings while ignoring frontmatter and fenced code blocks", () => {
    const raw = [
      "---",
      "title: Demo",
      "---",
      "# **Intro**",
      "```md",
      "# Ignored Heading",
      "```",
      "## Details",
      "## Details",
    ].join("\n");
    expect(stripFrontmatter(raw).startsWith("# **Intro**")).toBe(true);
    expect(stripMdInlineMarks("**Hybrid** `RAG`")).toBe("Hybrid RAG");
    const outline = extractKnowledgeMdOutline(raw);
    expect(outline).toEqual([
      { level: 1, title: "Intro", occurrence: 0 },
      { level: 2, title: "Details", occurrence: 0 },
      { level: 2, title: "Details", occurrence: 1 },
    ]);
  });

  it("hands off pending Add-to-Chat knowledge base selection cleanly", () => {
    consumePendingChatKb();
    expect(pendingChatKb()).toBeNull();
    requestAttachKbToChat("kb-engineering");
    expect(pendingChatKb()?.kbId).toBe("kb-engineering");
    expect(consumePendingChatKb()?.kbId).toBe("kb-engineering");
    expect(pendingChatKb()).toBeNull();
  });
});

describe("KnowledgeWorkbench interactions", () => {
  beforeEach(() => {
    window.localStorage.clear();
    stubViewport({ desktopReader: true, narrow: false });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    if (originalMatchMediaDescriptor) {
      Object.defineProperty(window, "matchMedia", originalMatchMediaDescriptor);
    } else {
      Reflect.deleteProperty(window, "matchMedia");
    }
    window.localStorage.clear();
  });

  it("renders Stage 1 (0 KBs 4-step guide) and Stage 2 (0 docs Desk) onboarding states", async () => {
    const triggers: string[] = [];
    const emptyPort = createPortFromMock({ bases: [], documents: [] });
    const renderSlot = (ctx: KnowledgeArchitectSlotContext) => {
      const req = () => ctx.triggerRequest();
      return (
        <div>
          <span>{req() ? `trigger:${req()?.preset}` : "idle"}</span>
          <button
            type="button"
            onClick={() => {
              const current = req();
              if (current) {
                triggers.push(current.preset);
                ctx.clearTriggerRequest();
              }
            }}
          >
            Acknowledge trigger
          </button>
        </div>
      );
    };

    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeWorkbench port={emptyPort} agents={TEST_AGENTS} channels={TEST_CHANNELS} architectSlot={renderSlot} />
      </StaticI18nProvider>
    ));

    expect(
      await screen.findByRole("heading", {
        name: "Turn scattered files into a knowledge base your assistants can cite",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Local scan")).toBeInTheDocument();
    expect(screen.getByText("Review plan")).toBeInTheDocument();
    expect(screen.getByText("Build")).toBeInTheDocument();
    expect(screen.getByText("Try search")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create manually" })).toBeInTheDocument();

    cleanup();

    const emptyDocsPort = createPortFromMock({ documents: [] });
    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeWorkbench
          port={emptyDocsPort}
          agents={TEST_AGENTS}
          channels={TEST_CHANNELS}
          deepLinkTarget={{ kbId: "kb-engineering" }}
        />
      </StaticI18nProvider>
    ));

    expect(await screen.findByText("This knowledge base has no documents yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New note" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "From Library" })).toBeInTheDocument();
    expect(triggers).toEqual([]);
  });

  it("supports Overview <-> Desk navigation via switcher, 224px folder outline, breadcrumb sync, and List/Grid toggle", async () => {
    const port = createPortFromMock();
    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeWorkbench port={port} agents={TEST_AGENTS} channels={TEST_CHANNELS} />
      </StaticI18nProvider>
    ));

    // Starts in Overview view with bookmark-slip gallery
    expect(await screen.findByText(/2 bases · 7 docs · 1 default on/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Knowledge" })).toBeInTheDocument();

    // Select a base slip to enter Desk
    await fireEvent.click(screen.getByRole("button", { name: "Engineering Handbook" }));
    expect(await screen.findByRole("button", { name: /release-checklist\.txt/ })).toBeInTheDocument();

    // 224px folder outline starts open on desktop; toggle hide & show
    const folderAside = screen.getByRole("complementary", { name: "Folders" });
    expect(folderAside).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "Hide folder outline" }));
    expect(screen.queryByRole("complementary", { name: "Folders" })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Show folder outline" }));

    const restoredAside = screen.getByRole("complementary", { name: "Folders" });
    const archSelectBtn = within(restoredAside)
      .getAllByRole("button", { name: /^Architecture/ })
      .find((el) => !el.hasAttribute("aria-expanded"));
    expect(archSelectBtn).toBeDefined();
    if (archSelectBtn) await fireEvent.click(archSelectBtn);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /security-audit-2026\.pdf/ })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /release-checklist\.txt/ })).toBeNull();
    });

    // Click root crumb in breadcrumb to return to root
    const breadcrumb = screen.getByRole("navigation", { name: "Folder path" });
    await fireEvent.click(within(breadcrumb).getByRole("button", { name: "Engineering Handbook" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /release-checklist\.txt/ })).toBeInTheDocument();
    });

    // Toggle List -> Grid view
    await fireEvent.click(screen.getByRole("tab", { name: "Grid view" }));
    expect(screen.queryByRole("table")).toBeNull();
    await fireEvent.click(screen.getByRole("tab", { name: "List view" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();

    // Switch back to Overview via Desk top-left switcher ("All knowledge bases")
    const switcherBtn = screen.getByRole("button", { name: "Switch knowledge base" });
    fireEvent.pointerDown(switcherBtn, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(switcherBtn, { button: 0, pointerType: "mouse" });
    fireEvent.click(switcherBtn);

    const allBasesItem = await screen.findByRole("menuitem", { name: "All knowledge bases" });
    fireEvent.pointerDown(allBasesItem, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(allBasesItem, { button: 0, pointerType: "mouse" });
    fireEvent.click(allBasesItem);

    expect(await screen.findByRole("heading", { level: 1, name: "Knowledge" })).toBeInTheDocument();
  });

  it("supports 15+1 icon radiogroup Arrow key navigation, link URL preview, and empty-name focus validation", async () => {
    const port = createPortFromMock();
    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeWorkbench port={port} agents={TEST_AGENTS} channels={TEST_CHANNELS} />
      </StaticI18nProvider>
    ));

    await screen.findByRole("heading", { level: 1, name: "Knowledge" });
    const createButtons = screen.getAllByRole("button", { name: "New knowledge base" });
    const headerCreate = createButtons[0];
    expect(headerCreate).toBeDefined();
    if (headerCreate) await fireEvent.click(headerCreate);

    const dialog = await screen.findByRole("dialog", { name: "New knowledge base" });
    await waitFor(() => {
      expect(within(dialog).getByPlaceholderText("e.g. Support handbook")).toHaveFocus();
    });
    const radiogroup = within(dialog).getByRole("radiogroup", { name: "Icon" });
    const radios = within(radiogroup).getAllByRole("radio");
    expect(radios).toHaveLength(16);
    expect(radios[0]).toHaveAttribute("aria-checked", "true");

    // ArrowRight -> ArrowDown -> End -> Home roving focus & selection
    const firstRadio = radios[0];
    expect(firstRadio).toBeDefined();
    if (firstRadio) {
      firstRadio.focus();
      await fireEvent.keyDown(firstRadio, { key: "ArrowRight" });
    }
    expect(radios[1]).toHaveAttribute("aria-checked", "true");
    expect(radios[1]).toHaveFocus();

    const secondRadio = radios[1];
    if (secondRadio) await fireEvent.keyDown(secondRadio, { key: "ArrowDown" });
    expect(radios[9]).toHaveAttribute("aria-checked", "true");
    expect(radios[9]).toHaveFocus();

    const tenthRadio = radios[9];
    if (tenthRadio) await fireEvent.keyDown(tenthRadio, { key: "End" });
    const linkRadio = radios[15];
    expect(linkRadio).toHaveAttribute("aria-checked", "true");
    expect(linkRadio).toHaveFocus();

    // Selecting 16th "link" item expands URL input and updates 40x40 + 32x32 live previews
    const urlInput = await within(dialog).findByPlaceholderText("https://example.com/icon.png");
    await fireEvent.input(urlInput, { target: { value: "https://example.com/custom-icon.png" } });
    const previewImgs = within(dialog).getAllByRole("img");
    expect(previewImgs.length).toBeGreaterThanOrEqual(2);
    expect(previewImgs[0]).toHaveAttribute("src", "https://example.com/custom-icon.png");

    if (linkRadio) await fireEvent.keyDown(linkRadio, { key: "Home" });
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    expect(within(dialog).queryByPlaceholderText("https://example.com/icon.png")).toBeNull();

    // Submitting empty name marks input invalid, shows required error, and focuses Name input
    await fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    const nameInput = within(dialog).getByLabelText(/^Name/);
    expect(nameInput).toHaveAttribute("aria-invalid", "true");
    expect(await within(dialog).findByText("Enter a name for this knowledge base.")).toBeInTheDocument();
    await waitFor(() => {
      expect(nameInput).toHaveFocus();
    });

    await fireEvent.input(nameInput, { target: { value: "Product Specs" } });
    await fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Switch knowledge base" })).toHaveTextContent("Product Specs");
    });
  });

  it("keeps ready documents silent while exposing no_text_layer Enable OCR -> Engine OCR and failed Retry", async () => {
    const basePort = createPortFromMock();
    const rebuildSpy = vi.fn(basePort.rebuildDocument);
    const defaultDocs = await basePort.listDocuments({ kbId: "kb-engineering" });
    const embeddingDoc: KnowledgeDocument = {
      id: "doc-embedding-live",
      kbId: "kb-engineering",
      path: "vector-bench.md",
      filename: "vector-bench.md",
      title: "Vector Benchmark",
      isDir: false,
      origin: "user",
      userEdited: false,
      sourceKind: "upload",
      sourcePath: null,
      sourceStatus: "ok",
      blobRelPath: "cas/bench.md",
      mimeType: "text/markdown",
      contentHash: "hash-bench",
      byteSize: 4096,
      totalPages: null,
      noTextPages: 0,
      status: "embedding",
      progress: 64,
      chunkCount: 0,
      errorMessage: null,
      createdAt: 1_776_000_000_000,
      updatedAt: 1_776_000_000_000,
    };

    const port = createPortFromMock({ documents: [...defaultDocs, embeddingDoc] }, { rebuildDocument: rebuildSpy });

    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeWorkbench
          port={port}
          agents={TEST_AGENTS}
          channels={TEST_CHANNELS}
          deepLinkTarget={{ kbId: "kb-engineering" }}
        />
      </StaticI18nProvider>
    ));

    // Ready doc renders no status badge or label
    const checklistBtn = await screen.findByRole("button", { name: /release-checklist\.txt/ });
    const readyRow = checklistBtn.closest("tr");
    expect(readyRow).not.toBeNull();
    if (readyRow) {
      expect(within(readyRow).queryByText(/ready|就绪/iu)).toBeNull();
    }

    // Active embedding doc renders stage + percent
    expect(screen.getByText("Vectorizing")).toBeInTheDocument();
    expect(screen.getByText("64%")).toBeInTheDocument();

    // Failed doc renders short error + Retry
    const failedBtn = screen.getByRole("button", { name: /corrupt-export\.docx/ });
    const failedRow = failedBtn.closest("tr");
    expect(failedRow).not.toBeNull();
    if (failedRow) {
      await fireEvent.click(within(failedRow).getByRole("button", { name: "Retry" }));
      await waitFor(() => {
        expect(rebuildSpy).toHaveBeenCalledWith("doc-failed-docx");
      });
    }

    // no_text_layer doc renders "Enable OCR" which opens Engine Drawer at OCR section
    const scanBtn = await screen.findByRole("button", { name: /legacy-scan\.pdf/ });
    const scanRow = scanBtn.closest("tr");
    expect(scanRow).not.toBeNull();
    if (scanRow) {
      expect(within(scanRow).getByText("Scanned page, no readable text")).toBeInTheDocument();
      await fireEvent.click(within(scanRow).getByRole("button", { name: "Enable OCR" }));
    }

    const engineDialog = await screen.findByRole("dialog", { name: "Knowledge engine" });
    expect(
      await within(engineDialog).findByRole("switch", { name: "Recognize text in scans and images (OCR)" }),
    ).toBeInTheDocument();
  });

  it("validates cross-KB move destinations and displays same-embedding-model vector reuse hint", async () => {
    const basePort = createPortFromMock();
    const moveSpy = vi.fn(basePort.moveDocuments);
    const port: KnowledgePort = { ...basePort, moveDocuments: moveSpy };

    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeWorkbench
          port={port}
          agents={TEST_AGENTS}
          channels={TEST_CHANNELS}
          deepLinkTarget={{ kbId: "kb-engineering" }}
        />
      </StaticI18nProvider>
    ));

    const checklistBtn = await screen.findByRole("button", { name: /release-checklist\.txt/ });
    const row = checklistBtn.closest("tr");
    expect(row).not.toBeNull();
    if (!row) return;

    const moreBtn = within(row).getByRole("button", { name: "Document actions" });
    fireEvent.pointerDown(moreBtn, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(moreBtn, { button: 0, pointerType: "mouse" });
    fireEvent.click(moreBtn);

    const moveItem = await screen.findByRole("menuitem", { name: "Move" });
    fireEvent.pointerDown(moveItem, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(moveItem, { button: 0, pointerType: "mouse" });
    fireEvent.click(moveItem);

    const moveDialog = await screen.findByRole("dialog", { name: "Move release-checklist.txt" });
    const sameBaseRoot = await within(moveDialog).findByRole("button", { name: "Engineering Handbook" });
    expect(sameBaseRoot).toBeDisabled();

    const otherBaseRoot = within(moveDialog).getByRole("button", { name: /Operations & Policies/ });
    expect(otherBaseRoot).not.toBeDisabled();
    expect(within(moveDialog).getByText("Same model, vectors reusable")).toBeInTheDocument();
    await fireEvent.click(otherBaseRoot);

    expect(
      await within(moveDialog).findByText("Same embedding model: vectors will be reused without recomputing."),
    ).toBeInTheDocument();

    await fireEvent.click(within(moveDialog).getByRole("button", { name: "Move here" }));
    await waitFor(() => {
      expect(moveSpy).toHaveBeenCalledWith({
        docIds: ["doc-checklist"],
        targetKbId: "kb-operations",
        targetFolderPath: "",
      });
    });
  });

  it("disables note Save while clean and enables Save only after editing", async () => {
    const basePort = createPortFromMock();
    const updateNoteSpy = vi.fn(basePort.updateNote);
    const port: KnowledgePort = { ...basePort, updateNote: updateNoteSpy };

    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeWorkbench
          port={port}
          agents={TEST_AGENTS}
          channels={TEST_CHANNELS}
          deepLinkTarget={{ kbId: "kb-engineering" }}
        />
      </StaticI18nProvider>
    ));

    const checklistBtn = await screen.findByRole("button", { name: /release-checklist\.txt/ });
    const row = checklistBtn.closest("tr");
    expect(row).not.toBeNull();
    if (!row) return;

    const moreBtn = within(row).getByRole("button", { name: "Document actions" });
    fireEvent.pointerDown(moreBtn, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(moreBtn, { button: 0, pointerType: "mouse" });
    fireEvent.click(moreBtn);

    const editItem = await screen.findByRole("menuitem", { name: "Edit note" });
    fireEvent.pointerDown(editItem, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(editItem, { button: 0, pointerType: "mouse" });
    fireEvent.click(editItem);

    const drawer = await screen.findByRole("dialog", { name: "Edit note" });
    const contentField = await within(drawer).findByLabelText("Content");
    await waitFor(() => {
      expect(contentField).toHaveDisplayValue(/Release Checklist 2026-Q2/);
    });

    // Save button starts disabled while note has no uncommitted edits
    const saveBtn = within(drawer).getByRole("button", { name: "Save" });
    expect(saveBtn).toBeDisabled();
    expect(updateNoteSpy).not.toHaveBeenCalled();

    // Edit content -> Save becomes enabled and submits updateNote
    await fireEvent.input(contentField, { target: { value: "Updated release checklist body" } });
    expect(saveBtn).toBeEnabled();
    await fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(updateNoteSpy).toHaveBeenCalledOnce();
    });
    expect(updateNoteSpy.mock.calls[0]?.[0].content).toBe("Updated release checklist body");
  });

  it("opens embedded split-pane reader on >=1100px with prev/next, Ctrl+F findbar, and Esc close vs modal on <1100px", async () => {
    stubViewport({ desktopReader: true, narrow: false });
    const port = createPortFromMock();
    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeWorkbench
          port={port}
          agents={TEST_AGENTS}
          channels={TEST_CHANNELS}
          deepLinkTarget={{ kbId: "kb-engineering", docId: "doc-rag-spec", mode: "file" }}
        />
      </StaticI18nProvider>
    ));

    const reader = await screen.findByRole("region", { name: "Hybrid RAG Specification" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("region", { name: "Knowledge" })).toHaveAttribute("data-kb-reading", "true");
    expect(await within(reader).findByText(/CrewBot indexes workspace documents locally/)).toBeInTheDocument();

    // Ctrl+F opens floating findbar inside embedded reader, Escape closes findbar first, second Escape closes reader
    await fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    const findInput = await within(reader).findByPlaceholderText("Find text…");
    await fireEvent.input(findInput, { target: { value: "CITE_STRIP" } });
    expect(await within(reader).findByText("1 / 1")).toBeInTheDocument();

    await fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(within(reader).queryByPlaceholderText("Find text…")).toBeNull();
    });
    expect(screen.getByRole("region", { name: "Knowledge" })).toHaveAttribute("data-kb-reading", "true");

    await fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.getByRole("region", { name: "Knowledge" })).not.toHaveAttribute("data-kb-reading");
    });

    // Prev/Next document navigation inside embedded reader from root folder list
    await fireEvent.click(screen.getByRole("button", { name: /release-checklist\.txt/ }));
    const checklistReader = await screen.findByRole("region", { name: "Release Checklist" });
    await fireEvent.click(within(checklistReader).getByRole("button", { name: "Previous document" }));
    expect(await screen.findByRole("region", { name: "Legacy Hardware Diagram (Scanned)" })).toBeInTheDocument();

    cleanup();

    // <1100px falls back to modal preview with Outline tab & chunk jump
    stubViewport({ desktopReader: false, narrow: false });
    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeWorkbench
          port={port}
          agents={TEST_AGENTS}
          channels={TEST_CHANNELS}
          deepLinkTarget={{ kbId: "kb-engineering", docId: "doc-rag-spec", mode: "file" }}
        />
      </StaticI18nProvider>
    ));

    const modal = await screen.findByRole("dialog");
    expect(await within(modal).findByText(/CrewBot indexes workspace documents locally/)).toBeInTheDocument();

    await fireEvent.click(within(modal).getByRole("tab", { name: "Outline" }));
    const citationNode = await within(modal).findByRole("button", { name: /Citation Verification/ });
    await fireEvent.click(citationNode);

    await waitFor(() => {
      expect(within(modal).getByRole("tab", { name: "Chunks" })).toHaveAttribute("aria-selected", "true");
    });
    expect(await within(modal).findByText(/Unauthorized citations are logged as CITE_STRIP/)).toBeInTheDocument();
  });

  it("moves no_text_layer Enable OCR and failed Retry into More actions when embedded reader is open (>=1100px)", async () => {
    stubViewport({ desktopReader: true, narrow: false });
    const basePort = createPortFromMock();
    const rebuildSpy = vi.fn(basePort.rebuildDocument);
    const port: KnowledgePort = { ...basePort, rebuildDocument: rebuildSpy };

    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeWorkbench
          port={port}
          agents={TEST_AGENTS}
          channels={TEST_CHANNELS}
          deepLinkTarget={{ kbId: "kb-engineering", docId: "doc-rag-spec", mode: "file" }}
        />
      </StaticI18nProvider>
    ));

    await screen.findByRole("region", { name: "Hybrid RAG Specification" });
    expect(screen.getByRole("region", { name: "Knowledge" })).toHaveAttribute("data-kb-reading", "true");

    const scanBtn = await screen.findByRole("button", { name: /legacy-scan\.pdf/ });
    const scanRow = scanBtn.closest("tr");
    expect(scanRow).not.toBeNull();
    if (!scanRow) return;
    expect(within(scanRow).queryByRole("button", { name: "Enable OCR" })).toBeNull();

    const failedBtn = screen.getByRole("button", { name: /corrupt-export\.docx/ });
    const failedRow = failedBtn.closest("tr");
    expect(failedRow).not.toBeNull();
    if (!failedRow) return;
    expect(within(failedRow).queryByRole("button", { name: "Retry" })).toBeNull();

    // Opening More actions ("Document actions") on the failed row exposes Retry
    const failedMoreBtn = within(failedRow).getByRole("button", { name: "Document actions" });
    fireEvent.pointerDown(failedMoreBtn, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(failedMoreBtn, { button: 0, pointerType: "mouse" });
    fireEvent.click(failedMoreBtn);

    const retryItem = await screen.findByRole("menuitem", { name: "Retry" });
    fireEvent.pointerDown(retryItem, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(retryItem, { button: 0, pointerType: "mouse" });
    fireEvent.click(retryItem);
    await waitFor(() => {
      expect(rebuildSpy).toHaveBeenCalledWith("doc-failed-docx");
    });

    // Opening More actions ("Document actions") on the no_text_layer row exposes Enable OCR
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
    const freshScanRow = (await screen.findByRole("button", { name: /legacy-scan\.pdf/ })).closest("tr");
    expect(freshScanRow).not.toBeNull();
    if (!freshScanRow) return;
    const scanMoreBtn = within(freshScanRow).getByRole("button", { name: "Document actions" });
    fireEvent.pointerDown(scanMoreBtn, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(scanMoreBtn, { button: 0, pointerType: "mouse" });
    fireEvent.click(scanMoreBtn);

    const ocrItem = await screen.findByRole("menuitem", { name: "Enable OCR" });
    fireEvent.pointerDown(ocrItem, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(ocrItem, { button: 0, pointerType: "mouse" });
    fireEvent.click(ocrItem);

    const engineDialog = await screen.findByRole("dialog", { name: "Knowledge engine" });
    expect(
      await within(engineDialog).findByRole("switch", { name: "Recognize text in scans and images (OCR)" }),
    ).toBeInTheDocument();
  });

  it("runs Hit-Testing Playground (.ui-field-host bar, 4-row scores with '—' when Rerank off) and ACL/Audit external channel guard + detail dialog", async () => {
    const basePort = createPortFromMock({
      rerankFallbackWarning: "Rerank timed out; fell back to hybrid RRF order.",
    });
    const setBotKbsSpy = vi.fn(basePort.setBotKbs);
    const setChannelPolicySpy = vi.fn(basePort.setChannelPolicy);
    const port: KnowledgePort = {
      ...basePort,
      setBotKbs: setBotKbsSpy,
      setChannelPolicy: setChannelPolicySpy,
    };

    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeWorkbench
          port={port}
          agents={TEST_AGENTS}
          channels={TEST_CHANNELS}
          deepLinkTarget={{ kbId: "kb-engineering" }}
        />
      </StaticI18nProvider>
    ));

    await screen.findByRole("button", { name: "Switch knowledge base" });

    // Tab 2: Hit testing (query bar with mode tabs, Top-K stepper, and 4-row scores)
    await fireEvent.click(screen.getByRole("tab", { name: "Hit testing" }));
    const queryInput = await screen.findByPlaceholderText("Enter a test question or keywords…");
    expect(screen.getByRole("tab", { name: "Hybrid" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Increase Top K" })).toBeInTheDocument();
    await fireEvent.input(queryInput, { target: { value: "CITE_STRIP" } });
    await fireEvent.click(screen.getByRole("button", { name: "Test" }));

    expect(await screen.findByText(/Rerank timed out/)).toBeInTheDocument();
    expect((await screen.findAllByText("0.84")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("0.91").length).toBeGreaterThan(0);
    expect(screen.getAllByText("0.031").length).toBeGreaterThan(0);
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);

    // Tab 3: Permissions & audit
    await fireEvent.click(screen.getByRole("tab", { name: "Permissions & audit" }));
    expect(await screen.findByText("Alex")).toBeInTheDocument();
    expect(screen.getByText("Feishu · Engineering Support")).toBeInTheDocument();
    expect(screen.getByText("WeCom · External Customers")).toBeInTheDocument();

    // Toggle Researcher assistant switch -> calls setBotKbs and waits for reload to settle
    await fireEvent.click(screen.getByRole("switch", { name: "Researcher" }));
    await waitFor(() => {
      expect(setBotKbsSpy).toHaveBeenCalled();
    });
    expect(await screen.findByRole("switch", { name: "Researcher", checked: true })).toBeInTheDocument();

    // External channel policy Select disables ONLY INHERIT_BOT while DENY_ALL <-> RESTRICT_ALLOWLIST works
    const wecomTrigger = await screen.findByRole("button", { name: /WeCom · External Customers Policy/ });
    await fireEvent.keyDown(wecomTrigger, { key: "Enter" });
    const inheritOpt = await screen.findByRole("option", { name: /Inherit assistant/ });
    expect(inheritOpt).toHaveAttribute("aria-disabled", "true");
    expect(within(inheritOpt).getByText("Unavailable for external groups")).toBeInTheDocument();

    const allowlistOpt = screen.getByRole("option", { name: "Allowlist only" });
    await fireEvent.click(allowlistOpt);
    await waitFor(() => {
      expect(setChannelPolicySpy).toHaveBeenCalledWith(
        expect.objectContaining({
          channelId: "ch-wecom-sales",
          policyMode: "RESTRICT_ALLOWLIST",
          kbIds: ["kb-engineering"],
        }),
      );
    });

    // Audit filter "Blocked" hides Grant rows and View button opens detail Dialog
    expect((await screen.findAllByText("Grant")).length).toBeGreaterThanOrEqual(1);
    await fireEvent.click(screen.getByRole("tab", { name: "Blocked" }));
    expect(screen.queryAllByText("Grant")).toHaveLength(0);
    expect(screen.getByText("Citation stripped")).toBeInTheDocument();

    const viewBtns = screen.getAllByRole("button", { name: "View" });
    const firstView = viewBtns[0];
    expect(firstView).toBeDefined();
    if (firstView) await fireEvent.click(firstView);

    const detailDialog = await screen.findByRole("dialog", { name: "Audit event details" });
    expect(within(detailDialog).getByText(/channel_deny_all/)).toBeInTheDocument();
  });

  it("runs Engine Drawer 3-item radio list, ONNX download, live encode probe, OCR privacy notice, and destructive ConfirmDialog", async () => {
    const basePort = createPortFromMock();
    const reindexSpy = vi.fn(basePort.reindexAll);
    const testEmbeddingSpy = vi.fn(basePort.testEmbedding);
    const downloadSpy = vi.fn(basePort.downloadOnnxModel);
    const port: KnowledgePort = {
      ...basePort,
      reindexAll: reindexSpy,
      testEmbedding: testEmbeddingSpy,
      downloadOnnxModel: downloadSpy,
    };

    render(() => (
      <StaticI18nProvider locale="en">
        <KnowledgeWorkbench port={port} agents={TEST_AGENTS} channels={TEST_CHANNELS} />
      </StaticI18nProvider>
    ));

    await screen.findByRole("heading", { level: 1, name: "Knowledge" });
    await fireEvent.click(screen.getByRole("button", { name: "Engine settings" }));

    const drawer = await screen.findByRole("dialog", { name: "Knowledge engine" });
    const vectorGroup = await within(drawer).findByRole("radiogroup", { name: "Vector retrieval" });
    expect(within(vectorGroup).getAllByRole("radio")).toHaveLength(3);
    expect(await within(drawer).findByText("BGE Small ZH v1.5")).toBeInTheDocument();

    // Download second ModelScope preset
    const downloadButtons = within(drawer).getAllByRole("button", { name: "Download" });
    const firstDownload = downloadButtons[0];
    expect(firstDownload).toBeDefined();
    if (firstDownload) await fireEvent.click(firstDownload);
    await waitFor(() => {
      expect(downloadSpy).toHaveBeenCalledOnce();
    });

    // Live encode probe returns dim & latency for the newly selected Jina v2 (768d) preset
    await fireEvent.click(within(drawer).getByRole("button", { name: "Run probe" }));
    await waitFor(() => {
      expect(testEmbeddingSpy).toHaveBeenCalledOnce();
    });
    expect(await within(drawer).findByText("768d · 18 ms")).toBeInTheDocument();

    // Toggle Vision OCR -> shows privacy notice -> Save triggers destructive ConfirmDialog -> reindexAll
    const ocrSwitch = within(drawer).getByRole("switch", {
      name: "Recognize text in scans and images (OCR)",
    });
    await fireEvent.click(ocrSwitch);
    expect(await within(drawer).findByText("External data transfer notice")).toBeInTheDocument();

    await fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
    const confirmModal = await screen.findByRole("alertdialog", { name: "Rebuild all indexes?" });
    await fireEvent.click(within(confirmModal).getByRole("button", { name: "Rebuild & save" }));

    await waitFor(() => {
      expect(reindexSpy).toHaveBeenCalledOnce();
    });
  });

  it("renders Knowledge as a first-level PageRail entry when onKnowledge is supplied", async () => {
    const onKnowledge = vi.fn();
    render(() => (
      <StaticI18nProvider locale="en">
        <PageRail
          hidden={false}
          current="knowledge"
          expanded={true}
          showMoreMenu={false}
          pinned={["schedule", "usage", "library", "knowledge"]}
          onPinChange={() => undefined}
          usageRows={[]}
          onAgents={() => undefined}
          onLibrary={() => undefined}
          onKnowledge={onKnowledge}
        />
      </StaticI18nProvider>
    ));

    const nav = screen.getByRole("navigation", { name: "Pages" });
    const kbBtn = within(nav).getByRole("button", { name: "Knowledge" });
    expect(kbBtn).toHaveAttribute("aria-current", "page");
    await fireEvent.click(kbBtn);
    expect(onKnowledge).toHaveBeenCalledOnce();
  });
});
