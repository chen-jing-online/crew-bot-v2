import type {
  KnowledgeChunk,
  KnowledgeDocument,
  KnowledgeDocumentPreview,
  KnowledgeTocNode,
} from "@crewbot/contracts/knowledge";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  Badge,
  Button,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Dialog,
  Download,
  ExternalLink,
  FieldHost,
  IconButton,
  Input,
  ListTree,
  Maximize2,
  Minimize2,
  Search,
  Spinner,
  TriangleAlert,
  X,
} from "@crewbot/ui";
import { type CodeToken, fileCodeLanguage, highlightedCodeLines } from "@crewbot/ui/features/conversation/CodeBlock";
import { MarkdownFilePreview } from "@crewbot/ui/features/conversation/MarkdownFilePreview";
import { SpreadsheetFilePreview } from "@crewbot/ui/features/conversation/SpreadsheetFilePreview";
import { SlidingTabs } from "@crewbot/ui/sliding-tabs";
import { useText } from "@crewbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js";
import { createListVirtualizer } from "../../components/createListVirtualizer";
import {
  isImageKnowledgeDocument,
  isMarkdownKnowledgeFilename,
  isPdfKnowledgeDocument,
  isSpreadsheetKnowledgeDocument,
} from "./knowledge-folder";
import { EntryTypeIcon } from "./knowledge-icons";
import {
  extractKnowledgeMdOutline,
  type KnowledgeMdOutlineItem,
  stripFrontmatter,
  stripMdInlineMarks,
} from "./knowledge-outline";
import type { KnowledgePort } from "./knowledge-port";

export type KnowledgePreviewMode = "file" | "chunks" | "toc";

export interface KnowledgeDocumentPreviewBodyProps {
  port: KnowledgePort;
  docId: string;
  filename?: string | undefined;
  mimeType?: string | undefined;
  initialMode?: KnowledgePreviewMode | undefined;
  initialPage?: number | null | undefined;
  highlightChunkId?: string | null | undefined;
  onOpenLink?: ((url: string) => void) | undefined;
  onOpenInKnowledge?: (() => void) | undefined;
  headerActions?: JSX.Element | undefined;
  showHeader?: boolean | undefined;
}

export interface KnowledgeDocumentPreviewModalProps {
  open: boolean;
  port: KnowledgePort;
  doc: KnowledgeDocument | null;
  documents: readonly KnowledgeDocument[];
  initialMode?: KnowledgePreviewMode | undefined;
  initialPage?: number | null | undefined;
  highlightChunkId?: string | null | undefined;
  onSelectDoc: (doc: KnowledgeDocument) => void;
  onOpenLink?: ((url: string) => void) | undefined;
  onClose: () => void;
}

export interface KnowledgeDocumentReaderProps {
  port: KnowledgePort;
  doc: KnowledgeDocument;
  documents: readonly KnowledgeDocument[];
  initialMode?: KnowledgePreviewMode | undefined;
  initialPage?: number | null | undefined;
  highlightChunkId?: string | null | undefined;
  fullscreen?: boolean | undefined;
  onToggleFullscreen?: (() => void) | undefined;
  onSelectDoc: (doc: KnowledgeDocument) => void;
  onOpenLink?: ((url: string) => void) | undefined;
  onClose: () => void;
}

const HIGHLIGHT_LIMIT = 200_000;
const HIGHLIGHT_LINE_LIMIT = 5_000;

interface MdFindHit {
  node: Text;
  start: number;
}

function collectTextFindHits(host: HTMLElement, query: string): MdFindHit[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  const hits: MdFindHit[] = [];
  let node = walker.nextNode();
  while (node) {
    if (node instanceof Text) {
      const lower = (node.textContent ?? "").toLowerCase();
      let from = 0;
      while (from < lower.length) {
        const at = lower.indexOf(needle, from);
        if (at < 0) break;
        hits.push({ node, start: at });
        from = at + Math.max(1, needle.length);
      }
    }
    node = walker.nextNode();
  }
  return hits;
}

function clearDomFindHighlights(host: HTMLElement): void {
  const marks = host.querySelectorAll("mark.kb-find-mark");
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    parent.replaceChild(document.createTextNode(mark.textContent ?? ""), mark);
    parent.normalize();
  }
}

function applyDomFindHighlights(host: HTMLElement, query: string, activeIndex: number): number {
  clearDomFindHighlights(host);
  const needle = query.trim();
  const lowerNeedle = needle.toLowerCase();
  if (!lowerNeedle) return 0;

  const hits = collectTextFindHits(host, needle);
  if (hits.length === 0) return 0;

  // Group hits by text node and split backwards so earlier offsets remain valid.
  const createdMarks: HTMLElement[] = new Array(hits.length);
  const globalOrder = new Map<Text, { start: number; order: number }[]>();
  hits.forEach((hit, order) => {
    const list = globalOrder.get(hit.node) ?? [];
    list.push({ start: hit.start, order });
    globalOrder.set(hit.node, list);
  });

  for (const [textNode, offsets] of globalOrder) {
    for (let i = offsets.length - 1; i >= 0; i -= 1) {
      const item = offsets[i];
      if (!item) continue;
      const len = textNode.textContent?.length ?? 0;
      if (item.start + needle.length > len) continue;
      const after = textNode.splitText(item.start + needle.length);
      const matchNode = textNode.splitText(item.start);
      const mark = document.createElement("mark");
      mark.className = "kb-find-mark";
      mark.textContent = matchNode.textContent ?? "";
      matchNode.parentNode?.replaceChild(mark, matchNode);
      void after;
      createdMarks[item.order] = mark;
    }
  }

  const clamped = Math.min(Math.max(0, activeIndex), createdMarks.length - 1);
  const activeMark = createdMarks[clamped];
  if (activeMark) {
    activeMark.classList.add("kb-find-mark-current");
    activeMark.setAttribute("data-current", "true");
    activeMark.scrollIntoView?.({ behavior: "auto", block: "center" });
  }
  return createdMarks.length;
}

function updateActiveDomFindHighlight(host: HTMLElement, activeIndex: number): void {
  const marks = Array.from(host.querySelectorAll<HTMLElement>("mark.kb-find-mark"));
  if (marks.length === 0) return;
  const clamped = ((activeIndex % marks.length) + marks.length) % marks.length;
  marks.forEach((mark, idx) => {
    if (idx === clamped) {
      mark.classList.add("kb-find-mark-current");
      mark.setAttribute("data-current", "true");
      mark.scrollIntoView?.({ behavior: "auto", block: "center" });
    } else {
      mark.classList.remove("kb-find-mark-current");
      mark.removeAttribute("data-current");
    }
  });
}

function formatPageBadge(
  pageStart: number | null,
  pageEnd: number | null,
  t: ReturnType<typeof useText>["t"],
): string | null {
  if (pageStart === null || pageStart <= 0) return null;
  if (pageEnd !== null && pageEnd > pageStart) {
    return t("knowledge.preview.pageRange", { start: pageStart, end: pageEnd });
  }
  return t("knowledge.preview.pageSingle", { page: pageStart });
}

