import type {
  KnowledgeBase,
  KnowledgeDocStatus,
  KnowledgeDocument,
  KnowledgeSearchHit,
} from "@crewbot/contracts/knowledge";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  Badge,
  Button,
  Check,
  Checkbox,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ConfirmDialog,
  Dialog,
  DropdownMenu,
  Ellipsis,
  Field,
  FieldHost,
  FilePlus,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  IconButton,
  Input,
  Layers,
  LayoutGrid,
  Link2,
  List,
  MessageCirclePlus,
  MotionTooltip,
  PanelLeft,
  Pencil,
  Plus,
  Popover,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Spinner,
  SwitchField,
  Textarea,
  Trash2,
  TriangleAlert,
  Upload,
  X,
} from "@crewbot/ui";
import { SlidingTabs } from "@crewbot/ui/sliding-tabs";
import { useText } from "@crewbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js";
import { KnowledgeAclAuditTab } from "./KnowledgeAclAuditTab";
import {
  KnowledgeDocumentPreviewModal,
  KnowledgeDocumentReader,
  type KnowledgePreviewMode,
} from "./KnowledgeDocumentPreview";
import { KnowledgeEngineDrawer } from "./KnowledgeEngineDrawer";
import { KnowledgeHitTestingTab } from "./KnowledgeHitTestingTab";
import {
  KnowledgeNoteEditorDrawer,
  type KnowledgeNoteEditorValues,
  type KnowledgeNoteFormat,
} from "./KnowledgeNoteEditorDrawer";
import {
  buildKnowledgeBreadcrumb,
  buildKnowledgeFolderTree,
  buildKnowledgeMoveTargets,
  isDirectKnowledgeChild,
  isEditableKnowledgeDocument,
  isPdfKnowledgeDocument,
  joinKnowledgePath,
  KNOWLEDGE_FOLDER_ROOT,
  type KnowledgeFolderNode,
  type KnowledgeMoveTargetNode,
  knowledgeBasename,
  knowledgeEntryPath,
  knowledgePathParent,
} from "./knowledge-folder";
import {
  BasePresetIcon,
  EntryTypeIcon,
  KB_ICON_LINK_ID,
  KB_ICON_PRESETS,
  type KbIconPreset,
  kbIconPresetLabel,
  normalizeKbIconPreset,
} from "./knowledge-icons";
import type {
  KnowledgeAgentOption,
  KnowledgeArchitectSlotContext,
  KnowledgeArchitectTriggerRequest,
  KnowledgeChannelOption,
  KnowledgeDeepLinkTarget,
  KnowledgeLibraryFileOption,
  KnowledgePort,
} from "./knowledge-port";

export interface KnowledgeWorkbenchProps {
  port: KnowledgePort;
  agents?: readonly KnowledgeAgentOption[] | undefined;
  channels?: readonly KnowledgeChannelOption[] | undefined;
  deepLinkTarget?: KnowledgeDeepLinkTarget | null | undefined;
  onConsumeDeepLink?: (() => void) | undefined;
  onAddToChat?: ((kbId: string) => void) | undefined;
  onOpenLink?: ((url: string) => void) | undefined;
  /** Zero-collision slot for bottom floating KB Architect Bar. */
  architectSlot?: ((context: KnowledgeArchitectSlotContext) => JSX.Element) | undefined;
}

type WorkbenchView = "overview" | "desk";
type WorkbenchTab = "documents" | "search" | "acl";
type DocsViewMode = "list" | "grid";
type EngineSection = "embedding" | "rerank" | "ocr";

const DOCS_VIEW_STORAGE_KEY = "crewbot:kb-docs-view-v2";
const DESKTOP_READER_QUERY = "(min-width: 1100px)";
const NARROW_VIEWPORT_QUERY = "(max-width: 767px)";
const ACTIVE_STATUSES: ReadonlySet<KnowledgeDocStatus> = new Set([
  "pending",
  "queued",
  "reading",
  "ocr",
  "chunking",
  "embedding",
]);
const ICON_GRID_ITEMS: readonly (KbIconPreset | typeof KB_ICON_LINK_ID)[] = [...KB_ICON_PRESETS, KB_ICON_LINK_ID];

function readStoredDocsView(): DocsViewMode {
  try {
    return window.localStorage.getItem(DOCS_VIEW_STORAGE_KEY) === "grid" ? "grid" : "list";
  } catch {
    return "list";
  }
}

function writeStoredValue(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

function queryMatches(query: string, fallbackCheck: () => boolean): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.matchMedia === "function") {
    return window.matchMedia(query).matches;
  }
  return fallbackCheck();
}

function isProgressingStatus(status: KnowledgeDocStatus): boolean {
  return status === "reading" || status === "ocr" || status === "chunking" || status === "embedding";
}

function shortFailureReason(raw: string | null | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return "";
  const firstLine = trimmed.split(/\r?\n/u)[0] ?? trimmed;
  return firstLine.length > 26 ? `${firstLine.slice(0, 25)}…` : firstLine;
}

function isArchitectAddToChatEvent(event: Event): event is CustomEvent<{ kbId?: string }> {
  return "detail" in event && typeof event.detail === "object" && event.detail !== null;
}