function formatChunkHeader(chunk: KnowledgeChunk, t: ReturnType<typeof useText>["t"]): string {
  const index = chunk.chunkIndex + 1;
  if (chunk.headingPath.trim()) {
    return t("knowledge.preview.chunkSectionHeader", { index, section: chunk.headingPath });
  }
  return t("knowledge.preview.chunkIndexShort", { index });
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

function KnowledgeCodePreview(props: { filename: string; text: string }) {
  const [tokens, setTokens] = createSignal<CodeToken[] | null>(null);
  let runId = 0;

  createEffect(
    () => ({ language: fileCodeLanguage(props.filename), text: props.text }),
    ({ language, text }) => {
      const current = ++runId;
      setTokens(null);
      if (language === "plain" || text.length > HIGHLIGHT_LIMIT) return;
      if (text.split("\n").some((line) => line.length > HIGHLIGHT_LINE_LIMIT)) return;
      void highlightedCodeLines(text, language).then((lines) => {
        if (current !== runId || !lines) return;
        setTokens(lines.flatMap((line, index) => (index === 0 ? line : [{ text: "\n" }, ...line])));
      });
      return () => {
        runId += 1;
      };
    },
  );

  return (
    <pre class="kb-preview-code">
      <Show when={tokens()} fallback={props.text}>
        {(highlighted) => (
          <For each={highlighted()}>{(token) => <span data-code-token={token.type}>{token.text}</span>}</For>
        )}
      </Show>
    </pre>
  );
}

/**
 * Reusable File / Chunks / TOC document previewer shared by the Knowledge Workbench modal,
 * chat right-hand `ConversationPanels` citation preview, and remote `WebWorkspace`.
 */
export function KnowledgeDocumentPreviewBody(props: KnowledgeDocumentPreviewBodyProps): JSX.Element {
  const { t, errorMessage } = useText();
  const [mode, setMode] = createSignal<KnowledgePreviewMode>(untrack(() => props.initialMode ?? "file"));
  const [targetPage, setTargetPage] = createSignal<number | null>(untrack(() => props.initialPage ?? null));
  const [activeChunkId, setActiveChunkId] = createSignal<string | null>(untrack(() => props.highlightChunkId ?? null));
  const [activeChunkIndex, setActiveChunkIndex] = createSignal<number | null>(null);

  const [preview, setPreview] = createSignal<KnowledgeDocumentPreview | null>(null);
  const [blobUrl, setBlobUrl] = createSignal<string | null>(null);
  const [spreadsheetBytes, setSpreadsheetBytes] = createSignal<Uint8Array | null>(null);
  const [loadingFile, setLoadingFile] = createSignal(true);
  const [fileError, setFileError] = createSignal<string | null>(null);

  const [chunks, setChunks] = createSignal<KnowledgeChunk[]>([]);
  const [chunksLoadedFor, setChunksLoadedFor] = createSignal<string | null>(null);
  const [loadingChunks, setLoadingChunks] = createSignal(false);
  const [chunksError, setChunksError] = createSignal<string | null>(null);

  const [tocNodes, setTocNodes] = createSignal<KnowledgeTocNode[]>([]);
  const [tocLoadedFor, setTocLoadedFor] = createSignal<string | null>(null);
  const [loadingToc, setLoadingToc] = createSignal(false);
  const [tocError, setTocError] = createSignal<string | null>(null);

  const [outlineOpen, setOutlineOpen] = createSignal(true);
  const [activeOutlineIndex, setActiveOutlineIndex] = createSignal(0);
  const [findOpen, setFindOpen] = createSignal(false);
  const [findQuery, setFindQuery] = createSignal("");
  const [findIndex, setFindIndex] = createSignal(0);
  const [findCount, setFindCount] = createSignal(0);

  let mdBodyRef: HTMLDivElement | undefined;
  let findInputRef: HTMLInputElement | undefined;
  let chunksScrollRef: HTMLDivElement | undefined;

  const resolvedFilename = () => preview()?.filename ?? props.filename ?? "";
  const resolvedMime = () => preview()?.mimeType ?? props.mimeType ?? "";
  const isPdf = () => isPdfKnowledgeDocument({ filename: resolvedFilename(), mimeType: resolvedMime() });
  const isImage = () => isImageKnowledgeDocument({ filename: resolvedFilename(), mimeType: resolvedMime() });
  const isSpreadsheet = () =>
    isSpreadsheetKnowledgeDocument({ filename: resolvedFilename(), mimeType: resolvedMime() });
  const isMarkdown = () => isMarkdownKnowledgeFilename(resolvedFilename());

  const mdOutline = createMemo<KnowledgeMdOutlineItem[]>(() => {
    const text = preview()?.text ?? "";
    return isMarkdown() && text.trim() ? extractKnowledgeMdOutline(text) : [];
  });

  const pdfSrc = createMemo(() => {
    const base = blobUrl();
    if (!base) return null;
    const page = targetPage();
    if (page !== null && page > 0 && !base.includes("#page=")) {
      return `${base}#page=${page}`;
    }
    return base;
  });

  const targetSource = createMemo(
    () => ({
      docId: props.docId,
      initialMode: props.initialMode ?? "file",
      initialPage: props.initialPage ?? null,
      highlightChunkId: props.highlightChunkId ?? null,
    }),
    {
      equals: (a, b) =>
        a.docId === b.docId &&
        a.initialMode === b.initialMode &&
        a.initialPage === b.initialPage &&
        a.highlightChunkId === b.highlightChunkId,
    },
  );

  // Sync mode/page/chunk when caller changes document or deep-link target.
  createEffect(targetSource, ({ initialMode, initialPage, highlightChunkId }) => {
    setMode(initialMode);
    setTargetPage(initialPage);
    setActiveChunkId(highlightChunkId);
    setActiveChunkIndex(null);
    setFindOpen(false);
    setFindQuery("");
    setFindIndex(0);
    setFindCount(0);
    setActiveOutlineIndex(0);
  });

  // Value-compared sources prevent object-signal parents (e.g. `<Show when={activeCitation()}>`)
  // from re-triggering document resets when switching citations within the same docId.
  const docSource = createMemo(
    () => ({
      docId: props.docId,
      port: props.port,
    }),
    {
      equals: (a, b) => a.docId === b.docId && a.port === b.port,
    },
  );

  // Load file preview & spreadsheet bytes whenever docId or port changes (resetting cached chunks/TOC).
  createEffect(docSource, ({ docId, port }) => {
    let active = true;
    const hintName = untrack(() => props.filename);
    const hintMime = untrack(() => props.mimeType);
    setLoadingFile(true);
    setFileError(null);
    setPreview(null);
    setBlobUrl(null);
    setSpreadsheetBytes(null);
    setChunks([]);
    setChunksLoadedFor(null);
    setTocNodes([]);
    setTocLoadedFor(null);

    void (async () => {
      try {
        const docPreview = await port.getDocumentPreview(docId);
        if (!active) return;
        setPreview(docPreview);
        const effectiveName = docPreview.filename || hintName || "";
        const effectiveMime = docPreview.mimeType || hintMime || "";
        if (isSpreadsheetKnowledgeDocument({ filename: effectiveName, mimeType: effectiveMime })) {
          const bytes = port.fetchDocumentBytes
            ? await port.fetchDocumentBytes(docId).catch(() => null)
            : await Promise.resolve(port.getDocumentBlobUrl(docId, null))
                .catch(() => null)
                .then((resolvedBlob) =>
                  resolvedBlob
                    ? fetch(resolvedBlob)
                        .then((res) => (res.ok ? res.arrayBuffer() : null))
                        .then((buf) => (buf ? new Uint8Array(buf) : null))
                        .catch(() => null)
                    : null,
                );
          if (active) setSpreadsheetBytes(bytes);
        }
      } catch (error) {
        if (active) {
          setFileError(errorMessage(error, t("knowledge.preview.loadFailed")));
        }
      } finally {
        if (active) setLoadingFile(false);
      }
    })();

    return () => {
      active = false;
    };
  });

  const blobSource = createMemo(
    () => ({
      docId: props.docId,
      port: props.port,
      page: targetPage(),
    }),
    {
      equals: (a, b) => a.docId === b.docId && a.port === b.port && a.page === b.page,
    },
  );

  // Resolve blob URL independently when docId, port, or targetPage changes so same-document
  // citation page switches never reset loaded chunks or TOC.
  createEffect(blobSource, ({ docId, port, page }) => {
    let active = true;
    void Promise.resolve(port.getDocumentBlobUrl(docId, page))
      .catch(() => null)
      .then((resolvedBlob) => {
        if (active) setBlobUrl(resolvedBlob);
      });
    return () => {
      active = false;
    };
  });

  const chunksLoadSource = createMemo(
    () => ({
      docId: props.docId,
      currentMode: mode(),
      port: props.port,
      loadedFor: chunksLoadedFor(),
    }),
    {
      equals: (a, b) =>
        a.docId === b.docId && a.currentMode === b.currentMode && a.port === b.port && a.loadedFor === b.loadedFor,
    },
  );

  // Load chunks lazily when switching to Chunks mode (or when a specific chunk is highlighted).
  createEffect(chunksLoadSource, ({ docId, currentMode, port, loadedFor }) => {
    if (currentMode !== "chunks" || loadedFor === docId) return;
    let active = true;
    setLoadingChunks(true);
    setChunksError(null);
    void port
      .listDocumentChunks({ docId, offset: 0, limit: 2_000 })
      .then((items) => {
        if (!active) return;
        setChunks(items);
        setChunksLoadedFor(docId);
        setLoadingChunks(false);
      })
      .catch((error) => {
        if (!active) return;
        setChunksError(errorMessage(error, t("knowledge.preview.loadFailed")));
        setLoadingChunks(false);
      });
    return () => {
      active = false;
    };
  });

  const tocLoadSource = createMemo(
    () => ({
      docId: props.docId,
      currentMode: mode(),
      port: props.port,
      loadedFor: tocLoadedFor(),
    }),
    {
      equals: (a, b) =>
        a.docId === b.docId && a.currentMode === b.currentMode && a.port === b.port && a.loadedFor === b.loadedFor,
    },
  );

  // Load TOC lazily when switching to Outline/TOC mode.
  createEffect(tocLoadSource, ({ docId, currentMode, port, loadedFor }) => {
    if (currentMode !== "toc" || loadedFor === docId) return;
    let active = true;
    setLoadingToc(true);
    setTocError(null);
    void port
      .getDocumentToc(docId)
      .then((nodes) => {
        if (!active) return;
        setTocNodes(nodes);
        setTocLoadedFor(docId);
        setLoadingToc(false);
      })
      .catch((error) => {
        if (!active) return;
        setTocError(errorMessage(error, t("knowledge.preview.loadFailed")));
        setLoadingToc(false);
      });
    return () => {
      active = false;
    };
  });

  // Virtualizer for Chunks tab.
  const chunkRows = createMemo(() => chunks().map((chunk) => ({ key: chunk.id, size: 132 })));
  const pinnedChunkIndex = createMemo(() => {
    const id = activeChunkId();
    if (id) {
      const found = chunks().findIndex((chunk) => chunk.id === id);
      if (found >= 0) return found;
    }
    const idx = activeChunkIndex();
    if (idx !== null) {
      const found = chunks().findIndex((chunk) => chunk.chunkIndex === idx);
      if (found >= 0) return found;
    }
    return -1;
  });

  const virtualizer = createListVirtualizer({
    rows: chunkRows,
    getScrollElement: () => chunksScrollRef,
    scrollMargin: () => 0,
    pinnedIndex: pinnedChunkIndex,
    overscan: 6,
  });

  createEffect(
    () => ({ currentMode: mode(), pinned: pinnedChunkIndex(), count: chunks().length }),
    ({ currentMode, pinned, count }) => {
      if (currentMode === "chunks" && pinned >= 0 && count > 0) {
        virtualizer.reveal(pinned, pinned);
      }
    },
  );

  // Ctrl/Cmd+F shortcut opens Markdown in-page find bar.
  createEffect(
    () => ({ currentMode: mode(), markdown: isMarkdown() }),
    ({ currentMode, markdown }) => {
      if (currentMode !== "file" || !markdown) return;
      const onKeyDown = (event: KeyboardEvent) => {
        if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "f") return;
        event.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => findInputRef?.focus());
      };
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    },
  );

  // Sync in-page Markdown find hits whenever query or rendered body updates.
  createEffect(
    () => ({ open: findOpen(), query: findQuery(), text: preview()?.text ?? "", loading: loadingFile() }),
    ({ open, query, loading }) => {
      if (!open || loading || !query.trim()) {
        if (mdBodyRef) clearDomFindHighlights(mdBodyRef);
        setFindCount(0);
        setFindIndex(0);
        return;
      }
      const frame = requestAnimationFrame(() => {
        if (!mdBodyRef) return;
        const count = applyDomFindHighlights(mdBodyRef, query, untrack(findIndex));
        setFindCount(count);
        setFindIndex((prev) => (count === 0 ? 0 : Math.min(prev, count - 1)));
      });
      return () => {
        cancelAnimationFrame(frame);
        if (mdBodyRef) clearDomFindHighlights(mdBodyRef);
      };
    },
  );

  function jumpFind(direction: 1 | -1): void {
    const query = findQuery().trim();
    if (!mdBodyRef || !query) return;
    const total = findCount() || applyDomFindHighlights(mdBodyRef, query, 0);
    setFindCount(total);
    if (total === 0) {
      setFindIndex(0);
      return;
    }
    const next = (((findIndex() + direction) % total) + total) % total;
    setFindIndex(next);
    updateActiveDomFindHighlight(mdBodyRef, next);
  }

  function scrollToOutlineItem(item: KnowledgeMdOutlineItem, index: number): void {
    setActiveOutlineIndex(index);
    if (!mdBodyRef) return;
    const headings = Array.from(mdBodyRef.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")).map((el) => ({
      el,
      text: stripMdInlineMarks(el.textContent ?? ""),
    }));
    const matches = headings.filter((entry) => entry.text === item.title);
    const target =
      matches[item.occurrence] ?? matches[0] ?? headings.find((entry) => entry.text.startsWith(item.title.slice(0, 8)));
    target?.el.scrollIntoView({ behavior: "auto", block: "start" });
  }

  function handleMarkdownScroll(): void {
    if (!mdBodyRef || mdOutline().length === 0) return;
    const headings = Array.from(mdBodyRef.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"));
    if (headings.length === 0) return;
    const scrollTop = mdBodyRef.scrollTop + 16;
    let active = 0;
    for (let i = 0; i < headings.length; i += 1) {
      const heading = headings[i];
      if (heading && heading.offsetTop <= scrollTop) active = i;
      else break;
    }
    setActiveOutlineIndex(Math.min(active, mdOutline().length - 1));
  }

  function jumpToTocNode(node: KnowledgeTocNode): void {
    if (isPdf() && node.startPage !== null && node.startPage > 0) {
      setTargetPage(node.startPage);
      setMode("file");
      return;
    }
    setActiveChunkId(null);
    setActiveChunkIndex(node.startChunk);
    setMode("chunks");
  }

  const canDownload = () => Boolean(props.port.downloadDocument && resolvedFilename());

  return (
    <div class="kb-preview-body" data-preview-fullscreen-root="">
      <Show when={props.showHeader !== false}>
        <header class="kb-preview-toolbar">
          <div class="kb-preview-toolbar-title">
            <span class="kb-preview-filename" dir="auto" title={resolvedFilename()}>
              {preview()?.title || resolvedFilename() || t("knowledge.preview.title")}
            </span>
          </div>
          <SlidingTabs.Root
            value={mode()}
            onChange={(next) => {
              if (next === "file" || next === "chunks" || next === "toc") setMode(next);
            }}
          >
            <SlidingTabs.List class="kb-segmented-tabs">
              <SlidingTabs.Trigger value="file">{t("knowledge.preview.tabFile")}</SlidingTabs.Trigger>
              <SlidingTabs.Trigger value="chunks">{t("knowledge.preview.tabChunks")}</SlidingTabs.Trigger>
              <SlidingTabs.Trigger value="toc">{t("knowledge.preview.tabToc")}</SlidingTabs.Trigger>
            </SlidingTabs.List>
          </SlidingTabs.Root>
          <div class="kb-preview-toolbar-actions">
            <Show when={canDownload()}>
              <IconButton
                variant="ghost"
                label={t("knowledge.preview.download")}
                onClick={() => {
                  const name = resolvedFilename();
                  if (name) void props.port.downloadDocument?.(props.docId, name);
                }}
              >
                <Download aria-hidden="true" />
              </IconButton>
            </Show>
            <Show when={props.onOpenInKnowledge}>
              {(openInKnowledge) => (
                <Button variant="outline" size="xs" type="button" onClick={() => openInKnowledge()()}>
                  <ExternalLink aria-hidden="true" />
                  <span>{t("knowledge.preview.openInKnowledge")}</span>
                </Button>
              )}
            </Show>
            {props.headerActions}
          </div>
        </header>
      </Show>

      <div class="kb-preview-stage">
        <Show when={mode() === "file"}>
          <Show
            when={!loadingFile()}
            fallback={
              <div class="kb-centered-state">
                <Spinner size="md" label={t("knowledge.preview.loading")} />
                <span class="kb-muted-copy">{t("knowledge.preview.loading")}</span>
              </div>
            }
          >
            <Show
              when={!fileError()}
              fallback={
                <Alert tone="danger" report={false} class="kb-inline-alert">
                  <AlertIcon>
                    <TriangleAlert />
                  </AlertIcon>
                  <AlertContent>
                    <AlertDescription>{fileError()}</AlertDescription>
                  </AlertContent>
                </Alert>
              }
            >
              <Show when={isPdf() && pdfSrc()}>
                {(src) => (
                  <iframe
                    class="kb-preview-pdf"
                    title={t("knowledge.preview.pdfTitle", { name: resolvedFilename() })}
                    src={src()}
                  />
                )}
              </Show>
              <Show when={!isPdf() && isImage() && blobUrl()}>
                {(src) => (
                  <div class="kb-preview-image-wrap">
                    <img class="kb-preview-image" src={src()} alt={resolvedFilename()} />
                  </div>
                )}
              </Show>
              <Show when={!isPdf() && !isImage() && isSpreadsheet() && spreadsheetBytes()}>
                {(bytes) => <SpreadsheetFilePreview class="kb-preview-spreadsheet" bytes={bytes()} />}
              </Show>
              <Show when={!isPdf() && !isImage() && !(isSpreadsheet() && spreadsheetBytes()) && isMarkdown()}>
                <div class="kb-md-preview-shell">
                  <div class="kb-md-preview-bar">
                    <Show when={mdOutline().length > 0}>
                      <IconButton
                        variant="ghost"
                        size="icon-xs"
                        label={t("knowledge.preview.toggleOutline")}
                        aria-pressed={outlineOpen() ? "true" : "false"}
                        onClick={() => setOutlineOpen((open) => !open)}
                      >
                        <ListTree aria-hidden="true" />
                      </IconButton>
                    </Show>
                    <div class="kb-md-preview-spacer" />
                    <Show
                      when={findOpen()}
                      fallback={
                        <IconButton
                          variant="ghost"
                          size="icon-xs"
                          label={t("knowledge.preview.findInPage")}
                          onClick={() => {
                            setFindOpen(true);
                            requestAnimationFrame(() => findInputRef?.focus());
                          }}
                        >
                          <Search aria-hidden="true" />
                        </IconButton>
                      }
                    >
                      <FieldHost class="kb-md-find-bar">
                        <Search class="kb-find-icon" aria-hidden="true" />
                        <Input
                          ref={(el) => {
                            findInputRef = el;
                          }}
                          size="sm"
                          class="kb-md-find-input"
                          value={findQuery()}
                          onValueChange={(val) => {
                            setFindQuery(val);
                            setFindIndex(0);
                          }}
                          placeholder={t("knowledge.preview.findPlaceholder")}
                          aria-label={t("knowledge.preview.findPlaceholder")}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              jumpFind(event.shiftKey ? -1 : 1);
                            } else if (event.key === "Escape") {
                              event.stopPropagation();
                              setFindOpen(false);
                              setFindQuery("");
                            }
                          }}
                        />
                        <span class="kb-md-find-count">
                          {findCount() === 0
                            ? t("knowledge.preview.findZero")
                            : t("knowledge.preview.findCount", {
                                current: Math.min(findIndex() + 1, findCount()),
                                total: findCount(),
                              })}
                        </span>
                        <IconButton
                          variant="ghost"
                          size="icon-xs"
                          label={t("knowledge.preview.findPrev")}
                          disabled={findCount() === 0}
                          onClick={() => jumpFind(-1)}
                        >
                          <ChevronUp aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          variant="ghost"
                          size="icon-xs"
                          label={t("knowledge.preview.findNext")}
                          disabled={findCount() === 0}
                          onClick={() => jumpFind(1)}
                        >
                          <ChevronDown aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          variant="ghost"
                          size="icon-xs"
                          label={t("knowledge.preview.findClose")}
                          onClick={() => {
                            setFindOpen(false);
                            setFindQuery("");
                          }}
                        >
                          <X aria-hidden="true" />
                        </IconButton>
                      </FieldHost>
                    </Show>
                  </div>
                  <div class="kb-md-preview-grid">
                    <Show when={outlineOpen() && mdOutline().length > 0}>
                      <nav class="kb-md-outline" aria-label={t("knowledge.preview.tabToc")}>
                        <For each={mdOutline()}>
                          {(item, index) => (
                            <Button
                              variant="ghost"
                              size="xs"
                              type="button"
                              class={
                                index() === activeOutlineIndex()
                                  ? "kb-md-outline-item kb-md-outline-item-active"
                                  : "kb-md-outline-item"
                              }
                              data-level={item.level}
                              title={item.title}
                              onClick={() => scrollToOutlineItem(item, index())}
                            >
                              <span class="kb-truncate">{item.title}</span>
                            </Button>
                          )}
                        </For>
                      </nav>
                    </Show>
                    <div
                      ref={(el) => {
                        mdBodyRef = el;
                      }}
                      class="kb-md-preview-scroll"
                      onScroll={handleMarkdownScroll}
                    >
                      <MarkdownFilePreview
                        class="kb-preview-markdown"
                        renderedClass="message-markdown"
                        statusClass="kb-preview-status"
                        truncatedClass="kb-preview-truncated"
                        body={stripFrontmatter(preview()?.text ?? "")}
                        truncated={preview()?.truncated}
                        agents={[]}
                        onSelectAgent={() => undefined}
                        onOpenLink={(url) => props.onOpenLink?.(url)}
                        onOpenSharedFile={() => undefined}
                      />
                    </div>
                  </div>
                </div>
              </Show>
              <Show when={!isPdf() && !isImage() && !(isSpreadsheet() && spreadsheetBytes()) && !isMarkdown()}>
                <div class="kb-preview-text-scroll">
                  <Show
                    when={(preview()?.text ?? "").length > 0}
                    fallback={<p class="kb-muted-copy">{t("knowledge.preview.noContent")}</p>}
                  >
                    <KnowledgeCodePreview filename={resolvedFilename()} text={preview()?.text ?? ""} />
                    <Show when={preview()?.truncated}>
                      <p class="kb-preview-truncated">{t("knowledge.preview.truncated")}</p>
                    </Show>
                  </Show>
                </div>
              </Show>
            </Show>
          </Show>
        </Show>

        <Show when={mode() === "chunks"}>
          <Show
            when={!loadingChunks()}
            fallback={
              <div class="kb-centered-state">
                <Spinner size="md" label={t("knowledge.preview.loading")} />
              </div>
            }
          >
            <Show
              when={!chunksError()}
              fallback={
                <Alert tone="danger" report={false} class="kb-inline-alert">
                  <AlertIcon>
                    <TriangleAlert />
                  </AlertIcon>
                  <AlertContent>
                    <AlertDescription>{chunksError()}</AlertDescription>
                  </AlertContent>
                </Alert>
              }
            >
              <Show
                when={chunks().length > 0}
                fallback={
                  <div class="kb-centered-state">
                    <p class="kb-muted-copy">{t("knowledge.preview.chunksEmpty")}</p>
                  </div>
                }
              >
                <div
                  ref={(el) => {
                    chunksScrollRef = el;
                  }}
                  class="kb-chunks-scroll"
                >
                  <div class="kb-chunks-virtual-inner" style={{ height: `${virtualizer.totalSize()}px` }}>
                    <For each={virtualizer.items()}>
                      {(virtualItem) => {
                        const chunk = () => chunks()[virtualItem.index];
                        return (
                          <Show when={chunk()}>
                            {(entry) => {
                              const highlighted = () =>
                                entry().id === activeChunkId() || entry().chunkIndex === activeChunkIndex();
                              const pageLabel = () => formatPageBadge(entry().pageStart, entry().pageEnd, t);
                              return (
                                <div
                                  ref={virtualizer.measureElement}
                                  data-index={virtualItem.index}
                                  class="kb-chunk-virtual-row"
                                  style={{ transform: `translateY(${virtualItem.start}px)` }}
                                >
                                  <article
                                    class={
                                      highlighted()
                                        ? "kb-preview-chunk-item kb-chunk-card kb-chunk-card-active"
                                        : "kb-preview-chunk-item kb-chunk-card"
                                    }
                                    data-highlighted={highlighted() ? "true" : "false"}
                                  >
                                    <header class="kb-chunk-card-head">
                                      <span class="kb-chunk-index">{formatChunkHeader(entry(), t)}</span>
                                      <Show when={pageLabel()}>
                                        {(label) => <Badge variant="outline">{label()}</Badge>}
                                      </Show>
                                      <Badge variant="secondary">
                                        {t("knowledge.preview.chunkTokens", { count: entry().tokenCount })}
                                      </Badge>
                                    </header>
                                    <pre class="kb-chunk-content">{entry().content}</pre>
                                  </article>
                                </div>
                              );
                            }}
                          </Show>
                        );
                      }}
                    </For>
                  </div>
                </div>
              </Show>
            </Show>
          </Show>
        </Show>

        <Show when={mode() === "toc"}>
          <Show
            when={!loadingToc()}
            fallback={
              <div class="kb-centered-state">
                <Spinner size="md" label={t("knowledge.preview.loading")} />
              </div>
            }
          >
            <Show
              when={!tocError()}
              fallback={
                <Alert tone="danger" report={false} class="kb-inline-alert">
                  <AlertIcon>
                    <TriangleAlert />
                  </AlertIcon>
                  <AlertContent>
                    <AlertDescription>{tocError()}</AlertDescription>
                  </AlertContent>
                </Alert>
              }
            >
              <Show
                when={tocNodes().length > 0}
                fallback={
                  <div class="kb-centered-state">
                    <p class="kb-muted-copy">{t("knowledge.preview.tocEmpty")}</p>
                  </div>
                }
              >
                <nav class="kb-toc-list" aria-label={t("knowledge.preview.tabToc")}>
                  <For each={tocNodes()}>
                    {(node) => {
                      const pageLabel = () => formatPageBadge(node.startPage, node.endPage, t);
                      return (
                        <Button
                          variant="ghost"
                          type="button"
                          class="kb-toc-item"
                          data-level={node.level}
                          onClick={() => jumpToTocNode(node)}
                        >
                          <span class="kb-toc-item-title kb-truncate">{node.title}</span>
                          <span class="kb-toc-item-meta">
                            <Show when={pageLabel()}>{(label) => <Badge variant="outline">{label()}</Badge>}</Show>
                            <Badge variant="secondary">
                              {t("knowledge.preview.chunkIndex", { index: node.startChunk + 1 })}
                            </Badge>
                          </span>
                        </Button>
                      );
                    }}
                  </For>
                </nav>
              </Show>
            </Show>
          </Show>
        </Show>
      </div>
    </div>
  );
}

/**
 * Embedded side-by-side split-pane Document Reader for desktop `>= 1100px` (`KnowledgeWorkbench`).
 * Features 48px header (`⌃ ⌄`, glyph + filename, `原文 | 切片 {N} | 目录`, `⤓ ⤢ ✕`),
 * centered 560px paper column with page indicator, 176px right outline, `Ctrl+F` `.ui-field-host` findbar,
 * virtualized chunks with hairline dividers, and Escape / ArrowLeft / ArrowRight keyboard navigation.
 */
export function KnowledgeDocumentReader(props: KnowledgeDocumentReaderProps): JSX.Element {
  const { t, errorMessage } = useText();
  const [mode, setMode] = createSignal<KnowledgePreviewMode>(untrack(() => props.initialMode ?? "file"));
  const [targetPage, setTargetPage] = createSignal<number | null>(untrack(() => props.initialPage ?? null));
  const [activeChunkId, setActiveChunkId] = createSignal<string | null>(untrack(() => props.highlightChunkId ?? null));
  const [activeChunkIndex, setActiveChunkIndex] = createSignal<number | null>(null);
  const [localFullscreen, setLocalFullscreen] = createSignal(false);

  const [preview, setPreview] = createSignal<KnowledgeDocumentPreview | null>(null);
  const [blobUrl, setBlobUrl] = createSignal<string | null>(null);
  const [spreadsheetBytes, setSpreadsheetBytes] = createSignal<Uint8Array | null>(null);
  const [loadingFile, setLoadingFile] = createSignal(true);
  const [fileError, setFileError] = createSignal<string | null>(null);

  const [chunks, setChunks] = createSignal<KnowledgeChunk[]>([]);
  const [chunksLoadedFor, setChunksLoadedFor] = createSignal<string | null>(null);
  const [loadingChunks, setLoadingChunks] = createSignal(false);
  const [chunksError, setChunksError] = createSignal<string | null>(null);

  const [tocNodes, setTocNodes] = createSignal<KnowledgeTocNode[]>([]);
  const [tocLoadedFor, setTocLoadedFor] = createSignal<string | null>(null);
  const [loadingToc, setLoadingToc] = createSignal(false);
  const [tocError, setTocError] = createSignal<string | null>(null);

  const [activeOutlineIndex, setActiveOutlineIndex] = createSignal(0);
  const [findOpen, setFindOpen] = createSignal(false);
  const [findQuery, setFindQuery] = createSignal("");
  const [findIndex, setFindIndex] = createSignal(0);
  const [findCount, setFindCount] = createSignal(0);

  let paperHostRef: HTMLDivElement | undefined;
  let paperScrollRef: HTMLDivElement | undefined;
  let findInputRef: HTMLInputElement | undefined;
  let chunksScrollRef: HTMLDivElement | undefined;

  const isFullscreen = () => props.fullscreen ?? localFullscreen();
  function toggleFullscreen(): void {
    if (props.onToggleFullscreen) props.onToggleFullscreen();
    else setLocalFullscreen((prev) => !prev);
  }

  const previewableDocs = createMemo(() => props.documents.filter((item) => !item.isDir));
  const currentDocIndex = createMemo(() => previewableDocs().findIndex((item) => item.id === props.doc.id));

  const resolvedFilename = () => preview()?.filename ?? props.doc.filename;
  const resolvedMime = () => preview()?.mimeType ?? props.doc.mimeType;
  const isPdf = () => isPdfKnowledgeDocument({ filename: resolvedFilename(), mimeType: resolvedMime() });
  const isImage = () => isImageKnowledgeDocument({ filename: resolvedFilename(), mimeType: resolvedMime() });
  const isSpreadsheet = () =>
    isSpreadsheetKnowledgeDocument({ filename: resolvedFilename(), mimeType: resolvedMime() });
  const isMarkdown = () => isMarkdownKnowledgeFilename(resolvedFilename());

  const mdOutline = createMemo<KnowledgeMdOutlineItem[]>(() => {
    const text = preview()?.text ?? "";
    return isMarkdown() && text.trim() ? extractKnowledgeMdOutline(text) : [];
  });

  interface RightOutlineEntry {
    key: string;
    level: number;
    title: string;
    mdItem: KnowledgeMdOutlineItem | null;
    tocNode: KnowledgeTocNode | null;
  }

  const rightOutlineItems = createMemo<RightOutlineEntry[]>(() => {
    if (mdOutline().length > 0) {
      return mdOutline().map((item, idx) => ({
        key: `md-${idx}-${item.title}`,
        level: item.level,
        title: item.title,
        mdItem: item,
        tocNode: null,
      }));
    }
    return tocNodes().map((node) => ({
      key: node.id,
      level: node.level,
      title: node.title,
      mdItem: null,
      tocNode: node,
    }));
  });

  const totalPages = () => {
    const pages = props.doc.totalPages;
    return pages !== null && pages > 0 ? pages : 1;
  };

  const currentPage = () => {
    const page = targetPage();
    if (page !== null && page > 0) return Math.min(page, totalPages());
    return 1;
  };

  const pdfSrc = createMemo(() => {
    const base = blobUrl();
    if (!base) return null;
    const page = currentPage();
    if (page > 0 && !base.includes("#page=")) {
      return `${base}#page=${page}`;
    }
    return base;
  });

  const effectiveChunkCount = () => {
    if (chunksLoadedFor() === props.doc.id) return chunks().length;
    return props.doc.chunkCount;
  };

  const targetSource = createMemo(
    () => ({
      docId: props.doc.id,
      initialMode: props.initialMode ?? "file",
      initialPage: props.initialPage ?? null,
      highlightChunkId: props.highlightChunkId ?? null,
    }),
    {
      equals: (a, b) =>
        a.docId === b.docId &&
        a.initialMode === b.initialMode &&
        a.initialPage === b.initialPage &&
        a.highlightChunkId === b.highlightChunkId,
    },
  );

  createEffect(targetSource, ({ initialMode, initialPage, highlightChunkId }) => {
    setMode(initialMode);
    setTargetPage(initialPage);
    setActiveChunkId(highlightChunkId);
    setActiveChunkIndex(null);
    setFindOpen(false);
    setFindQuery("");
    setFindIndex(0);
    setFindCount(0);
    setActiveOutlineIndex(0);
  });

  const docSource = createMemo(
    () => ({
      docId: props.doc.id,
      port: props.port,
    }),
    {
      equals: (a, b) => a.docId === b.docId && a.port === b.port,
    },
  );

  createEffect(docSource, ({ docId, port }) => {
    let active = true;
    const hintName = untrack(() => props.doc.filename);
    const hintMime = untrack(() => props.doc.mimeType);
    setLoadingFile(true);
    setFileError(null);
    setPreview(null);
    setBlobUrl(null);
    setSpreadsheetBytes(null);
    setChunks([]);
    setChunksLoadedFor(null);
    setTocNodes([]);
    setTocLoadedFor(null);

    void (async () => {
      try {
        const emptyToc: KnowledgeTocNode[] = [];
        const [docPreview, docToc] = await Promise.all([
          port.getDocumentPreview(docId),
          port.getDocumentToc(docId).catch(() => emptyToc),
        ]);
        if (!active) return;
        setPreview(docPreview);
        setTocNodes(docToc);
        setTocLoadedFor(docId);
        const effectiveName = docPreview.filename || hintName || "";
        const effectiveMime = docPreview.mimeType || hintMime || "";
        if (isSpreadsheetKnowledgeDocument({ filename: effectiveName, mimeType: effectiveMime })) {
          const bytes = port.fetchDocumentBytes
            ? await port.fetchDocumentBytes(docId).catch(() => null)
            : await Promise.resolve(port.getDocumentBlobUrl(docId, null))
                .catch(() => null)
                .then((resolvedBlob) =>
                  resolvedBlob
                    ? fetch(resolvedBlob)
                        .then((res) => (res.ok ? res.arrayBuffer() : null))
                        .then((buf) => (buf ? new Uint8Array(buf) : null))
                        .catch(() => null)
                    : null,
                );
          if (active) setSpreadsheetBytes(bytes);
        }
      } catch (error) {
        if (active) {
          setFileError(errorMessage(error, t("knowledge.preview.loadFailed")));
        }
      } finally {
        if (active) setLoadingFile(false);
      }
    })();

    return () => {
      active = false;
    };
  });

  const blobSource = createMemo(
    () => ({
      docId: props.doc.id,
      port: props.port,
      page: targetPage(),
    }),
    {
      equals: (a, b) => a.docId === b.docId && a.port === b.port && a.page === b.page,
    },
  );

  createEffect(blobSource, ({ docId, port, page }) => {
    let active = true;
    void Promise.resolve(port.getDocumentBlobUrl(docId, page))
      .catch(() => null)
      .then((resolvedBlob) => {
        if (active) setBlobUrl(resolvedBlob);
      });
    return () => {
      active = false;
    };
  });

  const chunksLoadSource = createMemo(
    () => ({
      docId: props.doc.id,
      currentMode: mode(),
      port: props.port,
      loadedFor: chunksLoadedFor(),
    }),
    {
      equals: (a, b) =>
        a.docId === b.docId && a.currentMode === b.currentMode && a.port === b.port && a.loadedFor === b.loadedFor,
    },
  );

  createEffect(chunksLoadSource, ({ docId, currentMode, port, loadedFor }) => {
    if (currentMode !== "chunks" || loadedFor === docId) return;
    let active = true;
    setLoadingChunks(true);
    setChunksError(null);
    void port
      .listDocumentChunks({ docId, offset: 0, limit: 2_000 })
      .then((items) => {
        if (!active) return;
        setChunks(items);
        setChunksLoadedFor(docId);
        setLoadingChunks(false);
      })
      .catch((error) => {
        if (!active) return;
        setChunksError(errorMessage(error, t("knowledge.preview.loadFailed")));
        setLoadingChunks(false);
      });
    return () => {
      active = false;
    };
  });

  const tocLoadSource = createMemo(
    () => ({
      docId: props.doc.id,
      currentMode: mode(),
      port: props.port,
      loadedFor: tocLoadedFor(),
    }),
    {
      equals: (a, b) =>
        a.docId === b.docId && a.currentMode === b.currentMode && a.port === b.port && a.loadedFor === b.loadedFor,
    },
  );

  createEffect(tocLoadSource, ({ docId, currentMode, port, loadedFor }) => {
    if (currentMode !== "toc" || loadedFor === docId) return;
    let active = true;
    setLoadingToc(true);
    setTocError(null);
    void port
      .getDocumentToc(docId)
      .then((nodes) => {
        if (!active) return;
        setTocNodes(nodes);
        setTocLoadedFor(docId);
        setLoadingToc(false);
      })
      .catch((error) => {
        if (!active) return;
        setTocError(errorMessage(error, t("knowledge.preview.loadFailed")));
        setLoadingToc(false);
      });
    return () => {
      active = false;
    };
  });

  const chunkRows = createMemo(() => chunks().map((chunk) => ({ key: chunk.id, size: 120 })));
  const pinnedChunkIndex = createMemo(() => {
    const id = activeChunkId();
    if (id) {
      const found = chunks().findIndex((chunk) => chunk.id === id);
      if (found >= 0) return found;
    }
    const idx = activeChunkIndex();
    if (idx !== null) {
      const found = chunks().findIndex((chunk) => chunk.chunkIndex === idx);
      if (found >= 0) return found;
    }
    return -1;
  });

  const virtualizer = createListVirtualizer({
    rows: chunkRows,
    getScrollElement: () => chunksScrollRef,
    scrollMargin: () => 0,
    pinnedIndex: pinnedChunkIndex,
    overscan: 6,
  });

  createEffect(
    () => ({ currentMode: mode(), pinned: pinnedChunkIndex(), count: chunks().length }),
    ({ currentMode, pinned, count }) => {
      if (currentMode === "chunks" && pinned >= 0 && count > 0) {
        virtualizer.reveal(pinned, pinned);
      }
    },
  );

  // Keyboard shortcuts: Ctrl/Cmd+F opens findbar, Escape closes findbar/reader, ArrowLeft/ArrowRight navigates docs.
  createEffect(
    () => ({ currentMode: mode(), findBarOpen: findOpen(), idx: currentDocIndex(), total: previewableDocs().length }),
    ({ currentMode, findBarOpen, idx, total }) => {
      const onKeyDown = (event: KeyboardEvent) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
          if (currentMode !== "file") return;
          event.preventDefault();
          setFindOpen(true);
          requestAnimationFrame(() => findInputRef?.focus());
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          if (findBarOpen) {
            setFindOpen(false);
            setFindQuery("");
          } else {
            props.onClose();
          }
          return;
        }
        if (isEditableKeyboardTarget(event.target)) return;
        if (event.key === "ArrowLeft" && idx > 0) {
          const prev = previewableDocs()[idx - 1];
          if (prev) {
            event.preventDefault();
            props.onSelectDoc(prev);
          }
        } else if (event.key === "ArrowRight" && idx >= 0 && idx < total - 1) {
          const next = previewableDocs()[idx + 1];
          if (next) {
            event.preventDefault();
            props.onSelectDoc(next);
          }
        }
      };
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    },
  );

  // Apply text highlights inside paperHostRef whenever find query or rendered document changes.
  createEffect(
    () => ({
      open: findOpen(),
      query: findQuery(),
      text: preview()?.text ?? "",
      loading: loadingFile(),
      currentMode: mode(),
    }),
    ({ open, query, loading, currentMode }) => {
      if (!open || loading || currentMode !== "file" || !query.trim()) {
        if (paperHostRef) clearDomFindHighlights(paperHostRef);
        setFindCount(0);
        setFindIndex(0);
        return;
      }
      const frame = requestAnimationFrame(() => {
        if (!paperHostRef) return;
        const count = applyDomFindHighlights(paperHostRef, query, untrack(findIndex));
        setFindCount(count);
        setFindIndex((prev) => (count === 0 ? 0 : Math.min(prev, count - 1)));
      });
      return () => {
        cancelAnimationFrame(frame);
        if (paperHostRef) clearDomFindHighlights(paperHostRef);
      };
    },
  );

  function jumpFind(direction: 1 | -1): void {
    const query = findQuery().trim();
    if (!paperHostRef || !query) return;
    const total = findCount() || applyDomFindHighlights(paperHostRef, query, 0);
    setFindCount(total);
    if (total === 0) {
      setFindIndex(0);
      return;
    }
    const next = (((findIndex() + direction) % total) + total) % total;
    setFindIndex(next);
    updateActiveDomFindHighlight(paperHostRef, next);
  }

  function handlePaperScroll(): void {
    if (!paperScrollRef || !paperHostRef || mdOutline().length === 0) return;
    const headings = Array.from(paperHostRef.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"));
    if (headings.length === 0) return;
    const scrollTop = paperScrollRef.scrollTop + 24;
    let active = 0;
    for (let i = 0; i < headings.length; i += 1) {
      const heading = headings[i];
      if (heading && heading.offsetTop <= scrollTop) active = i;
      else break;
    }
    setActiveOutlineIndex(Math.min(active, mdOutline().length - 1));
  }

  function jumpToRightOutlineItem(
    entry: {
      mdItem: KnowledgeMdOutlineItem | null;
      tocNode: KnowledgeTocNode | null;
    },
    index: number,
  ): void {
    setActiveOutlineIndex(index);
    if (entry.mdItem && paperHostRef) {
      const headings = Array.from(paperHostRef.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")).map((el) => ({
        el,
        text: stripMdInlineMarks(el.textContent ?? ""),
      }));
      const matches = headings.filter((h) => h.text === entry.mdItem?.title);
      const target =
        matches[entry.mdItem.occurrence] ??
        matches[0] ??
        headings.find((h) => h.text.startsWith((entry.mdItem?.title ?? "").slice(0, 8)));
      target?.el.scrollIntoView({ behavior: "auto", block: "start" });
      return;
    }
    if (entry.tocNode) {
      jumpToTocNode(entry.tocNode);
    }
  }

  function jumpToTocNode(node: KnowledgeTocNode): void {
    if (isPdf() && node.startPage !== null && node.startPage > 0) {
      setTargetPage(node.startPage);
      setMode("file");
      return;
    }
    setActiveChunkId(null);
    setActiveChunkIndex(node.startChunk);
    setMode("chunks");
  }

  const canDownload = () => Boolean(props.port.downloadDocument && resolvedFilename());
  const canFindInPage = () => mode() === "file" && !isPdf() && !isImage() && !isSpreadsheet();

  return (
    <section
      class="kb-reader"
      data-fullscreen={isFullscreen() ? "true" : "false"}
      aria-label={preview()?.title || resolvedFilename() || t("knowledge.preview.title")}
    >
      <header class="kb-reader-head">
        <div class="kb-reader-nav-group">
          <IconButton
            variant="ghost"
            size="icon-xs"
            label={t("knowledge.preview.prevDoc")}
            disabled={currentDocIndex() <= 0}
            onClick={() => {
              const prev = previewableDocs()[currentDocIndex() - 1];
              if (prev) props.onSelectDoc(prev);
            }}
          >
            <ChevronUp aria-hidden="true" />
          </IconButton>
          <IconButton
            variant="ghost"
            size="icon-xs"
            label={t("knowledge.preview.nextDoc")}
            disabled={currentDocIndex() < 0 || currentDocIndex() >= previewableDocs().length - 1}
            onClick={() => {
              const next = previewableDocs()[currentDocIndex() + 1];
              if (next) props.onSelectDoc(next);
            }}
          >
            <ChevronDown aria-hidden="true" />
          </IconButton>
        </div>

        <EntryTypeIcon doc={props.doc} class="kb-reader-glyph" />
        <span class="kb-reader-title kb-truncate" dir="auto" title={resolvedFilename()}>
          {preview()?.title || resolvedFilename()}
        </span>

        <div class="kb-reader-spacer" />

        <SlidingTabs.Root
          value={mode()}
          onChange={(next) => {
            if (next === "file" || next === "chunks" || next === "toc") setMode(next);
          }}
        >
          <SlidingTabs.List class="kb-segmented-tabs kb-reader-tabs">
            <SlidingTabs.Trigger value="file">{t("knowledge.preview.tabOriginal")}</SlidingTabs.Trigger>
            <SlidingTabs.Trigger value="chunks">
              {effectiveChunkCount() > 0
                ? t("knowledge.preview.tabChunksCount", { count: effectiveChunkCount() })
                : t("knowledge.preview.tabChunks")}
            </SlidingTabs.Trigger>
            <SlidingTabs.Trigger value="toc">{t("knowledge.preview.tabToc")}</SlidingTabs.Trigger>
          </SlidingTabs.List>
        </SlidingTabs.Root>

        <div class="kb-reader-actions">
          <Show when={canFindInPage()}>
            <IconButton
              variant="ghost"
              size="icon-xs"
              label={t("knowledge.preview.findInPage")}
              aria-pressed={findOpen() ? "true" : "false"}
              onClick={() => {
                const next = !findOpen();
                setFindOpen(next);
                if (next) requestAnimationFrame(() => findInputRef?.focus());
                else setFindQuery("");
              }}
            >
              <Search aria-hidden="true" />
            </IconButton>
          </Show>
          <Show when={canDownload()}>
            <IconButton
              variant="ghost"
              size="icon-xs"
              label={t("knowledge.preview.download")}
              onClick={() => {
                const name = resolvedFilename();
                if (name) void props.port.downloadDocument?.(props.doc.id, name);
              }}
            >
              <Download aria-hidden="true" />
            </IconButton>
          </Show>
          <IconButton
            variant="ghost"
            size="icon-xs"
            label={isFullscreen() ? t("knowledge.preview.exitFullscreen") : t("knowledge.preview.enterFullscreen")}
            aria-pressed={isFullscreen() ? "true" : "false"}
            onClick={toggleFullscreen}
          >
            <Show when={isFullscreen()} fallback={<Maximize2 aria-hidden="true" />}>
              <Minimize2 aria-hidden="true" />
            </Show>
          </IconButton>
          <IconButton variant="ghost" size="icon-xs" label={t("knowledge.preview.close")} onClick={props.onClose}>
            <X aria-hidden="true" />
          </IconButton>
        </div>
      </header>

      <div
        class="kb-reader-body"
        data-mode={mode()}
        data-has-outline={mode() === "file" && rightOutlineItems().length > 0 ? "true" : "false"}
      >
        <Show when={mode() === "file"}>
          <div
            ref={(el) => {
              paperScrollRef = el;
            }}
            class="kb-reader-stage"
            onScroll={handlePaperScroll}
          >
            <Show
              when={!loadingFile()}
              fallback={
                <div class="kb-centered-state">
                  <Spinner size="md" label={t("knowledge.preview.loading")} />
                  <span class="kb-muted-copy">{t("knowledge.preview.loading")}</span>
                </div>
              }
            >
              <Show
                when={!fileError()}
                fallback={
                  <Alert tone="danger" report={false} class="kb-inline-alert">
                    <AlertIcon>
                      <TriangleAlert />
                    </AlertIcon>
                    <AlertContent>
                      <AlertDescription>{fileError()}</AlertDescription>
                    </AlertContent>
                  </Alert>
                }
              >
                <Show when={isPdf() && pdfSrc()}>
                  {(src) => (
                    <div class="kb-reader-pdf-shell">
                      <iframe
                        class="kb-preview-pdf"
                        title={t("knowledge.preview.pdfTitle", { name: resolvedFilename() })}
                        src={src()}
                      />
                      <Show when={totalPages() > 1}>
                        <div class="kb-reader-pager">
                          <IconButton
                            variant="ghost"
                            size="icon-xs"
                            label={t("knowledge.preview.prevPage")}
                            disabled={currentPage() <= 1}
                            onClick={() => setTargetPage(Math.max(1, currentPage() - 1))}
                          >
                            <ChevronLeft aria-hidden="true" />
                          </IconButton>
                          <span class="kb-reader-pager-label">
                            {t("knowledge.preview.pageIndicator", {
                              current: currentPage(),
                              total: totalPages(),
                            })}
                          </span>
                          <IconButton
                            variant="ghost"
                            size="icon-xs"
                            label={t("knowledge.preview.nextPage")}
                            disabled={currentPage() >= totalPages()}
                            onClick={() => setTargetPage(Math.min(totalPages(), currentPage() + 1))}
                          >
                            <ChevronRight aria-hidden="true" />
                          </IconButton>
                        </div>
                      </Show>
                    </div>
                  )}
                </Show>

                <Show when={!isPdf() && isImage() && blobUrl()}>
                  {(src) => (
                    <div class="kb-preview-image-wrap">
                      <img class="kb-preview-image" src={src()} alt={resolvedFilename()} />
                    </div>
                  )}
                </Show>

                <Show when={!isPdf() && !isImage() && isSpreadsheet() && spreadsheetBytes()}>
                  {(bytes) => <SpreadsheetFilePreview class="kb-preview-spreadsheet" bytes={bytes()} />}
                </Show>

                <Show when={!isPdf() && !isImage() && !(isSpreadsheet() && spreadsheetBytes())}>
                  <div class="kb-reader-page-col">
                    <div
                      ref={(el) => {
                        paperHostRef = el;
                      }}
                      class="kb-reader-paper"
                    >
                      <Show
                        when={isMarkdown()}
                        fallback={
                          <Show
                            when={(preview()?.text ?? "").length > 0}
                            fallback={<p class="kb-muted-copy">{t("knowledge.preview.noContent")}</p>}
                          >
                            <KnowledgeCodePreview filename={resolvedFilename()} text={preview()?.text ?? ""} />
                            <Show when={preview()?.truncated}>
                              <p class="kb-preview-truncated">{t("knowledge.preview.truncated")}</p>
                            </Show>
                          </Show>
                        }
                      >
                        <MarkdownFilePreview
                          class="kb-preview-markdown"
                          renderedClass="message-markdown"
                          statusClass="kb-preview-status"
                          truncatedClass="kb-preview-truncated"
                          body={stripFrontmatter(preview()?.text ?? "")}
                          truncated={preview()?.truncated}
                          agents={[]}
                          onSelectAgent={() => undefined}
                          onOpenLink={(url) => props.onOpenLink?.(url)}
                          onOpenSharedFile={() => undefined}
                        />
                      </Show>
                    </div>
                    <div class="kb-reader-pager">
                      <span class="kb-reader-pager-label">
                        {t("knowledge.preview.pageIndicator", {
                          current: currentPage(),
                          total: totalPages(),
                        })}
                      </span>
                    </div>
                  </div>
                </Show>
              </Show>
            </Show>
          </div>

          <Show when={findOpen() && canFindInPage()}>
            <search class="kb-reader-findbar" aria-label={t("knowledge.preview.findInPage")}>
              <FieldHost class="kb-reader-find-host">
                <Search class="kb-find-icon" aria-hidden="true" />
                <Input
                  ref={(el) => {
                    findInputRef = el;
                  }}
                  size="sm"
                  class="kb-reader-find-input"
                  value={findQuery()}
                  onValueChange={(val) => {
                    setFindQuery(val);
                    setFindIndex(0);
                  }}
                  placeholder={t("knowledge.preview.findPlaceholder")}
                  aria-label={t("knowledge.preview.findPlaceholder")}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      jumpFind(event.shiftKey ? -1 : 1);
                    } else if (event.key === "Escape") {
                      event.stopPropagation();
                      setFindOpen(false);
                      setFindQuery("");
                    }
                  }}
                />
                <span class="kb-reader-find-count">
                  {findCount() === 0
                    ? t("knowledge.preview.findZero")
                    : t("knowledge.preview.findCount", {
                        current: Math.min(findIndex() + 1, findCount()),
                        total: findCount(),
                      })}
                </span>
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  label={t("knowledge.preview.findPrev")}
                  disabled={findCount() === 0}
                  onClick={() => jumpFind(-1)}
                >
                  <ChevronUp aria-hidden="true" />
                </IconButton>
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  label={t("knowledge.preview.findNext")}
                  disabled={findCount() === 0}
                  onClick={() => jumpFind(1)}
                >
                  <ChevronDown aria-hidden="true" />
                </IconButton>
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  label={t("knowledge.preview.findClose")}
                  onClick={() => {
                    setFindOpen(false);
                    setFindQuery("");
                  }}
                >
                  <X aria-hidden="true" />
                </IconButton>
              </FieldHost>
            </search>
          </Show>

          <Show when={rightOutlineItems().length > 0}>
            <aside class="kb-reader-toc" aria-label={t("knowledge.preview.tabToc")}>
              <For each={rightOutlineItems()}>
                {(item, index) => (
                  <Button
                    variant="ghost"
                    size="xs"
                    type="button"
                    class={
                      index() === activeOutlineIndex()
                        ? "kb-reader-toc-item kb-reader-toc-item-active"
                        : "kb-reader-toc-item"
                    }
                    data-active={index() === activeOutlineIndex() ? "true" : "false"}
                    data-level={item.level}
                    title={item.title}
                    onClick={() => jumpToRightOutlineItem(item, index())}
                  >
                    <span class="kb-truncate">{item.title}</span>
                  </Button>
                )}
              </For>
            </aside>
          </Show>
        </Show>

        <Show when={mode() === "chunks"}>
          <Show
            when={!loadingChunks()}
            fallback={
              <div class="kb-centered-state">
                <Spinner size="md" label={t("knowledge.preview.loading")} />
              </div>
            }
          >
            <Show
              when={!chunksError()}
              fallback={
                <Alert tone="danger" report={false} class="kb-inline-alert">
                  <AlertIcon>
                    <TriangleAlert />
                  </AlertIcon>
                  <AlertContent>
                    <AlertDescription>{chunksError()}</AlertDescription>
                  </AlertContent>
                </Alert>
              }
            >
              <Show
                when={chunks().length > 0}
                fallback={
                  <div class="kb-centered-state">
                    <p class="kb-muted-copy">{t("knowledge.preview.chunksEmpty")}</p>
                  </div>
                }
              >
                <div
                  ref={(el) => {
                    chunksScrollRef = el;
                  }}
                  class="kb-reader-chunks-scroll"
                >
                  <div class="kb-chunks-virtual-inner" style={{ height: `${virtualizer.totalSize()}px` }}>
                    <For each={virtualizer.items()}>
                      {(virtualItem) => {
                        const chunk = () => chunks()[virtualItem.index];
                        return (
                          <Show when={chunk()}>
                            {(entry) => {
                              const highlighted = () =>
                                entry().id === activeChunkId() || entry().chunkIndex === activeChunkIndex();
                              const pageLabel = () => formatPageBadge(entry().pageStart, entry().pageEnd, t);
                              return (
                                <div
                                  ref={virtualizer.measureElement}
                                  data-index={virtualItem.index}
                                  class="kb-chunk-virtual-row"
                                  style={{ transform: `translateY(${virtualItem.start}px)` }}
                                >
                                  <article
                                    class="kb-preview-chunk-item kb-reader-chunk-row"
                                    data-highlighted={highlighted() ? "true" : "false"}
                                  >
                                    <header class="kb-reader-chunk-head">
                                      <span class="kb-reader-chunk-meta">{formatChunkHeader(entry(), t)}</span>
                                      <Show when={pageLabel()}>
                                        {(label) => <span class="kb-reader-chunk-page">{label()}</span>}
                                      </Show>
                                      <span class="kb-reader-chunk-tokens">
                                        {t("knowledge.preview.chunkTokens", { count: entry().tokenCount })}
                                      </span>
                                    </header>
                                    <pre class="kb-chunk-content">{entry().content}</pre>
                                  </article>
                                </div>
                              );
                            }}
                          </Show>
                        );
                      }}
                    </For>
                  </div>
                </div>
              </Show>
            </Show>
          </Show>
        </Show>

        <Show when={mode() === "toc"}>
          <Show
            when={!loadingToc()}
            fallback={
              <div class="kb-centered-state">
                <Spinner size="md" label={t("knowledge.preview.loading")} />
              </div>
            }
          >
            <Show
              when={!tocError()}
              fallback={
                <Alert tone="danger" report={false} class="kb-inline-alert">
                  <AlertIcon>
                    <TriangleAlert />
                  </AlertIcon>
                  <AlertContent>
                    <AlertDescription>{tocError()}</AlertDescription>
                  </AlertContent>
                </Alert>
              }
            >
              <Show
                when={tocNodes().length > 0 || mdOutline().length > 0}
                fallback={
                  <div class="kb-centered-state">
                    <p class="kb-muted-copy">{t("knowledge.preview.tocEmpty")}</p>
                  </div>
                }
              >
                <nav class="kb-toc-list" aria-label={t("knowledge.preview.tabToc")}>
                  <Show
                    when={tocNodes().length > 0}
                    fallback={
                      <For each={mdOutline()}>
                        {(item, index) => (
                          <Button
                            variant="ghost"
                            type="button"
                            class="kb-toc-item"
                            data-level={item.level}
                            onClick={() => {
                              setMode("file");
                              requestAnimationFrame(() =>
                                jumpToRightOutlineItem({ mdItem: item, tocNode: null }, index()),
                              );
                            }}
                          >
                            <span class="kb-toc-item-title kb-truncate">{item.title}</span>
                          </Button>
                        )}
                      </For>
                    }
                  >
                    <For each={tocNodes()}>
                      {(node) => {
                        const pageLabel = () => formatPageBadge(node.startPage, node.endPage, t);
                        return (
                          <Button
                            variant="ghost"
                            type="button"
                            class="kb-toc-item"
                            data-level={node.level}
                            onClick={() => jumpToTocNode(node)}
                          >
                            <span class="kb-toc-item-title kb-truncate">{node.title}</span>
                            <span class="kb-toc-item-meta">
                              <Show when={pageLabel()}>{(label) => <Badge variant="outline">{label()}</Badge>}</Show>
                              <Badge variant="secondary">
                                {t("knowledge.preview.chunkIndex", { index: node.startChunk + 1 })}
                              </Badge>
                            </span>
                          </Button>
                        );
                      }}
                    </For>
                  </Show>
                </nav>
              </Show>
            </Show>
          </Show>
        </Show>
      </div>
    </section>
  );
}