function FolderTreeBranch(props: {
  nodes: readonly KnowledgeFolderNode[];
  currentFolder: string;
  expanded: Readonly<Record<string, boolean>>;
  folderDocCounts: ReadonlyMap<string, number>;
  dragHoverFolder: string | null;
  canDrop: boolean;
  onToggleExpand: (path: string) => void;
  onSelect: (path: string) => void;
  onDragEnterFolder: (path: string) => void;
  onDragLeaveFolder: (path: string) => void;
  onDropOnFolder: (path: string, files: readonly File[]) => void;
  depth: number;
}): JSX.Element {
  return (
    <ul class="kb-otree-list">
      <For each={props.nodes}>
        {(node) => {
          const isExpanded = () => Boolean(props.expanded[node.path]);
          const hasChildren = () => node.children.length > 0;
          const isSelected = () => props.currentFolder === node.path;
          const isDropTarget = () => props.dragHoverFolder === node.path;
          const count = () => props.folderDocCounts.get(node.path) ?? 0;

          return (
            <li class="kb-otree-item">
              <div
                class="kb-otree-row"
                data-depth={Math.min(props.depth, 5)}
                data-selected={isSelected() ? "true" : "false"}
                data-drop-target={isDropTarget() ? "true" : "false"}
              >
                <Show when={hasChildren()} fallback={<span class="kb-otree-spacer" aria-hidden="true" />}>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    type="button"
                    class="kb-otree-chev"
                    aria-label={node.name}
                    aria-expanded={isExpanded() ? "true" : "false"}
                    onClick={() => props.onToggleExpand(node.path)}
                  >
                    <Show when={isExpanded()} fallback={<ChevronRight aria-hidden="true" />}>
                      <ChevronDown aria-hidden="true" />
                    </Show>
                  </Button>
                </Show>
                <Button
                  variant="ghost"
                  size="xs"
                  type="button"
                  class="kb-otree-btn"
                  aria-current={isSelected() ? "location" : undefined}
                  onClick={() => props.onSelect(node.path)}
                  onDragEnter={(event: DragEvent) => {
                    if (!props.canDrop) return;
                    event.preventDefault();
                    event.stopPropagation();
                    props.onDragEnterFolder(node.path);
                  }}
                  onDragOver={(event: DragEvent) => {
                    if (!props.canDrop) return;
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onDragLeave={(event: DragEvent) => {
                    if (!props.canDrop) return;
                    event.stopPropagation();
                    props.onDragLeaveFolder(node.path);
                  }}
                  onDrop={(event: DragEvent) => {
                    if (!props.canDrop) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const dropped = Array.from(event.dataTransfer?.files ?? []);
                    props.onDropOnFolder(node.path, dropped);
                  }}
                >
                  <EntryTypeIcon isDir open={isSelected() || isExpanded()} class="kb-otree-glyph" />
                  <span class="kb-truncate">{node.name}</span>
                  <span class="kb-otree-count">{count()}</span>
                </Button>
              </div>
              <Show when={hasChildren() && isExpanded()}>
                <FolderTreeBranch
                  nodes={node.children}
                  currentFolder={props.currentFolder}
                  expanded={props.expanded}
                  folderDocCounts={props.folderDocCounts}
                  dragHoverFolder={props.dragHoverFolder}
                  canDrop={props.canDrop}
                  onToggleExpand={props.onToggleExpand}
                  onSelect={props.onSelect}
                  onDragEnterFolder={props.onDragEnterFolder}
                  onDragLeaveFolder={props.onDragLeaveFolder}
                  onDropOnFolder={props.onDropOnFolder}
                  depth={props.depth + 1}
                />
              </Show>
            </li>
          );
        }}
      </For>
    </ul>
  );
}

function MoveTargetBranch(props: {
  nodes: readonly KnowledgeMoveTargetNode[];
  selectedKey: string | null;
  reuseLabel: string;
  onSelect: (node: KnowledgeMoveTargetNode) => void;
  depth: number;
}): JSX.Element {
  return (
    <ul class="kb-move-tree-list">
      <For each={props.nodes}>
        {(node) => (
          <li class="kb-move-tree-item">
            <Button
              variant="ghost"
              size="xs"
              type="button"
              disabled={node.disabled}
              class={
                props.selectedKey === node.key ? "kb-move-target-btn kb-move-target-btn-active" : "kb-move-target-btn"
              }
              data-depth={Math.min(props.depth, 5)}
              onClick={() => props.onSelect(node)}
            >
              <Folder aria-hidden="true" />
              <span class="kb-truncate">{node.name}</span>
              <Show when={props.depth === 0 && node.reusesVectors && !node.disabled}>
                <Badge variant="outline" class="kb-move-reuse-tag">
                  {props.reuseLabel}
                </Badge>
              </Show>
            </Button>
            <Show when={node.children.length > 0}>
              <MoveTargetBranch
                nodes={node.children}
                selectedKey={props.selectedKey}
                reuseLabel={props.reuseLabel}
                onSelect={props.onSelect}
                depth={props.depth + 1}
              />
            </Show>
          </li>
        )}
      </For>
    </ul>
  );
}

/**
 * 3-view Knowledge Workbench (`overview` ↔ `desk` ↔ embedded `reading`):
 * - Overview: bookmark-slip gallery, search, engine settings, 0-KB empty state with 4-step strip
 * - Desk: single-row header with base switcher (`All knowledge bases` first), 224px borderless folder outline,
 *   36px toolbar, 5-col hairline doc table / grid, §3.3 status rules, drag-and-drop upload
 * - Reading: >=1100px embedded split-pane `KnowledgeDocumentReader` (`data-kb-reading="true"`), <1100px modal fallback
 */
export function KnowledgeWorkbench(props: KnowledgeWorkbenchProps): JSX.Element {
  const { t, format, errorMessage } = useText();
  const canManage = () => props.port.canManage !== false;

  let workbenchRef: HTMLElement | undefined;
  let baseNameInputRef: HTMLInputElement | undefined;
  const iconCellRefs = new Map<string, HTMLButtonElement>();

  // Viewport media signals
  const [isDesktopReader, setIsDesktopReader] = createSignal(
    queryMatches(DESKTOP_READER_QUERY, () => (typeof window !== "undefined" ? window.innerWidth >= 1100 : false)),
  );
  const [isNarrow, setIsNarrow] = createSignal(
    queryMatches(NARROW_VIEWPORT_QUERY, () => (typeof window !== "undefined" ? window.innerWidth <= 767 : false)),
  );

  // View & navigation signals
  const [view, setView] = createSignal<WorkbenchView>("overview");
  const [selectedBaseId, setSelectedBaseId] = createSignal<string | null>(null);
  const [activeTab, setActiveTab] = createSignal<WorkbenchTab>("documents");
  const [outlineOpen, setOutlineOpen] = createSignal(true);
  const [docsView, setDocsView] = createSignal<DocsViewMode>(readStoredDocsView());
  const [overviewSearch, setOverviewSearch] = createSignal("");
  const [docFilterQuery, setDocFilterQuery] = createSignal("");
  const [mobileFolderPopoverOpen, setMobileFolderPopoverOpen] = createSignal(false);

  // Data signals
  const [bases, setBases] = createSignal<KnowledgeBase[]>([]);
  const [basesLoading, setBasesLoading] = createSignal(true);
  const [basesError, setBasesError] = createSignal<string | null>(null);

  const [documents, setDocuments] = createSignal<KnowledgeDocument[]>([]);
  const [docsLoading, setDocsLoading] = createSignal(false);
  const [docsError, setDocsError] = createSignal<string | null>(null);
  const [currentFolder, setCurrentFolder] = createSignal("");
  const [expandedFolders, setExpandedFolders] = createSignal<Record<string, boolean>>({});
  const [highlightedDocId, setHighlightedDocId] = createSignal<string | null>(null);
  const [activeDocProgressMap, setActiveDocProgressMap] = createSignal<
    Record<string, Record<string, KnowledgeDocStatus>>
  >({});

  // Drag & upload signals
  const [dragActive, setDragActive] = createSignal(false);
  const [dragHoverFolder, setDragHoverFolder] = createSignal<string | null>(null);
  const [uploadState, setUploadState] = createSignal<{
    current: number;
    total: number;
    filename: string;
    folder: string;
    percent: number;
  } | null>(null);
  let dragDepth = 0;
  let uploadCancelRequested = false;
  let highlightTimer: number | undefined;

  // Drawers & dialogs
  const [engineOpen, setEngineOpen] = createSignal(false);
  const [engineDrawerSection, setEngineDrawerSection] = createSignal<EngineSection | undefined>(undefined);
  const [baseDialogOpen, setBaseDialogOpen] = createSignal(false);
  const [editingBase, setEditingBase] = createSignal<KnowledgeBase | null>(null);
  const [baseName, setBaseName] = createSignal("");
  const [baseDesc, setBaseDesc] = createSignal("");
  const [baseIconName, setBaseIconName] = createSignal<KbIconPreset>("book-open");
  const [baseIconMode, setBaseIconMode] = createSignal<"preset" | "url">("preset");
  const [baseIconUrl, setBaseIconUrl] = createSignal("");
  const [baseMaxDocs, setBaseMaxDocs] = createSignal("100");
  const [baseDefaultOpen, setBaseDefaultOpen] = createSignal(false);
  const [baseSaving, setBaseSaving] = createSignal(false);
  const [baseNameInvalid, setBaseNameInvalid] = createSignal(false);
  const [baseFormError, setBaseFormError] = createSignal<string | null>(null);

  const [deletingBase, setDeletingBase] = createSignal<KnowledgeBase | null>(null);
  const [deletingDoc, setDeletingDoc] = createSignal<KnowledgeDocument | null>(null);
  const [deleteError, setDeleteError] = createSignal<string | null>(null);

  const [folderDialogOpen, setFolderDialogOpen] = createSignal(false);
  const [newFolderName, setNewFolderName] = createSignal("");
  const [folderDialogError, setFolderDialogError] = createSignal<string | null>(null);
  const [folderSaving, setFolderSaving] = createSignal(false);

  const [renameTarget, setRenameTarget] = createSignal<KnowledgeDocument | null>(null);
  const [renameValue, setRenameValue] = createSignal("");
  const [renameError, setRenameError] = createSignal<string | null>(null);
  const [renameSaving, setRenameSaving] = createSignal(false);

  const [moveTarget, setMoveTarget] = createSignal<KnowledgeDocument | null>(null);
  const [moveDocsByBase, setMoveDocsByBase] = createSignal<Record<string, KnowledgeDocument[]>>({});
  const [moveLoading, setMoveLoading] = createSignal(false);
  const [moveDestination, setMoveDestination] = createSignal<KnowledgeMoveTargetNode | null>(null);
  const [moveSaving, setMoveSaving] = createSignal(false);
  const [moveError, setMoveError] = createSignal<string | null>(null);

  const [libraryDialogOpen, setLibraryDialogOpen] = createSignal(false);
  const [libraryFiles, setLibraryFiles] = createSignal<KnowledgeLibraryFileOption[]>([]);
  const [libraryLoading, setLibraryLoading] = createSignal(false);
  const [libraryQuery, setLibraryQuery] = createSignal("");
  const [librarySelectedIds, setLibrarySelectedIds] = createSignal<string[]>([]);
  const [libraryImporting, setLibraryImporting] = createSignal(false);
  const [libraryError, setLibraryError] = createSignal<string | null>(null);

  // Note editor drawer
  const [noteEditorOpen, setNoteEditorOpen] = createSignal(false);
  const [noteEditorMode, setNoteEditorMode] = createSignal<"create" | "edit">("create");
  const [noteEditorDocId, setNoteEditorDocId] = createSignal<string | null>(null);
  const [noteEditorLoading, setNoteEditorLoading] = createSignal(false);
  const [noteEditorTitle, setNoteEditorTitle] = createSignal("");
  const [noteEditorFormat, setNoteEditorFormat] = createSignal<KnowledgeNoteFormat>("md");
  const [noteEditorContent, setNoteEditorContent] = createSignal("");

  // Reader & modal preview
  const [previewDoc, setPreviewDoc] = createSignal<KnowledgeDocument | null>(null);
  const [previewMode, setPreviewMode] = createSignal<KnowledgePreviewMode>("file");
  const [previewPage, setPreviewPage] = createSignal<number | null>(null);
  const [previewChunkId, setPreviewChunkId] = createSignal<string | null>(null);
  const [readerFullscreen, setReaderFullscreen] = createSignal(false);

  // Architect slot trigger signal
  const [architectTrigger, setArchitectTrigger] = createSignal<KnowledgeArchitectTriggerRequest | null>(null);

  // Responsive viewport listeners
  createEffect(
    () => undefined,
    () => {
      if (typeof window === "undefined") return;
      const readerMedia = typeof window.matchMedia === "function" ? window.matchMedia(DESKTOP_READER_QUERY) : null;
      const narrowMedia = typeof window.matchMedia === "function" ? window.matchMedia(NARROW_VIEWPORT_QUERY) : null;
      const sync = () => {
        setIsDesktopReader(readerMedia ? readerMedia.matches : window.innerWidth >= 1100);
        setIsNarrow(narrowMedia ? narrowMedia.matches : window.innerWidth <= 767);
      };
      sync();
      readerMedia?.addEventListener("change", sync);
      narrowMedia?.addEventListener("change", sync);
      window.addEventListener("resize", sync);
      return () => {
        readerMedia?.removeEventListener("change", sync);
        narrowMedia?.removeEventListener("change", sync);
        window.removeEventListener("resize", sync);
      };
    },
  );

  // Listen for bubbling kb-architect-add-to-chat custom event from Step 4 Verify
  createEffect(
    () => props.onAddToChat,
    (onAddToChat) => {
      const host = workbenchRef;
      if (!host) return;
      const listener = (event: Event) => {
        if (!isArchitectAddToChatEvent(event)) return;
        const kbId = event.detail.kbId;
        if (typeof kbId === "string" && kbId) {
          onAddToChat?.(kbId);
        }
      };
      host.addEventListener("kb-architect-add-to-chat", listener);
      return () => {
        host.removeEventListener("kb-architect-add-to-chat", listener);
      };
    },
  );

  const selectedBase = createMemo(() => bases().find((base) => base.id === selectedBaseId()) ?? null);

  const totalDocCount = createMemo(() => bases().reduce((sum, base) => sum + base.docCount, 0));
  const defaultOpenCount = createMemo(() => bases().filter((base) => base.defaultOpen).length);

  const filteredOverviewBases = createMemo(() => {
    const q = overviewSearch().trim().toLowerCase();
    if (!q) return bases();
    return bases().filter((base) => base.name.toLowerCase().includes(q) || base.description.toLowerCase().includes(q));
  });

  const folderTree = createMemo(() => buildKnowledgeFolderTree(documents()));

  const folderDocCounts = createMemo(() => {
    const counts = new Map<string, number>();
    for (const doc of documents()) {
      if (doc.isDir) continue;
      let parent = knowledgePathParent(knowledgeEntryPath(doc));
      while (parent) {
        counts.set(parent, (counts.get(parent) ?? 0) + 1);
        parent = knowledgePathParent(parent);
      }
    }
    return counts;
  });

  const allNonDirDocCount = createMemo(() => documents().filter((doc) => !doc.isDir).length);

  const breadcrumbs = createMemo(() =>
    buildKnowledgeBreadcrumb(currentFolder(), selectedBase()?.name ?? t("knowledge.folder.rootLabel")),
  );

  const visibleEntries = createMemo(() => {
    const folder = currentFolder();
    const filter = docFilterQuery().trim().toLowerCase();
    return documents()
      .filter((doc) => isDirectKnowledgeChild(knowledgeEntryPath(doc), folder))
      .filter((doc) => {
        if (!filter) return true;
        const leaf = knowledgeBasename(knowledgeEntryPath(doc)).toLowerCase();
        return leaf.includes(filter) || doc.title.toLowerCase().includes(filter);
      })
      .sort((left, right) => {
        if (left.isDir !== right.isDir) return left.isDir ? -1 : 1;
        return knowledgeBasename(knowledgeEntryPath(left)).localeCompare(knowledgeBasename(knowledgeEntryPath(right)));
      });
  });

  const previewableDocuments = createMemo(() => visibleEntries().filter((doc) => !doc.isDir));

  const isReadingSplit = createMemo(
    () => view() === "desk" && activeTab() === "documents" && previewDoc() !== null && isDesktopReader(),
  );

  const showOutline = createMemo(
    () => view() === "desk" && activeTab() === "documents" && !isNarrow() && !isReadingSplit() && outlineOpen(),
  );

  const moveTreeNodes = createMemo(() => {
    const target = moveTarget();
    const sourceBase = selectedBase();
    if (!target || !sourceBase) return [];
    return buildKnowledgeMoveTargets(bases(), moveDocsByBase(), target, sourceBase);
  });

  const filteredLibraryFiles = createMemo(() => {
    const q = libraryQuery().trim().toLowerCase();
    if (!q) return libraryFiles();
    return libraryFiles().filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.agentName.toLowerCase().includes(q) ||
        item.relativePath.toLowerCase().includes(q),
    );
  });

  const hasAnyDocuments = createMemo(() => totalDocCount() > 0 || documents().length > 0);

  const isZeroBasesEmpty = createMemo(() => !basesLoading() && !basesError() && bases().length === 0);

  // Auto-focus Architect composer when entering 0-KB empty state
  createEffect(
    () => ({ empty: isZeroBasesEmpty(), hasSlot: Boolean(props.architectSlot) }),
    ({ empty, hasSlot }) => {
      if (!empty || !hasSlot) return;
      const frame = requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active && active !== document.body && active.closest(".ui-dialog-content")) return;
        const textarea = workbenchRef?.querySelector<HTMLTextAreaElement>(
          ".kb-arch-textarea, .kb-arch-composer-card textarea",
        );
        textarea?.focus();
      });
      return () => cancelAnimationFrame(frame);
    },
  );

  function embeddingModeLabel(mode: KnowledgeBase["embeddingMode"]): string {
    switch (mode) {
      case "local_onnx":
        return t("knowledge.overview.modeLocal");
      case "remote":
        return t("knowledge.overview.modeRemote");
      case "off":
        return t("knowledge.overview.modeOff");
    }
  }

  function baseVectorProgress(kbId: string): { completed: number; total: number; percent: number } | null {
    const entry = activeDocProgressMap()[kbId];
    if (!entry) return null;
    const statuses = Object.values(entry);
    if (statuses.length === 0) return null;
    const active = statuses.filter((st) => ACTIVE_STATUSES.has(st)).length;
    if (active === 0) return null;
    const total = statuses.length;
    const completed = total - active;
    const percent = Math.max(4, Math.min(100, Math.round((completed / total) * 100)));
    return { completed, total, percent };
  }

  async function refreshBases(): Promise<void> {
    setBasesLoading(true);
    setBasesError(null);
    try {
      const list = await props.port.listBases();
      setBases(list);
      const current = untrack(selectedBaseId);
      if (current && !list.some((base) => base.id === current)) {
        setSelectedBaseId(list[0]?.id ?? null);
        if (list.length === 0) {
          setView("overview");
        }
      } else if (!current && list.length > 0) {
        setSelectedBaseId(list[0]?.id ?? null);
      }
    } catch (err) {
      setBasesError(errorMessage(err, t("knowledge.page.loadFailed")));
    } finally {
      setBasesLoading(false);
    }
  }

  async function refreshDocuments(targetKbId?: string): Promise<void> {
    const kbId = targetKbId ?? untrack(selectedBaseId);
    if (!kbId) {
      setDocuments([]);
      return;
    }
    setDocsLoading(true);
    setDocsError(null);
    try {
      const docs = await props.port.listDocuments({ kbId });
      if (untrack(selectedBaseId) === kbId) {
        setDocuments(docs);
        setActiveDocProgressMap((prev) => {
          const nextMap: Record<string, KnowledgeDocStatus> = {};
          let hasAnyActive = false;
          for (const doc of docs) {
            if (!doc.isDir) {
              nextMap[doc.id] = doc.status;
              if (ACTIVE_STATUSES.has(doc.status)) hasAnyActive = true;
            }
          }
          if (!hasAnyActive) {
            const { [kbId]: _, ...rest } = prev;
            return rest;
          }
          return { ...prev, [kbId]: nextMap };
        });
      }
    } catch (err) {
      if (untrack(selectedBaseId) === kbId) {
        setDocsError(errorMessage(err, t("knowledge.page.loadFailed")));
      }
    } finally {
      setDocsLoading(false);
    }
  }

  // Initial load + doc-progress subscription
  createEffect(
    () => props.port,
    (port) => {
      void refreshBases();
      const unsub = port.onDocProgress?.((event) => {
        setDocuments((prev) =>
          prev.map((doc) =>
            doc.id === event.docId
              ? {
                  ...doc,
                  status: event.status,
                  progress: event.progress,
                  chunkCount: event.chunkCount,
                  totalPages: event.totalPages,
                  noTextPages: event.noTextPages,
                  errorMessage: event.errorMessage,
                }
              : doc,
          ),
        );
        setPreviewDoc((prev) =>
          prev && prev.id === event.docId
            ? {
                ...prev,
                status: event.status,
                progress: event.progress,
                chunkCount: event.chunkCount,
                totalPages: event.totalPages,
                noTextPages: event.noTextPages,
                errorMessage: event.errorMessage,
              }
            : prev,
        );
        setActiveDocProgressMap((prev) => {
          const existing = prev[event.kbId] ?? {};
          const updated = { ...existing, [event.docId]: event.status };
          const stillActive = Object.values(updated).some((st) => ACTIVE_STATUSES.has(st));
          if (!stillActive) {
            const { [event.kbId]: _, ...rest } = prev;
            return rest;
          }
          return { ...prev, [event.kbId]: updated };
        });
      });
      return () => {
        unsub?.();
      };
    },
  );

  // Load documents when selected KB changes in desk view (or for deep link)
  createEffect(
    () => ({ kbId: selectedBaseId(), activeView: view() }),
    ({ kbId, activeView }) => {
      setCurrentFolder("");
      setExpandedFolders({});
      setDocFilterQuery("");
      if (!kbId || activeView !== "desk") {
        if (!kbId) setDocuments([]);
        return;
      }
      void refreshDocuments(kbId);
    },
  );

  // Sync folder tree expanded path whenever breadcrumb / currentFolder changes.
  createEffect(
    () => currentFolder(),
    (folder) => {
      if (!folder) return;
      const parts = folder.split("/");
      let acc = "";
      const next: Record<string, boolean> = {};
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        next[acc] = true;
      }
      setExpandedFolders((prev) => ({ ...prev, ...next }));
    },
  );

  // Consume deep-link navigation target (e.g. from Chat citation "View in Knowledge").
  createEffect(
    () => ({ target: props.deepLinkTarget, list: bases(), docs: documents(), activeKb: selectedBaseId() }),
    ({ target, list, docs, activeKb }) => {
      if (!target || list.length === 0) return;
      if (untrack(view) !== "desk") {
        setView("desk");
      }
      if (target.kbId && target.kbId !== activeKb && list.some((base) => base.id === target.kbId)) {
        setSelectedBaseId(target.kbId);
        setActiveTab("documents");
        return;
      }
      if (target.docId) {
        const match = docs.find((doc) => doc.id === target.docId);
        if (match) {
          setActiveTab("documents");
          setPreviewMode(target.mode ?? "file");
          setPreviewPage(target.page ?? null);
          setPreviewChunkId(target.chunkId ?? null);
          setPreviewDoc(match);
          props.onConsumeDeepLink?.();
        }
      } else if (target.kbId) {
        props.onConsumeDeepLink?.();
      }
    },
  );

  onCleanup(() => {
    if (highlightTimer !== undefined) window.clearTimeout(highlightTimer);
  });

  function goOverview(): void {
    setPreviewDoc(null);
    setReaderFullscreen(false);
    setView("overview");
  }

  function selectBase(kbId: string): void {
    if (selectedBaseId() !== kbId) {
      setPreviewDoc(null);
      setReaderFullscreen(false);
    }
    setSelectedBaseId(kbId);
    setActiveTab("documents");
    setView("desk");
  }

  function openEngineAt(section?: EngineSection): void {
    setEngineDrawerSection(section);
    setEngineOpen(true);
  }

  function highlightDocument(docId: string): void {
    setHighlightedDocId(docId);
    if (highlightTimer !== undefined) window.clearTimeout(highlightTimer);
    highlightTimer = window.setTimeout(() => {
      setHighlightedDocId(null);
      highlightTimer = undefined;
    }, 2_400);
  }

  function openCreateBaseDialog(): void {
    setEditingBase(null);
    setBaseName("");
    setBaseDesc("");
    setBaseIconName("book-open");
    setBaseIconMode("preset");
    setBaseIconUrl("");
    setBaseMaxDocs("100");
    setBaseDefaultOpen(false);
    setBaseNameInvalid(false);
    setBaseFormError(null);
    setBaseDialogOpen(true);
  }

  function openEditBaseDialog(base: KnowledgeBase): void {
    setEditingBase(base);
    setBaseName(base.name);
    setBaseDesc(base.description);
    const normalizedPreset = normalizeKbIconPreset(base.iconName);
    setBaseIconName(normalizedPreset);
    if (base.iconUrl.trim()) {
      setBaseIconMode("url");
      setBaseIconUrl(base.iconUrl);
    } else {
      setBaseIconMode("preset");
      setBaseIconUrl("");
    }
    setBaseMaxDocs(String(base.maxDocuments));
    setBaseDefaultOpen(base.defaultOpen);
    setBaseNameInvalid(false);
    setBaseFormError(null);
    setBaseDialogOpen(true);
  }

  function selectIconGridItem(item: KbIconPreset | typeof KB_ICON_LINK_ID): void {
    if (item === KB_ICON_LINK_ID) {
      setBaseIconMode("url");
    } else {
      setBaseIconMode("preset");
      setBaseIconName(item);
      setBaseIconUrl("");
    }
  }

  function handleIconGridKeyDown(index: number, event: KeyboardEvent): void {
    const total = ICON_GRID_ITEMS.length;
    let nextIndex = -1;
    switch (event.key) {
      case "ArrowRight":
        nextIndex = (index + 1) % total;
        break;
      case "ArrowLeft":
        nextIndex = (index - 1 + total) % total;
        break;
      case "ArrowDown":
        nextIndex = (index + 8) % total;
        break;
      case "ArrowUp":
        nextIndex = (index - 8 + total) % total;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = total - 1;
        break;
    }
    if (nextIndex < 0) return;
    event.preventDefault();
    const targetItem = ICON_GRID_ITEMS[nextIndex];
    if (!targetItem) return;
    selectIconGridItem(targetItem);
    iconCellRefs.get(targetItem)?.focus();
  }

  async function saveBaseForm(): Promise<void> {
    const trimmed = baseName().trim();
    if (!trimmed) {
      setBaseNameInvalid(true);
      setBaseFormError(t("knowledge.base.nameRequired"));
      requestAnimationFrame(() => baseNameInputRef?.focus());
      return;
    }
    const parsedMax = Number.parseInt(baseMaxDocs(), 10);
    const resolvedIconUrl = baseIconMode() === "url" ? baseIconUrl().trim() : "";
    setBaseSaving(true);
    setBaseNameInvalid(false);
    setBaseFormError(null);
    try {
      const editing = editingBase();
      if (editing) {
        const updated = await props.port.updateBase({
          kbId: editing.id,
          name: trimmed,
          description: baseDesc().trim(),
          iconName: baseIconName(),
          iconUrl: resolvedIconUrl,
          defaultOpen: baseDefaultOpen(),
          ...(Number.isInteger(parsedMax) && parsedMax >= 0 ? { maxDocuments: parsedMax } : {}),
        });
        setBases((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      } else {
        const created = await props.port.createBase({
          name: trimmed,
          description: baseDesc().trim(),
          iconName: baseIconName(),
          iconUrl: resolvedIconUrl,
          defaultOpen: baseDefaultOpen(),
          ...(Number.isInteger(parsedMax) && parsedMax >= 0 ? { maxDocuments: parsedMax } : {}),
        });
        setBases((prev) => [created, ...prev]);
        setSelectedBaseId(created.id);
        setActiveTab("documents");
        setView("desk");
      }
      setBaseDialogOpen(false);
    } catch (err) {
      setBaseFormError(errorMessage(err, t("knowledge.base.saveFailed")));
    } finally {
      setBaseSaving(false);
    }
  }

  async function confirmDeleteBase(): Promise<void> {
    const target = deletingBase();
    if (!target) return;
    setDeleteError(null);
    try {
      await props.port.deleteBase(target.id);
      const next = bases().filter((base) => base.id !== target.id);
      setBases(next);
      if (selectedBaseId() === target.id) {
        setPreviewDoc(null);
        setReaderFullscreen(false);
        setSelectedBaseId(next[0]?.id ?? null);
        setView("overview");
      }
      setDeletingBase(null);
    } catch (err) {
      setDeleteError(errorMessage(err, t("knowledge.base.deleteFailed")));
    }
  }

  async function confirmDeleteDoc(): Promise<void> {
    const target = deletingDoc();
    if (!target) return;
    setDeleteError(null);
    try {
      await props.port.deleteDocument(target.id);
      if (previewDoc()?.id === target.id) {
        setPreviewDoc(null);
        setReaderFullscreen(false);
      }
      setDeletingDoc(null);
      await Promise.all([refreshDocuments(target.kbId), refreshBases()]);
    } catch (err) {
      setDeleteError(errorMessage(err, t("knowledge.docs.deleteFailed")));
    }
  }

  async function handleCreateFolder(): Promise<void> {
    const kb = selectedBase();
    const leaf = newFolderName().trim();
    if (!kb) return;
    if (!leaf) {
      setFolderDialogError(t("knowledge.folder.nameRequired"));
      return;
    }
    setFolderSaving(true);
    setFolderDialogError(null);
    try {
      const fullPath = joinKnowledgePath(currentFolder(), leaf);
      await props.port.createFolder({ kbId: kb.id, path: fullPath });
      setFolderDialogOpen(false);
      setNewFolderName("");
      await refreshDocuments(kb.id);
    } catch (err) {
      setFolderDialogError(errorMessage(err, t("knowledge.folder.createFailed")));
    } finally {
      setFolderSaving(false);
    }
  }

  async function handlePickAndUpload(): Promise<void> {
    const kb = selectedBase();
    if (!kb || !props.port.pickFiles || !props.port.importFiles) return;
    setDocsError(null);
    uploadCancelRequested = false;
    try {
      const paths = await props.port.pickFiles();
      if (paths.length === 0) return;
      const folderLabel = currentFolder()
        ? knowledgeBasename(currentFolder())
        : (selectedBase()?.name ?? t("knowledge.folder.rootLabel"));
      for (let i = 0; i < paths.length; i += 1) {
        if (uploadCancelRequested) break;
        const filePath = paths[i];
        if (!filePath) continue;
        const name = filePath.split(/[/\\]/u).at(-1) ?? filePath;
        setUploadState({
          current: i + 1,
          total: paths.length,
          filename: name,
          folder: folderLabel,
          percent: Math.round(((i + 0.5) / paths.length) * 100),
        });
        await props.port.importFiles({
          kbId: kb.id,
          folderPath: currentFolder() || null,
          filePaths: [filePath],
        });
      }
      setUploadState(null);
      await Promise.all([refreshDocuments(kb.id), refreshBases()]);
    } catch (err) {
      setUploadState(null);
      setDocsError(errorMessage(err, t("knowledge.docs.uploadFailed")));
    }
  }

  async function handleDroppedFiles(files: readonly File[], targetFolderOverride?: string): Promise<void> {
    const kb = selectedBase();
    if (!kb || files.length === 0) return;
    const targetFolder = targetFolderOverride !== undefined ? targetFolderOverride : currentFolder();
    const folderLabel = targetFolder
      ? knowledgeBasename(targetFolder)
      : (selectedBase()?.name ?? t("knowledge.folder.rootLabel"));
    setDocsError(null);
    uploadCancelRequested = false;
    if (props.port.uploadBrowserFiles) {
      try {
        await props.port.uploadBrowserFiles({
          kbId: kb.id,
          folderPath: targetFolder || null,
          files,
          onProgress: (prog) => {
            if (uploadCancelRequested) return;
            setUploadState({
              current: prog.index,
              total: prog.total,
              filename: prog.filename,
              folder: folderLabel,
              percent: prog.percent,
            });
          },
        });
        setUploadState(null);
        await Promise.all([refreshDocuments(kb.id), refreshBases()]);
      } catch (err) {
        setUploadState(null);
        setDocsError(errorMessage(err, t("knowledge.docs.uploadFailed")));
      }
    }
  }

  function openCreateNote(): void {
    setNoteEditorMode("create");
    setNoteEditorDocId(null);
    setNoteEditorTitle("");
    setNoteEditorFormat("md");
    setNoteEditorContent("");
    setNoteEditorLoading(false);
    setNoteEditorOpen(true);
  }

  async function openEditNote(doc: KnowledgeDocument): Promise<void> {
    setNoteEditorMode("edit");
    setNoteEditorDocId(doc.id);
    setNoteEditorTitle(doc.title);
    setNoteEditorFormat(doc.filename.toLowerCase().endsWith(".txt") ? "txt" : "md");
    setNoteEditorContent("");
    setNoteEditorLoading(true);
    setNoteEditorOpen(true);
    try {
      const loaded = await props.port.getDocumentPreview(doc.id);
      setNoteEditorContent(loaded.text);
    } catch (err) {
      setDocsError(errorMessage(err, t("knowledge.preview.loadFailed")));
      setNoteEditorOpen(false);
    } finally {
      setNoteEditorLoading(false);
    }
  }

  async function handleSaveNote(values: KnowledgeNoteEditorValues): Promise<void> {
    const kb = selectedBase();
    if (!kb) return;
    if (noteEditorMode() === "create") {
      await props.port.createNote({
        kbId: kb.id,
        folderPath: currentFolder() || null,
        title: values.title,
        content: values.content,
        format: values.format,
      });
    } else {
      const docId = noteEditorDocId();
      if (!docId) return;
      await props.port.updateNote({
        docId,
        title: values.title,
        content: values.content,
      });
    }
    setNoteEditorOpen(false);
    await Promise.all([refreshDocuments(kb.id), refreshBases()]);
  }

  async function handleReindexDoc(doc: KnowledgeDocument): Promise<void> {
    setDocsError(null);
    try {
      await props.port.rebuildDocument(doc.id);
      await refreshDocuments(doc.kbId);
    } catch (err) {
      setDocsError(errorMessage(err, t("knowledge.docs.reindexFailed")));
    }
  }

  async function handleRebuildBase(base: KnowledgeBase): Promise<void> {
    if (!props.port.reindexAll) return;
    setDocsError(null);
    try {
      await props.port.reindexAll({
        kbId: base.id,
        embeddingMode: base.embeddingMode,
        embeddingModel: base.embeddingModel,
      });
      await refreshDocuments(base.id);
    } catch (err) {
      setDocsError(errorMessage(err, t("knowledge.docs.reindexFailed")));
    }
  }

  function openRenameDialog(doc: KnowledgeDocument): void {
    setRenameTarget(doc);
    setRenameValue(knowledgeBasename(knowledgeEntryPath(doc)));
    setRenameError(null);
  }

  async function submitRename(): Promise<void> {
    const target = renameTarget();
    const nextName = renameValue().trim();
    if (!target) return;
    if (!nextName) {
      setRenameError(t("knowledge.rename.required"));
      return;
    }
    setRenameSaving(true);
    setRenameError(null);
    try {
      await props.port.renameDocument({ docId: target.id, newName: nextName });
      setRenameTarget(null);
      await refreshDocuments(target.kbId);
    } catch (err) {
      setRenameError(errorMessage(err, t("knowledge.rename.failed")));
    } finally {
      setRenameSaving(false);
    }
  }

  async function openMoveDialog(doc: KnowledgeDocument): Promise<void> {
    setMoveTarget(doc);
    setMoveDestination(null);
    setMoveError(null);
    setMoveLoading(true);
    try {
      const map: Record<string, KnowledgeDocument[]> = {};
      await Promise.all(
        bases().map(async (base) => {
          map[base.id] = base.id === selectedBaseId() ? documents() : await props.port.listDocuments({ kbId: base.id });
        }),
      );
      setMoveDocsByBase(map);
    } catch (err) {
      setMoveError(errorMessage(err, t("knowledge.move.failed")));
    } finally {
      setMoveLoading(false);
    }
  }

  async function submitMove(): Promise<void> {
    const target = moveTarget();
    const dest = moveDestination();
    if (!target || !dest) return;
    setMoveSaving(true);
    setMoveError(null);
    try {
      await props.port.moveDocuments({
        docIds: [target.id],
        ...(dest.kbId !== target.kbId ? { targetKbId: dest.kbId } : {}),
        targetFolderPath: dest.path,
      });
      setMoveTarget(null);
      await Promise.all([refreshDocuments(selectedBaseId() ?? undefined), refreshBases()]);
    } catch (err) {
      setMoveError(errorMessage(err, t("knowledge.move.failed")));
    } finally {
      setMoveSaving(false);
    }
  }

  async function openLibraryImportDialog(): Promise<void> {
    if (!props.port.listLibraryFiles) return;
    setLibraryDialogOpen(true);
    setLibraryQuery("");
    setLibrarySelectedIds([]);
    setLibraryError(null);
    setLibraryLoading(true);
    try {
      const items = await props.port.listLibraryFiles();
      setLibraryFiles(items);
    } catch (err) {
      setLibraryError(errorMessage(err, t("knowledge.libraryImport.failed")));
    } finally {
      setLibraryLoading(false);
    }
  }

  async function submitLibraryImport(): Promise<void> {
    const kb = selectedBase();
    if (!kb || !props.port.importFromLibrary) return;
    const selectedSet = new Set(librarySelectedIds());
    const chosen = libraryFiles().filter((item) => selectedSet.has(item.id));
    if (chosen.length === 0) return;

    setLibraryImporting(true);
    setLibraryError(null);
    try {
      const byAgent = new Map<string, string[]>();
      for (const item of chosen) {
        const list = byAgent.get(item.agentId) ?? [];
        list.push(item.relativePath);
        byAgent.set(item.agentId, list);
      }
      for (const [agentId, relativePaths] of byAgent) {
        await props.port.importFromLibrary({
          kbId: kb.id,
          folderPath: currentFolder() || null,
          agentId,
          relativePaths,
        });
      }
      setLibraryDialogOpen(false);
      await Promise.all([refreshDocuments(kb.id), refreshBases()]);
    } catch (err) {
      setLibraryError(errorMessage(err, t("knowledge.libraryImport.failed")));
    } finally {
      setLibraryImporting(false);
    }
  }

  function openPreviewForDoc(
    doc: KnowledgeDocument,
    options?: { mode?: KnowledgePreviewMode; page?: number | null; chunkId?: string | null },
  ): void {
    setPreviewMode(options?.mode ?? "file");
    setPreviewPage(options?.page ?? null);
    setPreviewChunkId(options?.chunkId ?? null);
    setPreviewDoc(doc);
  }

  function openHitInPreview(hit: KnowledgeSearchHit): void {
    setView("desk");
    setActiveTab("documents");
    const match = documents().find((doc) => doc.id === hit.docId);
    if (match) {
      openPreviewForDoc(match, {
        mode: isPdfKnowledgeDocument(match) && hit.pageStart ? "file" : "chunks",
        page: hit.pageStart,
        chunkId: hit.chunkId,
      });
      return;
    }
    setSelectedBaseId(hit.kbId);
    void props.port.listDocuments({ kbId: hit.kbId }).then((docs) => {
      setDocuments(docs);
      const loaded = docs.find((doc) => doc.id === hit.docId);
      if (loaded) {
        openPreviewForDoc(loaded, {
          mode: isPdfKnowledgeDocument(loaded) && hit.pageStart ? "file" : "chunks",
          page: hit.pageStart,
          chunkId: hit.chunkId,
        });
      }
    });
  }

  function triggerArchitect(preset: KnowledgeArchitectTriggerRequest["preset"]): void {
    setArchitectTrigger({
      nonce: Date.now(),
      preset,
      kbId: selectedBaseId() ?? undefined,
    });
  }

  const architectContext: KnowledgeArchitectSlotContext = {
    port: props.port,
    bases,
    selectedBase,
    currentFolder,
    onRefreshBases: refreshBases,
    onRefreshDocuments: refreshDocuments,
    onSelectBase: selectBase,
    onHighlightDoc: highlightDocument,
    onOpenPreview: (docId, options) => {
      const match = documents().find((doc) => doc.id === docId);
      if (match) openPreviewForDoc(match, options);
    },
    triggerRequest: architectTrigger,
    clearTriggerRequest: () => setArchitectTrigger(null),
  };

  function renderDocStatus(doc: KnowledgeDocument): JSX.Element | null {
    if (doc.isDir) {
      const count = folderDocCounts().get(knowledgeEntryPath(doc)) ?? 0;
      return <span class="kb-doc-meta-cell">{t("knowledge.docs.folderItemCount", { count })}</span>;
    }
    switch (doc.status) {
      case "ready":
        return null;
      case "pending":
      case "queued":
        return (
          <span class="kb-doc-status kb-doc-status-busy">
            <Clock3 class="kb-doc-status-icon" aria-hidden="true" />
            <span class="kb-truncate">{t("knowledge.status.waiting")}</span>
          </span>
        );
      case "reading":
      case "ocr":
      case "chunking":
      case "embedding": {
        const phrase =
          doc.status === "reading"
            ? t("knowledge.status.readingShort")
            : doc.status === "ocr"
              ? t("knowledge.status.ocrShort")
              : doc.status === "chunking"
                ? t("knowledge.status.chunkingShort")
                : t("knowledge.status.embeddingShort");
        return (
          <span class="kb-doc-status kb-doc-status-busy">
            <span class="kb-spin" aria-hidden="true" />
            <span class="kb-truncate">{phrase}</span>
            <Show when={doc.progress > 0}>
              <span class="kb-num">{Math.round(doc.progress)}%</span>
            </Show>
          </span>
        );
      }
      case "no_text_layer":
        return (
          <span class="kb-doc-status kb-doc-status-warn">
            <TriangleAlert class="kb-doc-status-icon" aria-hidden="true" />
            <span class="kb-truncate">
              {isReadingSplit() ? t("knowledge.status.noTextLayerShort") : t("knowledge.status.noTextLayerWarn")}
            </span>
          </span>
        );
      case "failed": {
        const fullError = doc.errorMessage || t("knowledge.status.failed");
        const reason = shortFailureReason(doc.errorMessage) || t("knowledge.status.failed");
        return (
          <MotionTooltip content={fullError}>
            <span class="kb-doc-status kb-doc-status-bad">
              <TriangleAlert class="kb-doc-status-icon" aria-hidden="true" />
              <span class="kb-truncate">{reason}</span>
            </span>
          </MotionTooltip>
        );
      }
    }
  }

  function renderDocActions(doc: KnowledgeDocument): JSX.Element {
    if (isReadingSplit()) {
      if (!doc.isDir && (doc.status === "no_text_layer" || doc.status === "failed")) {
        return <div class="kb-doc-actions-inline">{renderDocMoreMenu(doc)}</div>;
      }
      return <div class="kb-doc-actions">{renderDocMoreMenu(doc)}</div>;
    }
    if (!doc.isDir && doc.status === "no_text_layer") {
      return (
        <div class="kb-doc-actions-inline">
          <Show when={canManage() && props.port.getEngineSettings}>
            <Button
              variant="link"
              size="xs"
              type="button"
              class="kb-doc-inline-link"
              onClick={() => openEngineAt("ocr")}
            >
              {t("knowledge.docs.enableOcr")}
            </Button>
          </Show>
          {renderDocMoreMenu(doc)}
        </div>
      );
    }
    if (!doc.isDir && doc.status === "failed") {
      return (
        <div class="kb-doc-actions-inline">
          <Show when={canManage()}>
            <Button
              variant="link"
              size="xs"
              type="button"
              class="kb-doc-inline-link"
              onClick={() => void handleReindexDoc(doc)}
            >
              {t("knowledge.docs.retry")}
            </Button>
          </Show>
          {renderDocMoreMenu(doc)}
        </div>
      );
    }
    return (
      <div class="kb-doc-actions">
        <Show when={canManage() && !doc.isDir}>
          <IconButton
            variant="ghost"
            size="icon-xs"
            label={t("knowledge.docs.reindex")}
            onClick={() => void handleReindexDoc(doc)}
          >
            <RefreshCw aria-hidden="true" />
          </IconButton>
        </Show>
        {renderDocMoreMenu(doc)}
      </div>
    );
  }

  function renderDocMoreMenu(doc: KnowledgeDocument): JSX.Element {
    return (
      <Show when={canManage()}>
        <DropdownMenu.Root placement="bottom-end" gutter={4}>
          <DropdownMenu.Trigger as={IconButton} variant="ghost" size="icon-xs" label={t("knowledge.docs.moreActions")}>
            <Ellipsis aria-hidden="true" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content class="kb-action-menu" data-kb-top-layer="">
              <Show
                when={isReadingSplit() && !doc.isDir && doc.status === "no_text_layer" && props.port.getEngineSettings}
              >
                <DropdownMenu.Item onSelectAfterClose={() => openEngineAt("ocr")}>
                  <SlidersHorizontal class="kb-menu-icon" aria-hidden="true" />
                  <span>{t("knowledge.docs.enableOcr")}</span>
                </DropdownMenu.Item>
              </Show>
              <Show when={isReadingSplit() && !doc.isDir && doc.status === "failed"}>
                <DropdownMenu.Item onSelectAfterClose={() => void handleReindexDoc(doc)}>
                  <RefreshCw class="kb-menu-icon" aria-hidden="true" />
                  <span>{t("knowledge.docs.retry")}</span>
                </DropdownMenu.Item>
              </Show>
              <Show when={!doc.isDir && isEditableKnowledgeDocument(doc)}>
                <DropdownMenu.Item onSelectAfterClose={() => void openEditNote(doc)}>
                  <Pencil class="kb-menu-icon" aria-hidden="true" />
                  <span>{t("knowledge.docs.editNote")}</span>
                </DropdownMenu.Item>
              </Show>
              <Show when={!doc.isDir}>
                <DropdownMenu.Item onSelectAfterClose={() => void handleReindexDoc(doc)}>
                  <RefreshCw class="kb-menu-icon" aria-hidden="true" />
                  <span>{t("knowledge.docs.reindex")}</span>
                </DropdownMenu.Item>
              </Show>
              <DropdownMenu.Item onSelectAfterClose={() => openRenameDialog(doc)}>
                <Pencil class="kb-menu-icon" aria-hidden="true" />
                <span>{t("knowledge.docs.rename")}</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item onSelectAfterClose={() => void openMoveDialog(doc)}>
                <FolderInput class="kb-menu-icon" aria-hidden="true" />
                <span>{t("knowledge.docs.move")}</span>
              </DropdownMenu.Item>
              <DropdownMenu.Separator />
              <DropdownMenu.Item
                class="kb-menu-item-danger"
                onSelectAfterClose={() => {
                  setDeleteError(null);
                  setDeletingDoc(doc);
                }}
              >
                <Trash2 class="kb-menu-icon" aria-hidden="true" />
                <span>{t("knowledge.docs.delete")}</span>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </Show>
    );
  }

  function renderCreateDropdown(compact?: boolean): JSX.Element {
    return (
      <DropdownMenu.Root placement="bottom-end" gutter={4}>
        <DropdownMenu.Trigger
          as={compact ? IconButton : Button}
          variant="outline"
          size={compact ? "icon-sm" : "sm"}
          label={compact ? t("knowledge.docs.newMenu") : undefined}
        >
          <Plus aria-hidden="true" />
          <Show when={!compact}>
            <span>{t("knowledge.docs.newMenu")}</span>
            <ChevronDown class="kb-btn-chev" aria-hidden="true" />
          </Show>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content class="kb-action-menu" data-kb-top-layer="">
            <DropdownMenu.Item
              onSelectAfterClose={() => {
                setNewFolderName("");
                setFolderDialogError(null);
                setFolderDialogOpen(true);
              }}
            >
              <FolderPlus class="kb-menu-icon" aria-hidden="true" />
              <span>{t("knowledge.folder.newFolder")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelectAfterClose={openCreateNote}>
              <FilePlus class="kb-menu-icon" aria-hidden="true" />
              <span>{t("knowledge.docs.newNote")}</span>
            </DropdownMenu.Item>
            <Show when={props.port.listLibraryFiles && props.port.importFromLibrary}>
              <DropdownMenu.Item onSelectAfterClose={() => void openLibraryImportDialog()}>
                <FolderInput class="kb-menu-icon" aria-hidden="true" />
                <span>{t("knowledge.docs.importLibrary")}</span>
              </DropdownMenu.Item>
            </Show>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    );
  }

  function renderBaseMenu(base: KnowledgeBase): JSX.Element {
    return (
      <DropdownMenu.Root placement="bottom-end" gutter={4}>
        <DropdownMenu.Trigger as={IconButton} variant="ghost" size="icon-sm" label={t("knowledge.base.moreActions")}>
          <Ellipsis aria-hidden="true" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content class="kb-action-menu" data-kb-top-layer="">
            <Show when={props.onAddToChat}>
              {(addToChat) => (
                <DropdownMenu.Item onSelectAfterClose={() => addToChat()(base.id)}>
                  <MessageCirclePlus class="kb-menu-icon" aria-hidden="true" />
                  <span>{t("knowledge.base.addToChat")}</span>
                </DropdownMenu.Item>
              )}
            </Show>
            <Show when={canManage()}>
              <DropdownMenu.Item onSelectAfterClose={() => openEditBaseDialog(base)}>
                <Pencil class="kb-menu-icon" aria-hidden="true" />
                <span>{t("knowledge.base.edit")}</span>
              </DropdownMenu.Item>
              <Show when={props.port.getEngineSettings}>
                <DropdownMenu.Item onSelectAfterClose={() => openEngineAt("embedding")}>
                  <SlidersHorizontal class="kb-menu-icon" aria-hidden="true" />
                  <span>{t("knowledge.page.engineSettings")}</span>
                </DropdownMenu.Item>
              </Show>
              <Show when={props.port.reindexAll}>
                <DropdownMenu.Item onSelectAfterClose={() => void handleRebuildBase(base)}>
                  <RefreshCw class="kb-menu-icon" aria-hidden="true" />
                  <span>{t("knowledge.desk.rebuildAll")}</span>
                </DropdownMenu.Item>
              </Show>
              <DropdownMenu.Separator />
              <DropdownMenu.Item
                class="kb-menu-item-danger"
                onSelectAfterClose={() => {
                  setDeleteError(null);
                  setDeletingBase(base);
                }}
              >
                <Trash2 class="kb-menu-icon" aria-hidden="true" />
                <span>{t("knowledge.base.delete")}</span>
              </DropdownMenu.Item>
            </Show>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    );
  }

  const baseDialogPreviewIconName = () => (baseIconMode() === "url" ? "book-open" : baseIconName());
  const baseDialogPreviewIconUrl = () => (baseIconMode() === "url" ? baseIconUrl().trim() || undefined : undefined);

  return (
    <section
      ref={(el) => {
        workbenchRef = el;
      }}
      class="kb-workbench"
      aria-label={t("knowledge.page.title")}
      data-view={view()}
      data-kb-reading={isReadingSplit() ? "true" : undefined}
      onDragEnter={(event) => {
        if (!canManage() || view() !== "desk" || !selectedBase() || activeTab() !== "documents") return;
        event.preventDefault();
        dragDepth += 1;
        setDragActive(true);
      }}
      onDragOver={(event) => {
        if (!canManage() || view() !== "desk" || !selectedBase() || activeTab() !== "documents") return;
        event.preventDefault();
      }}
      onDragLeave={(event) => {
        if (!canManage() || view() !== "desk" || !selectedBase() || activeTab() !== "documents") return;
        event.preventDefault();
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) {
          setDragActive(false);
          setDragHoverFolder(null);
        }
      }}
      onDrop={(event) => {
        if (!canManage() || view() !== "desk" || !selectedBase() || activeTab() !== "documents") return;
        event.preventDefault();
        dragDepth = 0;
        setDragActive(false);
        setDragHoverFolder(null);
        const dropped = Array.from(event.dataTransfer?.files ?? []);
        if (dropped.length > 0) void handleDroppedFiles(dropped);
      }}
    >
      <main class="kb-main-pane">
        <Show
          when={view() === "desk" && selectedBase()}
          fallback={
            /* View 1: Overview Gallery or 0-KB Empty State */
            <Show
              when={!isZeroBasesEmpty()}
              fallback={
                <div class="kb-empty-state" data-has-architect={props.architectSlot ? "true" : "false"}>
                  <div class="kb-empty-inner">
                    <h1 class="kb-empty-title">{t("knowledge.empty.noBasesHeadline")}</h1>
                    <p class="kb-empty-desc">{t("knowledge.empty.noBasesSubline")}</p>
                    <div class="kb-steps-inline">
                      <span>
                        <b>{t("knowledge.empty.step1Num")}</b> {t("knowledge.empty.step1Label")}
                      </span>
                      <span>
                        <b>{t("knowledge.empty.step2Num")}</b> {t("knowledge.empty.step2Label")}
                      </span>
                      <span>
                        <b>{t("knowledge.empty.step3Num")}</b> {t("knowledge.empty.step3Label")}
                      </span>
                      <span>
                        <b>{t("knowledge.empty.step4Num")}</b> {t("knowledge.empty.step4Label")}
                      </span>
                    </div>
                    <Show when={canManage()}>
                      <div class="kb-empty-actions">
                        <Button variant="outline" type="button" onClick={openCreateBaseDialog}>
                          <Plus aria-hidden="true" />
                          <span>{t("knowledge.empty.manualCreateBase")}</span>
                        </Button>
                        <Show when={!props.architectSlot && props.port.builderSend}>
                          <Button variant="default" type="button" onClick={() => triggerArchitect("build-folder")}>
                            <Plus aria-hidden="true" />
                            <span>{t("knowledge.page.createBase")}</span>
                          </Button>
                        </Show>
                      </div>
                    </Show>
                  </div>
                </div>
              }
            >
              <div class="kb-overview">
                <header class="kb-ov-head">
                  <div class="kb-ov-head-copy">
                    <h1 class="kb-ov-title">{t("knowledge.page.title")}</h1>
                    <Show when={!basesLoading() && !basesError()}>
                      <p class="kb-ov-summary">
                        {t("knowledge.overview.summary", {
                          baseCount: bases().length,
                          docCount: totalDocCount(),
                          defaultCount: defaultOpenCount(),
                        })}
                      </p>
                    </Show>
                  </div>

                  <div class="kb-ov-controls">
                    <FieldHost class="kb-ov-search-host">
                      <Search class="kb-field-icon" aria-hidden="true" />
                      <Input
                        value={overviewSearch()}
                        onValueChange={setOverviewSearch}
                        placeholder={t("knowledge.overview.searchPlaceholder")}
                        aria-label={t("knowledge.overview.searchPlaceholder")}
                      />
                    </FieldHost>
                    <Show when={canManage() && props.port.getEngineSettings}>
                      <Show
                        when={!isNarrow()}
                        fallback={
                          <IconButton
                            variant="outline"
                            size="icon-sm"
                            label={t("knowledge.page.engineSettings")}
                            onClick={() => openEngineAt("embedding")}
                          >
                            <SlidersHorizontal aria-hidden="true" />
                          </IconButton>
                        }
                      >
                        <Button variant="outline" size="sm" type="button" onClick={() => openEngineAt("embedding")}>
                          <SlidersHorizontal aria-hidden="true" />
                          <span>{t("knowledge.page.engineSettings")}</span>
                        </Button>
                      </Show>
                    </Show>
                    <Show when={canManage()}>
                      <Show
                        when={!isNarrow()}
                        fallback={
                          <IconButton
                            variant="default"
                            size="icon-sm"
                            label={t("knowledge.page.createBase")}
                            onClick={openCreateBaseDialog}
                          >
                            <Plus aria-hidden="true" />
                          </IconButton>
                        }
                      >
                        <Button variant="default" size="sm" type="button" onClick={openCreateBaseDialog}>
                          <Plus aria-hidden="true" />
                          <span>{t("knowledge.page.createBase")}</span>
                        </Button>
                      </Show>
                    </Show>
                  </div>
                </header>

                <Show when={basesError()}>
                  {(err) => (
                    <div class="kb-ov-error-banner" role="alert">
                      <TriangleAlert class="kb-ov-error-icon" aria-hidden="true" />
                      <span class="kb-truncate">{t("knowledge.overview.loadError", { reason: err() })}</span>
                      <Button variant="link" size="xs" type="button" onClick={() => void refreshBases()}>
                        {t("knowledge.page.retry")}
                      </Button>
                    </div>
                  )}
                </Show>

                <Show
                  when={!basesLoading()}
                  fallback={
                    <div class="kb-slip-grid" aria-busy="true">
                      <span class="sr-only">{t("knowledge.page.loading")}</span>
                      <div class="kb-slip-skeleton" />
                      <div class="kb-slip-skeleton" />
                      <div class="kb-slip-skeleton" />
                    </div>
                  }
                >
                  <Show
                    when={filteredOverviewBases().length > 0 || !overviewSearch().trim()}
                    fallback={<p class="kb-muted-copy">{t("knowledge.overview.noMatches")}</p>}
                  >
                    <div class="kb-slip-grid">
                      <For each={filteredOverviewBases()}>
                        {(base) => {
                          const vecProgress = () => baseVectorProgress(base.id);
                          return (
                            <article class="kb-slip">
                              <BasePresetIcon
                                name={base.iconName}
                                iconUrl={base.iconUrl}
                                alt={base.name}
                                size="md"
                                class="kb-slip-ava"
                              />
                              <Button
                                variant="ghost"
                                type="button"
                                class="kb-slip-title-btn"
                                title={base.name}
                                onClick={() => selectBase(base.id)}
                              >
                                <span class="kb-slip-name kb-truncate">{base.name}</span>
                              </Button>
                              <div class="kb-slip-acts">
                                <Show when={props.onAddToChat}>
                                  {(addToChat) => (
                                    <Button
                                      variant="secondary"
                                      size="xs"
                                      type="button"
                                      onClick={() => addToChat()(base.id)}
                                    >
                                      <MessageCirclePlus aria-hidden="true" />
                                      <span>{t("knowledge.base.addToChat")}</span>
                                    </Button>
                                  )}
                                </Show>
                                {renderBaseMenu(base)}
                              </div>

                              <p class="kb-slip-desc">{base.description || "—"}</p>

                              <div class="kb-slip-footer">
                                <Show
                                  when={vecProgress()}
                                  fallback={
                                    <>
                                      <span>{t("knowledge.overview.slipDocsCount", { count: base.docCount })}</span>
                                      <span class="kb-meta-dot" aria-hidden="true">
                                        ·
                                      </span>
                                      <span>{embeddingModeLabel(base.embeddingMode)}</span>
                                      <span class="kb-meta-dot" aria-hidden="true">
                                        ·
                                      </span>
                                      <span>{format.date(base.updatedAt, { dateStyle: "short" })}</span>
                                      <span class="kb-spacer" />
                                      <Show when={base.defaultOpen}>
                                        <Badge variant="outline" class="kb-slip-default-tag">
                                          {t("knowledge.base.defaultOpenBadge")}
                                        </Badge>
                                      </Show>
                                    </>
                                  }
                                >
                                  {(prog) => (
                                    <>
                                      <span>{t("knowledge.overview.slipDocsCount", { count: base.docCount })}</span>
                                      <span class="kb-meta-dot" aria-hidden="true">
                                        ·
                                      </span>
                                      <span class="kb-slip-busy">
                                        <span class="kb-spin" aria-hidden="true" />
                                        <span>
                                          {t("knowledge.overview.vectorizing", {
                                            completed: prog().completed,
                                            total: prog().total,
                                          })}
                                        </span>
                                      </span>
                                    </>
                                  )}
                                </Show>
                              </div>

                              <Show when={vecProgress()}>
                                {(prog) => (
                                  <div class="kb-hairline kb-slip-hair" aria-hidden="true">
                                    <span class="kb-hairline-fill" style={{ width: `${prog().percent}%` }} />
                                  </div>
                                )}
                              </Show>
                            </article>
                          );
                        }}
                      </For>

                      <Show when={canManage() && !overviewSearch().trim()}>
                        <Button
                          variant="ghost"
                          type="button"
                          class="kb-slip kb-slip-new"
                          onClick={openCreateBaseDialog}
                        >
                          <Plus aria-hidden="true" />
                          <span>{t("knowledge.page.createBase")}</span>
                        </Button>
                      </Show>
                    </div>
                  </Show>
                </Show>
              </div>
            </Show>
          }
        >
          {(base) => (
            /* View 2 & 3: Single-KB Desk + Embedded Split-Pane Reader */
            <div class="kb-workspace-column">
              <header class="kb-desk-head">
                <div class="kb-desk-title-row">
                  <Show
                    when={!isNarrow()}
                    fallback={
                      <div class="kb-mobile-head">
                        <IconButton
                          variant="ghost"
                          size="icon-sm"
                          label={t("knowledge.desk.backToOverview")}
                          onClick={goOverview}
                        >
                          <ChevronLeft aria-hidden="true" />
                        </IconButton>
                        <BasePresetIcon name={base().iconName} iconUrl={base().iconUrl} alt={base().name} size="sm" />
                        <h2 class="kb-mobile-title kb-truncate">{base().name}</h2>
                        <span class="kb-spacer" />
                        {renderBaseMenu(base())}
                      </div>
                    }
                  >
                    <DropdownMenu.Root placement="bottom-start" gutter={6}>
                      <DropdownMenu.Trigger
                        as={Button}
                        variant="ghost"
                        type="button"
                        class="kb-base-switcher"
                        aria-label={t("knowledge.desk.switchBase")}
                      >
                        <BasePresetIcon name={base().iconName} iconUrl={base().iconUrl} alt={base().name} size="md" />
                        <span class="kb-base-switcher-name kb-truncate">{base().name}</span>
                        <ChevronDown class="kb-base-switcher-chev" aria-hidden="true" />
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content class="kb-action-menu kb-switcher-menu" data-kb-top-layer="">
                          <DropdownMenu.Item onSelectAfterClose={goOverview}>
                            <Layers class="kb-menu-icon" aria-hidden="true" />
                            <span>{t("knowledge.overview.allBases")}</span>
                          </DropdownMenu.Item>
                          <DropdownMenu.Separator />
                          <For each={bases()}>
                            {(candidate) => (
                              <DropdownMenu.Item onSelectAfterClose={() => selectBase(candidate.id)}>
                                <BasePresetIcon
                                  name={candidate.iconName}
                                  iconUrl={candidate.iconUrl}
                                  alt={candidate.name}
                                  size="sm"
                                />
                                <span class="kb-truncate">{candidate.name}</span>
                                <Show when={candidate.id === base().id}>
                                  <Check class="kb-menu-check" aria-hidden="true" />
                                </Show>
                              </DropdownMenu.Item>
                            )}
                          </For>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>

                    <div class="kb-desk-meta">
                      <span class="kb-num">{t("knowledge.overview.slipDocsCount", { count: base().docCount })}</span>
                      <span class="kb-meta-dot" aria-hidden="true">
                        ·
                      </span>
                      <span>{embeddingModeLabel(base().embeddingMode)}</span>
                      <Show when={base().embeddingModel}>
                        {(model) => (
                          <>
                            <span class="kb-meta-dot" aria-hidden="true">
                              ·
                            </span>
                            <span class="kb-truncate">{model()}</span>
                          </>
                        )}
                      </Show>
                      <Show when={base().defaultOpen}>
                        <span class="kb-meta-dot" aria-hidden="true">
                          ·
                        </span>
                        <span>{t("knowledge.base.defaultOpenBadge")}</span>
                      </Show>
                    </div>

                    <span class="kb-spacer" />

                    <div class="kb-desk-actions">
                      <Show when={props.onAddToChat}>
                        {(addToChat) => (
                          <Button variant="secondary" size="sm" type="button" onClick={() => addToChat()(base().id)}>
                            <MessageCirclePlus aria-hidden="true" />
                            <span>{t("knowledge.base.addToChat")}</span>
                          </Button>
                        )}
                      </Show>
                      <Show when={canManage() && props.port.getEngineSettings}>
                        <IconButton
                          variant="ghost"
                          size="icon-sm"
                          label={t("knowledge.page.engineSettings")}
                          tooltip={t("knowledge.desk.engineShort")}
                          onClick={() => openEngineAt("embedding")}
                        >
                          <SlidersHorizontal aria-hidden="true" />
                        </IconButton>
                      </Show>
                      {renderBaseMenu(base())}
                    </div>
                  </Show>
                </div>

                <div class="kb-desk-nav">
                  <SlidingTabs.Root
                    value={activeTab()}
                    onChange={(next) => {
                      if (next === "documents" || next === "search" || next === "acl") setActiveTab(next);
                    }}
                  >
                    <SlidingTabs.List
                      class={isNarrow() ? "kb-segmented-tabs kb-segmented-tabs-full" : "kb-segmented-tabs"}
                    >
                      <SlidingTabs.Trigger value="documents">{t("knowledge.page.tabDocuments")}</SlidingTabs.Trigger>
                      <SlidingTabs.Trigger value="search">{t("knowledge.page.tabSearch")}</SlidingTabs.Trigger>
                      <SlidingTabs.Trigger value="acl">{t("knowledge.page.tabAcl")}</SlidingTabs.Trigger>
                    </SlidingTabs.List>
                  </SlidingTabs.Root>
                </div>
              </header>

              {/* Tab 1: Documents */}
              <Show when={activeTab() === "documents"}>
                <div
                  class="kb-desk"
                  data-outline={showOutline() ? "true" : "false"}
                  data-reading={isReadingSplit() ? "true" : "false"}
                >
                  {/* 224px Borderless Text Outline */}
                  <Show when={showOutline()}>
                    <aside class="kb-otree" aria-label={t("knowledge.folder.treeTitle")}>
                      <div
                        class="kb-otree-row"
                        data-depth="0"
                        data-selected={currentFolder() === "" ? "true" : "false"}
                        data-drop-target={dragHoverFolder() === "" ? "true" : "false"}
                      >
                        <span class="kb-otree-spacer" aria-hidden="true" />
                        <Button
                          variant="ghost"
                          size="xs"
                          type="button"
                          class="kb-otree-btn"
                          aria-current={currentFolder() === "" ? "location" : undefined}
                          data-root={KNOWLEDGE_FOLDER_ROOT}
                          onClick={() => setCurrentFolder("")}
                          onDragEnter={(event: DragEvent) => {
                            if (!canManage()) return;
                            event.preventDefault();
                            event.stopPropagation();
                            setDragHoverFolder("");
                          }}
                          onDragOver={(event: DragEvent) => {
                            if (!canManage()) return;
                            event.preventDefault();
                            event.stopPropagation();
                          }}
                          onDragLeave={(event: DragEvent) => {
                            if (!canManage()) return;
                            event.stopPropagation();
                            if (dragHoverFolder() === "") setDragHoverFolder(null);
                          }}
                          onDrop={(event: DragEvent) => {
                            if (!canManage()) return;
                            event.preventDefault();
                            event.stopPropagation();
                            dragDepth = 0;
                            setDragActive(false);
                            setDragHoverFolder(null);
                            const dropped = Array.from(event.dataTransfer?.files ?? []);
                            if (dropped.length > 0) void handleDroppedFiles(dropped, "");
                          }}
                        >
                          <Layers class="kb-otree-glyph" aria-hidden="true" />
                          <span class="kb-truncate">{t("knowledge.desk.allDocs")}</span>
                          <span class="kb-otree-count">{allNonDirDocCount()}</span>
                        </Button>
                      </div>

                      <FolderTreeBranch
                        nodes={folderTree()}
                        currentFolder={currentFolder()}
                        expanded={expandedFolders()}
                        folderDocCounts={folderDocCounts()}
                        dragHoverFolder={dragHoverFolder()}
                        canDrop={canManage()}
                        onToggleExpand={(path) => setExpandedFolders((prev) => ({ ...prev, [path]: !prev[path] }))}
                        onSelect={(path) => setCurrentFolder(path)}
                        onDragEnterFolder={(path) => setDragHoverFolder(path)}
                        onDragLeaveFolder={(path) => {
                          if (dragHoverFolder() === path) setDragHoverFolder(null);
                        }}
                        onDropOnFolder={(path, files) => {
                          dragDepth = 0;
                          setDragActive(false);
                          setDragHoverFolder(null);
                          if (files.length > 0) void handleDroppedFiles(files, path);
                        }}
                        depth={0}
                      />

                      <Show when={canManage()}>
                        <Button
                          variant="ghost"
                          size="xs"
                          type="button"
                          class="kb-otree-add"
                          onClick={() => {
                            setNewFolderName("");
                            setFolderDialogError(null);
                            setFolderDialogOpen(true);
                          }}
                        >
                          <FolderPlus aria-hidden="true" />
                          <span>{t("knowledge.folder.newFolder")}</span>
                        </Button>
                      </Show>
                    </aside>
                  </Show>

                  {/* Documents Pane */}
                  <section class="kb-docs-pane" data-dragging={dragActive() ? "true" : "false"}>
                    <div class="kb-toolbar">
                      <div class="kb-toolbar-left">
                        <Show
                          when={!isNarrow()}
                          fallback={
                            <Popover.Root open={mobileFolderPopoverOpen()} onOpenChange={setMobileFolderPopoverOpen}>
                              <Popover.Trigger
                                as={Button}
                                variant="outline"
                                size="xs"
                                type="button"
                                class="kb-folder-popover-trigger"
                              >
                                <FolderOpen aria-hidden="true" />
                                <span class="kb-truncate">
                                  {currentFolder() ? knowledgeBasename(currentFolder()) : t("knowledge.desk.allDocs")}
                                </span>
                                <ChevronDown aria-hidden="true" />
                              </Popover.Trigger>
                              <Popover.Portal>
                                <Popover.Content class="kb-folder-popover" data-kb-top-layer="">
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    type="button"
                                    class="kb-otree-btn"
                                    onClick={() => {
                                      setCurrentFolder("");
                                      setMobileFolderPopoverOpen(false);
                                    }}
                                  >
                                    <Layers class="kb-otree-glyph" aria-hidden="true" />
                                    <span class="kb-truncate">{t("knowledge.desk.allDocs")}</span>
                                    <span class="kb-otree-count">{allNonDirDocCount()}</span>
                                  </Button>
                                  <FolderTreeBranch
                                    nodes={folderTree()}
                                    currentFolder={currentFolder()}
                                    expanded={expandedFolders()}
                                    folderDocCounts={folderDocCounts()}
                                    dragHoverFolder={null}
                                    canDrop={false}
                                    onToggleExpand={(path) =>
                                      setExpandedFolders((prev) => ({ ...prev, [path]: !prev[path] }))
                                    }
                                    onSelect={(path) => {
                                      setCurrentFolder(path);
                                      setMobileFolderPopoverOpen(false);
                                    }}
                                    onDragEnterFolder={() => undefined}
                                    onDragLeaveFolder={() => undefined}
                                    onDropOnFolder={() => undefined}
                                    depth={0}
                                  />
                                </Popover.Content>
                              </Popover.Portal>
                            </Popover.Root>
                          }
                        >
                          <IconButton
                            variant="ghost"
                            size="icon-xs"
                            label={
                              showOutline() ? t("knowledge.page.collapseFolders") : t("knowledge.page.expandFolders")
                            }
                            onClick={() => {
                              if (isReadingSplit()) {
                                setPreviewDoc(null);
                                setReaderFullscreen(false);
                                setOutlineOpen(true);
                              } else {
                                setOutlineOpen((open) => !open);
                              }
                            }}
                          >
                            <PanelLeft aria-hidden="true" />
                          </IconButton>

                          <nav class="kb-crumb" aria-label={t("knowledge.folder.breadcrumbLabel")}>
                            <For each={breadcrumbs()}>
                              {(crumb, index) => (
                                <>
                                  <Show when={index() > 0}>
                                    <ChevronRight class="kb-crumb-sep" aria-hidden="true" />
                                  </Show>
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    type="button"
                                    class={
                                      index() === breadcrumbs().length - 1
                                        ? "kb-crumb-item kb-crumb-item-current"
                                        : "kb-crumb-item"
                                    }
                                    onClick={() => setCurrentFolder(crumb.path)}
                                  >
                                    {crumb.label}
                                  </Button>
                                </>
                              )}
                            </For>
                            <span class="kb-crumb-count">
                              {t("knowledge.overview.slipDocsCount", { count: previewableDocuments().length })}
                            </span>
                          </nav>
                        </Show>
                      </div>

                      <div class="kb-toolbar-right">
                        <Show when={!isReadingSplit() && !isNarrow()}>
                          <FieldHost class="kb-toolbar-filter">
                            <Search class="kb-field-icon" aria-hidden="true" />
                            <Input
                              size="sm"
                              value={docFilterQuery()}
                              onValueChange={setDocFilterQuery}
                              placeholder={t("knowledge.docs.filterPlaceholder")}
                              aria-label={t("knowledge.docs.filterPlaceholder")}
                            />
                          </FieldHost>

                          <SlidingTabs.Root
                            value={docsView()}
                            onChange={(next) => {
                              const mode: DocsViewMode = next === "grid" ? "grid" : "list";
                              setDocsView(mode);
                              writeStoredValue(DOCS_VIEW_STORAGE_KEY, mode);
                            }}
                          >
                            <SlidingTabs.List class="kb-segmented-tabs kb-view-toggle">
                              <SlidingTabs.Trigger value="list" aria-label={t("knowledge.docs.viewList")}>
                                <List aria-hidden="true" />
                              </SlidingTabs.Trigger>
                              <SlidingTabs.Trigger value="grid" aria-label={t("knowledge.docs.viewGrid")}>
                                <LayoutGrid aria-hidden="true" />
                              </SlidingTabs.Trigger>
                            </SlidingTabs.List>
                          </SlidingTabs.Root>
                        </Show>

                        <Show when={canManage()}>
                          <Show when={!isReadingSplit()}>{renderCreateDropdown(isNarrow())}</Show>
                          <Show when={props.port.pickFiles && props.port.importFiles}>
                            <Show
                              when={!isNarrow()}
                              fallback={
                                <IconButton
                                  variant="default"
                                  size="icon-sm"
                                  label={t("knowledge.docs.upload")}
                                  disabled={uploadState() !== null}
                                  onClick={() => void handlePickAndUpload()}
                                >
                                  <Upload aria-hidden="true" />
                                </IconButton>
                              }
                            >
                              <Button
                                variant="default"
                                size="sm"
                                type="button"
                                disabled={uploadState() !== null}
                                onClick={() => void handlePickAndUpload()}
                              >
                                <Upload aria-hidden="true" />
                                <span>{t("knowledge.docs.upload")}</span>
                              </Button>
                            </Show>
                          </Show>
                        </Show>
                      </div>
                    </div>

                    <Show when={uploadState()}>
                      {(prog) => (
                        <div class="kb-uploading" aria-live="polite">
                          <span class="kb-spin" aria-hidden="true" />
                          <span class="kb-truncate">
                            {t("knowledge.docs.uploadingInline", {
                              current: prog().current,
                              total: prog().total,
                              folder: prog().folder,
                              name: prog().filename,
                            })}
                          </span>
                          <div class="kb-hairline kb-uploading-hair" aria-hidden="true">
                            <span class="kb-hairline-fill" style={{ width: `${Math.max(4, prog().percent)}%` }} />
                          </div>
                          <span class="kb-spacer" />
                          <Button
                            variant="link"
                            size="xs"
                            type="button"
                            onClick={() => {
                              uploadCancelRequested = true;
                              setUploadState(null);
                            }}
                          >
                            {t("knowledge.docs.cancelUpload")}
                          </Button>
                        </div>
                      )}
                    </Show>

                    <Show when={docsError()}>
                      {(err) => (
                        <Alert tone="danger" report={false} class="kb-inline-alert">
                          <AlertIcon>
                            <TriangleAlert />
                          </AlertIcon>
                          <AlertContent>
                            <AlertDescription>{err()}</AlertDescription>
                          </AlertContent>
                        </Alert>
                      )}
                    </Show>

                    <div class="kb-docs-scroll">
                      <Show
                        when={!docsLoading()}
                        fallback={
                          <div class="kb-centered-state">
                            <Spinner size="md" label={t("knowledge.page.loading")} />
                          </div>
                        }
                      >
                        <Show
                          when={visibleEntries().length > 0}
                          fallback={
                            <div class="kb-empty-folder">
                              <p class="kb-empty-folder-title">
                                {docFilterQuery().trim()
                                  ? t("knowledge.docs.noFilterMatches")
                                  : !currentFolder() && documents().length === 0
                                    ? t("knowledge.empty.noDocsTitle")
                                    : t("knowledge.empty.emptyFolderTitle")}
                              </p>
                              <p class="kb-muted-copy">
                                {!currentFolder() && documents().length === 0 && !docFilterQuery().trim()
                                  ? t("knowledge.empty.noDocsDescription")
                                  : !docFilterQuery().trim()
                                    ? t("knowledge.empty.emptyFolderDescription")
                                    : undefined}
                              </p>
                              <Show when={canManage() && !docFilterQuery().trim()}>
                                <div class="kb-empty-actions">
                                  <Show when={props.port.pickFiles && props.port.importFiles}>
                                    <Button
                                      variant="default"
                                      size="sm"
                                      type="button"
                                      onClick={() => void handlePickAndUpload()}
                                    >
                                      <Upload aria-hidden="true" />
                                      <span>{t("knowledge.docs.upload")}</span>
                                    </Button>
                                  </Show>
                                  <Button variant="outline" size="sm" type="button" onClick={openCreateNote}>
                                    <FilePlus aria-hidden="true" />
                                    <span>{t("knowledge.docs.newNote")}</span>
                                  </Button>
                                  <Show
                                    when={
                                      !currentFolder() &&
                                      documents().length === 0 &&
                                      props.port.listLibraryFiles &&
                                      props.port.importFromLibrary
                                    }
                                  >
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      type="button"
                                      onClick={() => void openLibraryImportDialog()}
                                    >
                                      <FolderInput aria-hidden="true" />
                                      <span>{t("knowledge.docs.importLibrary")}</span>
                                    </Button>
                                  </Show>
                                </div>
                              </Show>
                            </div>
                          }
                        >
                          <Show
                            when={isNarrow()}
                            fallback={
                              <Show
                                when={docsView() === "list" || isReadingSplit()}
                                fallback={
                                  /* Grid View */
                                  <div class="kb-doc-grid">
                                    <For each={visibleEntries()}>
                                      {(doc) => {
                                        const leaf = () => knowledgeBasename(knowledgeEntryPath(doc));
                                        const isNote = () => !doc.isDir && doc.sourceKind === "note";
                                        const statusEl = () => renderDocStatus(doc);
                                        return (
                                          <article
                                            class="kb-doc-grid-item"
                                            data-selected={previewDoc()?.id === doc.id ? "true" : "false"}
                                            data-highlighted={highlightedDocId() === doc.id ? "true" : "false"}
                                          >
                                            <Button
                                              variant="ghost"
                                              type="button"
                                              class="kb-doc-grid-thumb"
                                              onClick={() => {
                                                if (doc.isDir) setCurrentFolder(knowledgeEntryPath(doc));
                                                else openPreviewForDoc(doc);
                                              }}
                                            >
                                              <EntryTypeIcon doc={doc} class="kb-doc-grid-glyph" />
                                            </Button>
                                            <div class="kb-doc-grid-head">
                                              <Button
                                                variant="ghost"
                                                size="xs"
                                                type="button"
                                                class="kb-doc-grid-title"
                                                title={leaf()}
                                                onClick={() => {
                                                  if (doc.isDir) setCurrentFolder(knowledgeEntryPath(doc));
                                                  else openPreviewForDoc(doc);
                                                }}
                                              >
                                                <span class="kb-truncate">{leaf()}</span>
                                              </Button>
                                              {renderDocMoreMenu(doc)}
                                            </div>
                                            <div class="kb-doc-grid-meta">
                                              <Show when={isNote()}>
                                                <Badge variant="outline" class="kb-doc-note-tag">
                                                  {t("knowledge.docs.noteTag")}
                                                </Badge>
                                              </Show>
                                              <Show when={statusEl()}>{(el) => el()}</Show>
                                              <Show when={!doc.isDir && doc.status === "ready"}>
                                                <span class="kb-doc-meta-cell">{format.fileSize(doc.byteSize)}</span>
                                              </Show>
                                            </div>
                                            <Show when={!doc.isDir && doc.status === "no_text_layer" && canManage()}>
                                              <Button
                                                variant="link"
                                                size="xs"
                                                type="button"
                                                class="kb-doc-inline-link"
                                                onClick={() => openEngineAt("ocr")}
                                              >
                                                {t("knowledge.docs.enableOcr")}
                                              </Button>
                                            </Show>
                                            <Show when={!doc.isDir && doc.status === "failed" && canManage()}>
                                              <Button
                                                variant="link"
                                                size="xs"
                                                type="button"
                                                class="kb-doc-inline-link"
                                                onClick={() => void handleReindexDoc(doc)}
                                              >
                                                {t("knowledge.docs.retry")}
                                              </Button>
                                            </Show>
                                          </article>
                                        );
                                      }}
                                    </For>
                                  </div>
                                }
                              >
                                {/* 44px Hairline Document Table */}
                                <table class="kb-doc-table" aria-label={t("knowledge.page.tabDocuments")}>
                                  <thead class="kb-doc-thead">
                                    <tr class="kb-doc-th-row">
                                      <th scope="col" class="kb-doc-cell kb-doc-th">
                                        {t("knowledge.docs.colName")}
                                      </th>
                                      <th scope="col" class="kb-doc-cell kb-doc-th">
                                        {t("knowledge.docs.colStatus")}
                                      </th>
                                      <Show when={!isReadingSplit()}>
                                        <th scope="col" class="kb-doc-cell kb-doc-th kb-doc-cell-num kb-doc-col-meta">
                                          {t("knowledge.docs.colSize")}
                                        </th>
                                        <th scope="col" class="kb-doc-cell kb-doc-th kb-doc-cell-num kb-doc-col-meta">
                                          {t("knowledge.docs.colUpdated")}
                                        </th>
                                      </Show>
                                      <th scope="col" class="kb-doc-cell kb-doc-th kb-doc-cell-act">
                                        <span class="sr-only">{t("knowledge.docs.colActions")}</span>
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody class="kb-doc-tbody">
                                    <For each={visibleEntries()}>
                                      {(doc) => {
                                        const leaf = () => knowledgeBasename(knowledgeEntryPath(doc));
                                        const isSelected = () => previewDoc()?.id === doc.id;
                                        const isHighlighted = () => highlightedDocId() === doc.id;
                                        const isProgress = () => !doc.isDir && isProgressingStatus(doc.status);
                                        const isNote = () => !doc.isDir && doc.sourceKind === "note";
                                        return (
                                          <tr
                                            class="kb-doc-tr"
                                            data-selected={isSelected() ? "true" : "false"}
                                            data-highlighted={isHighlighted() ? "true" : "false"}
                                          >
                                            <td class="kb-doc-cell">
                                              <Button
                                                variant="ghost"
                                                size="xs"
                                                type="button"
                                                class="kb-doc-name-btn"
                                                title={leaf()}
                                                onClick={() => {
                                                  if (doc.isDir) setCurrentFolder(knowledgeEntryPath(doc));
                                                  else openPreviewForDoc(doc);
                                                }}
                                              >
                                                <EntryTypeIcon doc={doc} class="kb-doc-glyph" />
                                                <span class="kb-truncate">{leaf()}</span>
                                              </Button>
                                              <Show when={isNote()}>
                                                <Badge variant="outline" class="kb-doc-note-tag">
                                                  {t("knowledge.docs.noteTag")}
                                                </Badge>
                                              </Show>
                                              <Show when={isProgress()}>
                                                <span class="kb-doc-prog" aria-hidden="true">
                                                  <span
                                                    class="kb-doc-prog-fill"
                                                    style={{
                                                      width: `${Math.max(4, Math.min(100, Math.round(doc.progress || 12)))}%`,
                                                    }}
                                                  />
                                                </span>
                                              </Show>
                                            </td>
                                            <td class="kb-doc-cell">{renderDocStatus(doc)}</td>
                                            <Show when={!isReadingSplit()}>
                                              <td class="kb-doc-cell kb-doc-meta-cell kb-doc-cell-num kb-doc-col-meta">
                                                {doc.isDir ? "—" : format.fileSize(doc.byteSize)}
                                              </td>
                                              <td class="kb-doc-cell kb-doc-meta-cell kb-doc-cell-num kb-doc-col-meta">
                                                {format.date(doc.updatedAt, { dateStyle: "short" })}
                                              </td>
                                            </Show>
                                            <td class="kb-doc-cell kb-doc-cell-act">{renderDocActions(doc)}</td>
                                          </tr>
                                        );
                                      }}
                                    </For>
                                  </tbody>
                                </table>
                              </Show>
                            }
                          >
                            {/* Narrow < 768px Two-Line Document Rows (>= 52px) */}
                            <div class="kb-doc-mlist">
                              <For each={visibleEntries()}>
                                {(doc) => {
                                  const leaf = () => knowledgeBasename(knowledgeEntryPath(doc));
                                  const statusEl = () => renderDocStatus(doc);
                                  return (
                                    <div
                                      class="kb-doc-mrow"
                                      data-selected={previewDoc()?.id === doc.id ? "true" : "false"}
                                    >
                                      <EntryTypeIcon doc={doc} class="kb-doc-glyph" />
                                      <Button
                                        variant="ghost"
                                        type="button"
                                        class="kb-doc-mrow-main"
                                        onClick={() => {
                                          if (doc.isDir) setCurrentFolder(knowledgeEntryPath(doc));
                                          else openPreviewForDoc(doc);
                                        }}
                                      >
                                        <span class="kb-doc-mrow-l1 kb-truncate">{leaf()}</span>
                                        <span class="kb-doc-mrow-l2">
                                          <Show
                                            when={statusEl()}
                                            fallback={
                                              <>
                                                <span>{doc.isDir ? "—" : format.fileSize(doc.byteSize)}</span>
                                                <span aria-hidden="true">·</span>
                                                <span>{format.date(doc.updatedAt, { dateStyle: "short" })}</span>
                                              </>
                                            }
                                          >
                                            {(el) => el()}
                                          </Show>
                                        </span>
                                      </Button>
                                      <div class="kb-doc-mrow-act">{renderDocMoreMenu(doc)}</div>
                                    </div>
                                  );
                                }}
                              </For>
                            </div>
                          </Show>
                        </Show>
                      </Show>
                    </div>

                    <Show when={dragActive()}>
                      <div class="kb-drop-overlay" aria-live="polite">
                        <div class="kb-drop-overlay-inner">
                          <Upload aria-hidden="true" />
                          <span>
                            {t("knowledge.docs.dropOverlay", {
                              folder: currentFolder()
                                ? knowledgeBasename(currentFolder())
                                : selectedBase()?.name || t("knowledge.folder.rootLabel"),
                            })}
                          </span>
                        </div>
                      </div>
                    </Show>
                  </section>

                  {/* View 3: Embedded Side-by-Side Split-Pane Reader (>= 1100px) */}
                  <Show when={isReadingSplit() && previewDoc()}>
                    {(doc) => (
                      <KnowledgeDocumentReader
                        port={props.port}
                        doc={doc()}
                        documents={previewableDocuments()}
                        initialMode={previewMode()}
                        initialPage={previewPage()}
                        highlightChunkId={previewChunkId()}
                        fullscreen={readerFullscreen()}
                        onToggleFullscreen={() => setReaderFullscreen((prev) => !prev)}
                        onSelectDoc={(next) => openPreviewForDoc(next)}
                        onOpenLink={props.onOpenLink}
                        onClose={() => {
                          setPreviewDoc(null);
                          setReaderFullscreen(false);
                        }}
                      />
                    )}
                  </Show>
                </div>
              </Show>

              {/* Tab 2: Hit-Testing Playground */}
              <Show when={activeTab() === "search"}>
                <KnowledgeHitTestingTab
                  port={props.port}
                  selectedBase={base()}
                  bases={bases()}
                  onOpenHit={openHitInPreview}
                />
              </Show>

              {/* Tab 3: Permissions & Audit */}
              <Show when={activeTab() === "acl"}>
                <KnowledgeAclAuditTab
                  port={props.port}
                  selectedBase={base()}
                  agents={props.agents ?? []}
                  channels={props.channels ?? []}
                />
              </Show>
            </div>
          )}
        </Show>

        {/* Bottom floating slot for KB Architect Bar */}
        <Show when={props.architectSlot}>
          {(slot) => <div class="kb-architect-slot-host">{slot()(architectContext)}</div>}
        </Show>
      </main>

      {/* 15+1 Create / Edit Knowledge Base Dialog */}
      <Dialog.Root
        open={baseDialogOpen()}
        onOpenChange={(open) => {
          if (!open && !baseSaving()) setBaseDialogOpen(false);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay class="kb-dialog-overlay" />
          <Dialog.Content
            class="kb-base-dialog"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              baseNameInputRef?.focus();
            }}
          >
            <header class="kb-base-dialog-head">
              <Dialog.Title as="h2" class="kb-drawer-title">
                {editingBase() ? t("knowledge.base.editTitle") : t("knowledge.base.createTitle")}
              </Dialog.Title>
              <Dialog.CloseButton
                as={IconButton}
                variant="ghost"
                size="icon-xs"
                label={t("common.close")}
                disabled={baseSaving()}
              >
                <X aria-hidden="true" />
              </Dialog.CloseButton>
            </header>
            <div class="kb-base-dialog-body">
              <div class="kb-base-preview-row">
                <BasePresetIcon
                  name={baseDialogPreviewIconName()}
                  iconUrl={baseDialogPreviewIconUrl()}
                  alt={baseName().trim() || t("knowledge.base.namePlaceholder")}
                  size="lg"
                />
                <div class="kb-base-preview-copy">
                  <div class="kb-base-preview-name kb-truncate">
                    {baseName().trim() || t("knowledge.base.namePlaceholder")}
                  </div>
                  <div class="kb-base-preview-desc kb-truncate">
                    {baseDesc().trim().split(/\r?\n/u)[0] || t("knowledge.base.descAiPlaceholder")}
                  </div>
                </div>
              </div>

              <Field
                label={t("knowledge.base.nameLabel")}
                required
                error={baseNameInvalid() ? (baseFormError() ?? t("knowledge.base.nameRequired")) : undefined}
              >
                <Input
                  ref={(el) => {
                    baseNameInputRef = el;
                  }}
                  invalid={baseNameInvalid()}
                  value={baseName()}
                  onValueChange={(val) => {
                    setBaseName(val);
                    if (val.trim()) {
                      setBaseNameInvalid(false);
                      setBaseFormError(null);
                    }
                  }}
                  placeholder={t("knowledge.base.namePlaceholder")}
                />
              </Field>

              <Show when={!baseNameInvalid() && baseFormError()}>
                {(err) => (
                  <Alert tone="danger" report={false}>
                    <AlertIcon>
                      <TriangleAlert />
                    </AlertIcon>
                    <AlertContent>
                      <AlertDescription>{err()}</AlertDescription>
                    </AlertContent>
                  </Alert>
                )}
              </Show>

              <Field label={t("knowledge.base.descriptionLabel")}>
                <Textarea
                  rows={3}
                  value={baseDesc()}
                  onValueChange={setBaseDesc}
                  placeholder={t("knowledge.base.descAiPlaceholder")}
                />
              </Field>

              <div class="kb-icon-field">
                <span class="kb-icon-field-label">{t("knowledge.base.iconLabel")}</span>
                <div class="kb-icon-grid" role="radiogroup" aria-label={t("knowledge.base.iconLabel")}>
                  <For each={ICON_GRID_ITEMS}>
                    {(item, index) => {
                      const isLink = item === KB_ICON_LINK_ID;
                      const isChecked = () =>
                        isLink ? baseIconMode() === "url" : baseIconMode() === "preset" && baseIconName() === item;
                      const label = () => kbIconPresetLabel(item, t);
                      return (
                        <MotionTooltip content={label()}>
                          <Button
                            ref={(el: HTMLButtonElement) => {
                              iconCellRefs.set(item, el);
                            }}
                            variant="ghost"
                            type="button"
                            role="radio"
                            aria-checked={isChecked() ? "true" : "false"}
                            aria-label={label()}
                            tabIndex={isChecked() ? 0 : -1}
                            class="kb-icon-cell"
                            data-kind={isLink ? "url" : "preset"}
                            onClick={() => selectIconGridItem(item)}
                            onKeyDown={(event: KeyboardEvent) => handleIconGridKeyDown(index(), event)}
                          >
                            <Show
                              when={isLink}
                              fallback={<BasePresetIcon name={item} size="sm" class="kb-icon-cell-raw" />}
                            >
                              <Link2 aria-hidden="true" />
                            </Show>
                          </Button>
                        </MotionTooltip>
                      );
                    }}
                  </For>
                </div>

                <Show when={baseIconMode() === "url"}>
                  <div class="kb-icon-url-row">
                    <FieldHost class="kb-icon-url-host">
                      <Link2 class="kb-field-icon" aria-hidden="true" />
                      <Input
                        value={baseIconUrl()}
                        onValueChange={setBaseIconUrl}
                        placeholder={t("knowledge.base.iconUrlPlaceholder")}
                        aria-label={t("knowledge.base.iconUrlLabel")}
                      />
                    </FieldHost>
                    <BasePresetIcon
                      name={baseIconName()}
                      iconUrl={baseIconUrl().trim() || undefined}
                      alt={baseName().trim() || t("knowledge.base.iconUrlLabel")}
                      size="md"
                    />
                  </div>
                </Show>
              </div>

              <div class="kb-base-two-col">
                <Field label={t("knowledge.base.maxDocumentsLabel")} description={t("knowledge.base.maxDocsHint")}>
                  <FieldHost>
                    <Input type="number" min="0" value={baseMaxDocs()} onValueChange={setBaseMaxDocs} />
                    <span class="kb-field-suffix">{t("knowledge.base.maxDocsUnit")}</span>
                  </FieldHost>
                </Field>
                <div class="kb-base-default-switch">
                  <SwitchField
                    label={t("knowledge.base.defaultOpenLabel")}
                    description={t("knowledge.base.defaultOpenHint")}
                    checked={baseDefaultOpen()}
                    onChange={setBaseDefaultOpen}
                  />
                </div>
              </div>
            </div>
            <footer class="kb-base-dialog-foot">
              <Button
                variant="secondary"
                type="button"
                disabled={baseSaving()}
                onClick={() => setBaseDialogOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button variant="default" type="button" loading={baseSaving()} onClick={() => void saveBaseForm()}>
                {editingBase() ? t("common.save") : t("common.create")}
              </Button>
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* New Folder Dialog */}
      <Dialog.Root
        open={folderDialogOpen()}
        onOpenChange={(open) => {
          if (!open && !folderSaving()) setFolderDialogOpen(false);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay class="kb-dialog-overlay" />
          <Dialog.Content class="kb-modal-compact">
            <header class="kb-drawer-header">
              <Dialog.Title as="h2" class="kb-drawer-title">
                {t("knowledge.folder.createTitle")}
              </Dialog.Title>
              <Dialog.CloseButton as={IconButton} variant="ghost" size="icon-xs" label={t("common.close")}>
                <X aria-hidden="true" />
              </Dialog.CloseButton>
            </header>
            <div class="kb-modal-body kb-form-stack">
              <Show when={folderDialogError()}>
                {(err) => (
                  <Alert tone="danger" report={false}>
                    <AlertIcon>
                      <TriangleAlert />
                    </AlertIcon>
                    <AlertContent>
                      <AlertDescription>{err()}</AlertDescription>
                    </AlertContent>
                  </Alert>
                )}
              </Show>
              <Field label={t("knowledge.folder.nameLabel")} required>
                <Input
                  value={newFolderName()}
                  onValueChange={setNewFolderName}
                  placeholder={t("knowledge.folder.namePlaceholder")}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void handleCreateFolder();
                    }
                  }}
                />
              </Field>
            </div>
            <footer class="kb-drawer-footer">
              <Button variant="secondary" type="button" onClick={() => setFolderDialogOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button
                variant="default"
                type="button"
                loading={folderSaving()}
                onClick={() => void handleCreateFolder()}
              >
                {t("common.create")}
              </Button>
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Rename Dialog */}
      <Dialog.Root
        open={renameTarget() !== null}
        onOpenChange={(open) => {
          if (!open && !renameSaving()) setRenameTarget(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay class="kb-dialog-overlay" />
          <Dialog.Content class="kb-modal-compact">
            <header class="kb-drawer-header">
              <Dialog.Title as="h2" class="kb-drawer-title">
                {t("knowledge.rename.title")}
              </Dialog.Title>
              <Dialog.CloseButton as={IconButton} variant="ghost" size="icon-xs" label={t("common.close")}>
                <X aria-hidden="true" />
              </Dialog.CloseButton>
            </header>
            <div class="kb-modal-body kb-form-stack">
              <Show when={renameError()}>
                {(err) => (
                  <Alert tone="danger" report={false}>
                    <AlertIcon>
                      <TriangleAlert />
                    </AlertIcon>
                    <AlertContent>
                      <AlertDescription>{err()}</AlertDescription>
                    </AlertContent>
                  </Alert>
                )}
              </Show>
              <Field label={t("knowledge.rename.label")} required>
                <Input
                  value={renameValue()}
                  onValueChange={setRenameValue}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void submitRename();
                    }
                  }}
                />
              </Field>
            </div>
            <footer class="kb-drawer-footer">
              <Button variant="secondary" type="button" onClick={() => setRenameTarget(null)}>
                {t("common.cancel")}
              </Button>
              <Button variant="default" type="button" loading={renameSaving()} onClick={() => void submitRename()}>
                {t("common.save")}
              </Button>
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Cross-folder / Cross-KB Move Dialog */}
      <Dialog.Root
        open={moveTarget() !== null}
        onOpenChange={(open) => {
          if (!open && !moveSaving()) setMoveTarget(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay class="kb-dialog-overlay" />
          <Dialog.Content class="kb-modal-medium">
            <header class="kb-drawer-header">
              <Dialog.Title as="h2" class="kb-drawer-title">
                {t("knowledge.move.title", {
                  name: (() => {
                    const doc = moveTarget();
                    return doc ? knowledgeBasename(knowledgeEntryPath(doc)) : "";
                  })(),
                })}
              </Dialog.Title>
              <Dialog.CloseButton as={IconButton} variant="ghost" size="icon-xs" label={t("common.close")}>
                <X aria-hidden="true" />
              </Dialog.CloseButton>
            </header>
            <div class="kb-modal-body kb-form-stack">
              <p class="kb-muted-copy">{t("knowledge.move.hint")}</p>
              <Show when={moveError()}>
                {(err) => (
                  <Alert tone="danger" report={false}>
                    <AlertIcon>
                      <TriangleAlert />
                    </AlertIcon>
                    <AlertContent>
                      <AlertDescription>{err()}</AlertDescription>
                    </AlertContent>
                  </Alert>
                )}
              </Show>
              <Show when={moveDestination() && moveDestination()?.kbId !== selectedBaseId()}>
                <Alert tone={moveDestination()?.reusesVectors ? "success" : "neutral"} report={false}>
                  <AlertContent>
                    <AlertDescription>
                      {moveDestination()?.reusesVectors
                        ? t("knowledge.move.reuseVectorsHint")
                        : t("knowledge.move.reindexHint")}
                    </AlertDescription>
                  </AlertContent>
                </Alert>
              </Show>
              <div class="kb-move-tree-box">
                <Show
                  when={!moveLoading()}
                  fallback={
                    <div class="kb-centered-state">
                      <Spinner size="sm" label={t("knowledge.page.loading")} />
                    </div>
                  }
                >
                  <MoveTargetBranch
                    nodes={moveTreeNodes()}
                    selectedKey={moveDestination()?.key ?? null}
                    reuseLabel={t("knowledge.move.reuseVectorsBadge")}
                    onSelect={setMoveDestination}
                    depth={0}
                  />
                </Show>
              </div>
            </div>
            <footer class="kb-drawer-footer">
              <Button variant="secondary" type="button" onClick={() => setMoveTarget(null)}>
                {t("common.cancel")}
              </Button>
              <Button
                variant="default"
                type="button"
                disabled={moveDestination() === null}
                loading={moveSaving()}
                onClick={() => void submitMove()}
              >
                {t("knowledge.move.confirm")}
              </Button>
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* One-way Import from Library Dialog */}
      <Dialog.Root
        open={libraryDialogOpen()}
        onOpenChange={(open) => {
          if (!open && !libraryImporting()) setLibraryDialogOpen(false);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay class="kb-dialog-overlay" />
          <Dialog.Content class="kb-modal-medium">
            <header class="kb-drawer-header">
              <Dialog.Title as="h2" class="kb-drawer-title">
                {t("knowledge.libraryImport.title")}
              </Dialog.Title>
              <Dialog.CloseButton as={IconButton} variant="ghost" size="icon-xs" label={t("common.close")}>
                <X aria-hidden="true" />
              </Dialog.CloseButton>
            </header>
            <div class="kb-modal-body kb-form-stack">
              <p class="kb-muted-copy">{t("knowledge.libraryImport.description")}</p>
              <Input
                value={libraryQuery()}
                onValueChange={setLibraryQuery}
                placeholder={t("knowledge.libraryImport.searchPlaceholder")}
                aria-label={t("knowledge.libraryImport.searchPlaceholder")}
              />
              <Show when={libraryError()}>
                {(err) => (
                  <Alert tone="danger" report={false}>
                    <AlertIcon>
                      <TriangleAlert />
                    </AlertIcon>
                    <AlertContent>
                      <AlertDescription>{err()}</AlertDescription>
                    </AlertContent>
                  </Alert>
                )}
              </Show>
              <div class="kb-library-import-list">
                <Show
                  when={!libraryLoading()}
                  fallback={
                    <div class="kb-centered-state">
                      <Spinner size="sm" label={t("knowledge.page.loading")} />
                    </div>
                  }
                >
                  <Show
                    when={filteredLibraryFiles().length > 0}
                    fallback={<p class="kb-muted-copy">{t("knowledge.libraryImport.empty")}</p>}
                  >
                    <For each={filteredLibraryFiles()}>
                      {(file) => {
                        const checked = () => librarySelectedIds().includes(file.id);
                        const checkboxId = `kb-library-file-${file.id}`;
                        return (
                          <label for={checkboxId} class="kb-library-file-row">
                            <Checkbox
                              id={checkboxId}
                              checked={checked()}
                              onChange={(event) => {
                                const isChecked = event.currentTarget.checked;
                                setLibrarySelectedIds((prev) =>
                                  isChecked ? [...prev, file.id] : prev.filter((id) => id !== file.id),
                                );
                              }}
                            />
                            <span class="kb-library-file-copy">
                              <span class="kb-truncate">{file.name}</span>
                              <span class="kb-muted-copy kb-truncate">
                                {file.agentName} · {format.fileSize(file.size)}
                              </span>
                            </span>
                          </label>
                        );
                      }}
                    </For>
                  </Show>
                </Show>
              </div>
            </div>
            <footer class="kb-drawer-footer">
              <Button variant="secondary" type="button" onClick={() => setLibraryDialogOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button
                variant="default"
                type="button"
                disabled={librarySelectedIds().length === 0}
                loading={libraryImporting()}
                onClick={() => void submitLibraryImport()}
              >
                {t("knowledge.libraryImport.confirm", { count: librarySelectedIds().length })}
              </Button>
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Delete Knowledge Base Confirm */}
      <ConfirmDialog
        open={deletingBase() !== null}
        tone="destructive"
        title={t("knowledge.base.deleteTitle", { name: deletingBase()?.name ?? "" })}
        description={t("knowledge.base.deleteDescription")}
        confirmLabel={t("knowledge.base.deleteConfirm")}
        error={deleteError()}
        onCancel={() => setDeletingBase(null)}
        onConfirm={confirmDeleteBase}
      />

      {/* Delete Document Confirm */}
      <ConfirmDialog
        open={deletingDoc() !== null}
        tone="destructive"
        title={t("knowledge.docs.deleteTitle", {
          name: (() => {
            const doc = deletingDoc();
            return doc ? knowledgeBasename(knowledgeEntryPath(doc)) : "";
          })(),
        })}
        description={t("knowledge.docs.deleteDescription")}
        confirmLabel={t("knowledge.docs.delete")}
        error={deleteError()}
        onCancel={() => setDeletingDoc(null)}
        onConfirm={confirmDeleteDoc}
      />

      {/* Note Editor Drawer */}
      <KnowledgeNoteEditorDrawer
        open={noteEditorOpen()}
        mode={noteEditorMode()}
        loading={noteEditorLoading()}
        initialTitle={noteEditorTitle()}
        initialFormat={noteEditorFormat()}
        initialContent={noteEditorContent()}
        onCancel={() => setNoteEditorOpen(false)}
        onSubmit={handleSaveNote}
        onOpenLink={props.onOpenLink}
      />

      {/* Modal Preview Fallback (< 1100px or mobile) */}
      <KnowledgeDocumentPreviewModal
        open={previewDoc() !== null && !isReadingSplit()}
        port={props.port}
        doc={previewDoc()}
        documents={previewableDocuments()}
        initialMode={previewMode()}
        initialPage={previewPage()}
        highlightChunkId={previewChunkId()}
        onSelectDoc={(doc) => openPreviewForDoc(doc)}
        onOpenLink={props.onOpenLink}
        onClose={() => setPreviewDoc(null)}
      />

      {/* Engine Settings Drawer */}
      <KnowledgeEngineDrawer
        open={engineOpen()}
        port={props.port}
        hasAnyDocuments={hasAnyDocuments()}
        baseCount={bases().length}
        totalDocCount={totalDocCount()}
        initialSection={engineDrawerSection()}
        onClose={() => {
          setEngineOpen(false);
          setEngineDrawerSection(undefined);
        }}
        onReindexed={() => void refreshDocuments()}
      />
    </section>
  );
}