/** Fullscreen-capable File / Chunks / TOC preview dialog with prev/next document navigation (narrow/mobile fallback). */
export function KnowledgeDocumentPreviewModal(props: KnowledgeDocumentPreviewModalProps): JSX.Element {
  const { t } = useText();
  const [maximized, setMaximized] = createSignal(false);

  const previewableDocs = createMemo(() => props.documents.filter((item) => !item.isDir));
  const currentIndex = createMemo(() => {
    const active = props.doc;
    if (!active) return -1;
    return previewableDocs().findIndex((item) => item.id === active.id);
  });

  createEffect(
    () => props.open,
    (open) => {
      if (!open) setMaximized(false);
    },
  );

  onCleanup(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
  });

  function toggleFullscreen(): void {
    setMaximized((prev) => !prev);
  }

  return (
    <Dialog.Root
      open={props.open && props.doc !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="kb-dialog-overlay" />
        <Dialog.Content class={maximized() ? "kb-preview-modal kb-preview-modal-maximized" : "kb-preview-modal"}>
          <Dialog.Title class="sr-only">{props.doc?.title ?? t("knowledge.preview.title")}</Dialog.Title>
          <Show when={props.doc}>
            {(doc) => (
              <KnowledgeDocumentPreviewBody
                port={props.port}
                docId={doc().id}
                filename={doc().filename}
                mimeType={doc().mimeType}
                initialMode={props.initialMode}
                initialPage={props.initialPage}
                highlightChunkId={props.highlightChunkId}
                onOpenLink={props.onOpenLink}
                headerActions={
                  <>
                    <Show when={currentIndex() >= 0 && previewableDocs().length > 1}>
                      <div class="kb-preview-nav-group">
                        <IconButton
                          variant="ghost"
                          size="icon-xs"
                          label={t("knowledge.preview.prevDoc")}
                          disabled={currentIndex() <= 0}
                          onClick={() => {
                            const prev = previewableDocs()[currentIndex() - 1];
                            if (prev) props.onSelectDoc(prev);
                          }}
                        >
                          <ChevronLeft aria-hidden="true" />
                        </IconButton>
                        <span class="kb-preview-nav-counter">
                          {t("knowledge.preview.findCount", {
                            current: currentIndex() + 1,
                            total: previewableDocs().length,
                          })}
                        </span>
                        <IconButton
                          variant="ghost"
                          size="icon-xs"
                          label={t("knowledge.preview.nextDoc")}
                          disabled={currentIndex() >= previewableDocs().length - 1}
                          onClick={() => {
                            const next = previewableDocs()[currentIndex() + 1];
                            if (next) props.onSelectDoc(next);
                          }}
                        >
                          <ChevronRight aria-hidden="true" />
                        </IconButton>
                      </div>
                    </Show>
                    <IconButton
                      variant="ghost"
                      size="icon-xs"
                      label={
                        maximized() ? t("knowledge.preview.exitFullscreen") : t("knowledge.preview.enterFullscreen")
                      }
                      onClick={toggleFullscreen}
                    >
                      <Show when={maximized()} fallback={<Maximize2 aria-hidden="true" />}>
                        <Minimize2 aria-hidden="true" />
                      </Show>
                    </IconButton>
                    <Dialog.CloseButton
                      as={IconButton}
                      variant="ghost"
                      size="icon-xs"
                      label={t("knowledge.preview.close")}
                    >
                      <X aria-hidden="true" />
                    </Dialog.CloseButton>
                  </>
                }
              />
            )}
          </Show>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
