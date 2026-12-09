import {
  LIBRARY_FOLDER_LIMITS,
  type LibraryFolder,
  type LibraryFolderAction,
  type LibraryFoldersSnapshot,
  libraryFolderBranch,
  libraryFolderPath,
  libraryFolderTree,
} from "@crewbot/contracts/ipc";
import type { AppTextKey } from "@crewbot/i18n";
import {
  Archive,
  Button,
  buttonVariants,
  Check,
  ChevronDown,
  DropdownMenu,
  File,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  List,
  SlidingTabs,
  toast,
} from "@crewbot/ui";
import type { AgentProfile } from "@crewbot/ui/data";
import { useText } from "@crewbot/ui/text";
import { type JSX, Portal } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js";
import { AgentAvatar } from "../agents/AgentAvatar";
import { type AttachmentMediaSource, fileBadge } from "../conversation/AttachmentCards";
import { attachmentReferenceBadge, attachmentReferenceTone } from "../conversation/AttachmentReference";
import { ImageLightbox, type ImageLightboxOpening, isLightboxImage } from "../conversation/ImageLightbox";
import {
  FileDeleteDialog,
  FileList,
  FileListStatus,
  FileNoMatches,
  FileRowMenu,
  FileSearch,
  type FileSelection,
  FileSelectionMark,
  isSelectClick,
} from "./FileList";
import {
  FILE_SORTS,
  FILE_TYPE_FILTERS,
  type FileSort,
  type FileType,
  type FileTypeFilter,
  fileCountLabel,
  fileDayLabel,
  fileTypeCounts,
  fileTypeOf,
  queryFiles,
  type StoredFileAction,
  type StoredFileRow,
} from "./files-view";
import { LibraryAgentPicker, type LibraryAgentStat } from "./LibraryAgentPicker";
import { type LibraryFolderCardGroup, LibraryFolderCards } from "./LibraryFolderCards";
import { LibraryMoveItems, LibraryMoveSubmenu } from "./LibraryMoveItems";
import { LibraryPathHead } from "./LibraryPathHead";
import { type LibraryBatchAction, type LibraryPillStep, LibrarySelectionPill } from "./LibrarySelectionPill";
import { createLibraryFolderDrag, type LibraryDragItem, type LibraryDropTarget } from "./library-folder-drag";
import {
  ALL_FILES,
  canHoldFolder,
  childFolders,
  fileIdGroups,
  freeFolderName,
  type LibraryLocation,
} from "./library-folders-view";
import { createLibraryPictureLoader } from "./library-picture-loader";
import { createMarqueeSelection } from "./marquee-selection";

export type { LibraryLocation } from "./library-folders-view";

export interface LibraryPageProps {
  /** The stored files of the server. A file that is gone from the disk does not show. */
  files: readonly StoredFileRow[];
  /**
   * The agents of the server. They name the agent of a file that has no chat. A file whose agent is not
   * in the list is a file of a deleted agent. Undefined while the list loads: no file is one then.
   */
  agents?: readonly AgentProfile[] | undefined;
  loading?: boolean | undefined;
  error?: string | null | undefined;
  onRetry?: (() => void) | undefined;
  /** The viewer can delete files. A file also needs `deletable`. Off for a member of a remote server. */
  canDelete?: boolean | undefined;
  /** The clock for the day headings of the list, so a story does not depend on the day it runs. */
  now?: Date | undefined;
  /** The window draws the macOS window controls over the top start corner, so the image viewer leaves room. */
  macWindowControls?: boolean | undefined;
  /** Opens a file that is not a picture: in the file viewer, or in its default app. */
  onOpen: (file: StoredFileRow, origin: HTMLElement | undefined) => void;
  onAction: (file: StoredFileRow, action: StoredFileAction) => void | Promise<void>;
  /**
   * Deletes the selected files one at a time, tells `onProgress` how many are done, and resolves with
   * the number that could not be deleted. Without it, the selection has no Delete.
   */
  onDeleteFiles?: BatchFileAction | undefined;
  /**
   * Puts the selected files in the Downloads folder, as `onDeleteFiles` does. Without it and without
   * `onDeleteFiles`, the page offers no selection.
   */
  onSaveFiles?: BatchFileAction | undefined;
  /**
   * The folders of the server and the folder of each file. With them and `onFolderAction`, the page
   * shows a side panel with each agent and its folders, and files can move to a folder. Null or
   * absent: the server has no folders, and the page shows the files only.
   */
  folders?: LibraryFoldersSnapshot | null | undefined;
  /** Changes the folders. The caller applies the change and gives the new `folders`. */
  onFolderAction?: ((action: LibraryFolderAction) => void) | undefined;
  /**
   * The viewer can change the folders of the agent and move its files. The default is each agent. A
   * member of a server needs chat access; the host checks it again.
   */
  canOrganize?: ((agentId: string) => boolean) | undefined;
  /** The place that the page shows first. The default is all files. */
  initialLocation?: LibraryLocation | undefined;
  /** The rows that hide their folders at first: an agent by `agentKey`, a folder by its id. */
  initialCollapsed?: readonly string[] | undefined;
  /** Gets the rows that hide their folders after each change, so the caller can keep them for the next visit. */
  onCollapsedChange?: ((keys: readonly string[]) => void) | undefined;
  /** Reads the pictures that have no `previewUrl`, as the web client must. Each one loads when it shows. */
  mediaSource?: AttachmentMediaSource | undefined;
  /** The files are on the computer of the viewer: a menu offers Open and Show in folder. The default is true. */
  opensFiles?: boolean | undefined;
  /** Initial layout view (`grid` by default in C-6). */
  initialView?: LibraryView | undefined;
  /** Pre-selected file ids, e.g. for showcase previews. */
  initialSelectedIds?: readonly string[] | undefined;
}

export type BatchFileAction = (files: readonly StoredFileRow[], onProgress: (done: number) => void) => Promise<number>;

/** `mosaic`: columns of tiles of free height. `grid`: rows of tiles of one size. `list`: rows of text. */
type LibraryView = "mosaic" | "grid" | "list";

/** The files picked for a download or a delete. `anchor` is the last file clicked: Shift selects from it to the next one. */
interface LibrarySelection {
  ids: ReadonlySet<string>;
  anchor: string | null;
}

const NO_AGENTS: readonly AgentProfile[] = [];
const NO_FOLDERS: readonly LibraryFolder[] = [];

type LibraryTimeBucket = "today" | "thisWeek" | "earlier";

interface LibraryFileGroup {
  key: string;
  label: string;
  files: StoredFileRow[];
}

const FILE_TYPE_BADGE_KEYS: Record<FileType, AppTextKey> = {
  images: "files.type.images",
  documents: "files.type.documents",
  code: "files.type.code",
  spreadsheets: "files.type.spreadsheets",
  media: "files.type.media",
  other: "files.type.other",
};

function startOfDay(value: Date): number {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
}

function daysSince(iso: string, now: Date): number {
  return Math.round((startOfDay(now) - startOfDay(new Date(iso))) / 86_400_000);
}

function timeBucket(iso: string, now: Date): LibraryTimeBucket {
  const days = daysSince(iso, now);
  if (days <= 0) return "today";
  if (days <= 6) return "thisWeek";
  return "earlier";
}

function isPicture(file: StoredFileRow): boolean {
  return isLightboxImage(file) && file.status !== "failed";
}

/**
 * The files and pictures of every agent and chat of a server, newest first. The grid shows
 * fixed-height thumbnail cards grouped into Today / This week / Earlier; the list shows them as
 * rows. A picture opens in the image viewer; the caller opens the other files. Selected files get
 * a pill at the bottom with Download, Move and Delete; a drag over the files selects them.
 *
 * With `folders`, folder cards appear above the file area (grouped by assistant at All files, or
 * scoped to the active assistant/folder), with breadcrumbs and New folder when browsing an
 * assistant or folder. Files move to a folder from the menu, from the pill, or by dragging onto a
 * folder card or breadcrumb.
 */
export function LibraryPage(props: LibraryPageProps) {
  const { t, format } = useText();
  const [search, setSearch] = createSignal("");
  const [type, setType] = createSignal<FileTypeFilter>("all");
  const [sort, setSort] = createSignal<FileSort>("newest");
  const [view, setView] = createSignal<"grid" | "list">(
    untrack(() => (props.initialView === "list" ? "list" : "grid")),
  );
  const [pendingDelete, setPendingDelete] = createSignal<StoredFileRow | null>(null);
  const [lightbox, setLightbox] = createSignal<ImageLightboxOpening | null>(null);
  const thumbnails = new Map<string, HTMLElement>();
  const files = createMemo(() => {
    const source = props.mediaSource;
    return props.files.flatMap((file) => {
      if (file.status === "missing") return [];
      if (!source || file.previewUrl || file.previewKind !== "image") return [file];
      const previewUrl = source.url(file.id);
      return [previewUrl ? { ...file, previewUrl } : file];
    });
  });
  const fileById = createMemo(() => new Map(files().map((file) => [file.id, file])));
  const pictures = createLibraryPictureLoader({
    source: untrack(() => props.mediaSource),
    file: (fileId) => untrack(fileById).get(fileId),
  });
  const agents = () => props.agents ?? NO_AGENTS;
  const agentOf = (agentId: string | null) => (agentId ? agents().find((agent) => agent.id === agentId) : undefined);
  const agentName = (agentId: string | null) => agentOf(agentId)?.name;
  /** A file of an agent that the server no longer has. Its chat can stay, so the file stays too. */
  const fromRemovedAgent = (file: StoredFileRow) =>
    props.agents !== undefined && file.agentId !== null && agentOf(file.agentId) === undefined;

  /** The folders, when the server has them and the caller can change them. Null: the page shows the files only. */
  const snapshot = createMemo(() => (props.onFolderAction ? (props.folders ?? null) : null));
  const folderMode = () => snapshot() !== null;
  const folderList = () => snapshot()?.folders ?? NO_FOLDERS;
  const folderById = createMemo(() => new Map(folderList().map((folder) => [folder.id, folder])));
  const canCreateFolder = () => folderList().length < LIBRARY_FOLDER_LIMITS.folders;
  /** The viewer can change the folders of this agent of the server. */
  const organizes = (agentId: string | null): agentId is string =>
    agentId !== null && agentOf(agentId) !== undefined && (props.canOrganize?.(agentId) ?? true);
  /** The folder that shows a file. A file moves only in the library of its agent. */
  function folderOf(file: StoredFileRow): LibraryFolder | undefined {
    const folderId = file.agentId === null ? undefined : snapshot()?.placement[file.id];
    const folder = folderId === undefined ? undefined : folderById().get(folderId);
    return folder?.agentId === file.agentId ? folder : undefined;
  }
  const [location, setLocation] = createSignal<LibraryLocation>(untrack(() => props.initialLocation) ?? ALL_FILES);
  /** The place that the page shows. Agent scopes work even when the server has no folders. */
  const place = createMemo<LibraryLocation>(() => {
    const at = location();
    if (at.kind === "all" || at.kind === "removed") return at;
    if (!agentOf(at.agentId)) return ALL_FILES;
    if (at.kind === "agent") return at;
    if (!folderMode()) return { kind: "agent", agentId: at.agentId };
    return folderById().get(at.folderId)?.agentId === at.agentId ? at : { kind: "agent", agentId: at.agentId };
  });
  const agentStats = createMemo<LibraryAgentStat[]>(() => {
    const countByAgent = new Map<string, number>();
    for (const file of files()) {
      if (file.agentId) countByAgent.set(file.agentId, (countByAgent.get(file.agentId) ?? 0) + 1);
    }
    return agents()
      .map((agent) => ({ agent, count: countByAgent.get(agent.id) ?? 0 }))
      .sort((left, right) => right.count - left.count || left.agent.name.localeCompare(right.agent.name));
  });
  const removedCount = createMemo(() => files().filter(fromRemovedAgent).length);
  const [renaming, setRenaming] = createSignal<string | null>(null);
  /** The folder whose card shows the inline name input. */
  const renamingId = createMemo(() => {
    const folderId = renaming();
    return folderId !== null && folderById().has(folderId) ? folderId : null;
  });
  /** The folder that New Folder just created without user confirmation. Escape removes it. */
  const [unnamed, setUnnamed] = createSignal<string | null>(null);
  /** The rows that hide their folders: kept for caller storage compatibility. */
  const [collapsed, setCollapsed] = createSignal<ReadonlySet<string>>(new Set(untrack(() => props.initialCollapsed)));
  createEffect(
    () => ({ keys: collapsed(), notify: props.onCollapsedChange }),
    ({ keys, notify }) => notify?.([...keys]),
  );
  const [shell, setShell] = createSignal<HTMLElement | null>(null);

  /** The files of the place. An agent and a folder show also the files of the folders in them. */
  const scope = createMemo(() => {
    const at = place();
    if (at.kind === "all") return files();
    if (at.kind === "removed") return files().filter(fromRemovedAgent);
    if (at.kind === "agent") return files().filter((file) => file.agentId === at.agentId);
    const branch = libraryFolderBranch(folderList(), at.folderId);
    return files().filter((file) => {
      const folder = folderOf(file);
      return folder !== undefined && branch.has(folder.id);
    });
  });
  const matchesSearch = (file: StoredFileRow, term: string): boolean => {
    if (!term) return true;
    const owner = agentName(file.agentId);
    return (
      file.name.toLocaleLowerCase().includes(term) ||
      Boolean(file.conversation?.title.toLocaleLowerCase().includes(term)) ||
      Boolean(owner?.toLocaleLowerCase().includes(term))
    );
  };
  const searched = createMemo(() => {
    const term = search().trim().toLocaleLowerCase();
    const matched = term ? scope().filter((file) => matchesSearch(file, term)) : scope();
    return queryFiles(matched, { search: "", type: "all", sort: sort() });
  });
  const shown = createMemo(() => queryFiles(searched(), { search: "", type: type(), sort: sort() }));
  const counts = createMemo(() => fileTypeCounts(searched()));
  const filtered = () => search().trim() !== "" || type() !== "all";
  const gridGroups = createMemo<LibraryFileGroup[]>(() => {
    const list = shown();
    if (sort() !== "newest") return [{ key: "all", label: "", files: list }];
    const now = props.now ?? new Date();
    const buckets: Record<LibraryTimeBucket, StoredFileRow[]> = { today: [], thisWeek: [], earlier: [] };
    for (const file of list) buckets[timeBucket(file.createdAt, now)].push(file);
    const order: ReadonlyArray<{ key: LibraryTimeBucket; label: string }> = [
      { key: "today", label: t("files.day.today") },
      { key: "thisWeek", label: t("files.library.groupThisWeek") },
      { key: "earlier", label: t("files.library.groupEarlier") },
    ];
    return order
      .filter((entry) => buckets[entry.key].length > 0)
      .map((entry) => ({ key: entry.key, label: entry.label, files: buckets[entry.key] }));
  });
  const [selection, setSelection] = createSignal<LibrarySelection | null>(
    untrack(() =>
      props.initialSelectedIds && props.initialSelectedIds.length > 0
        ? { ids: new Set(props.initialSelectedIds), anchor: props.initialSelectedIds[0] ?? null }
        : null,
    ),
  );
  const [step, setStep] = createSignal<LibraryPillStep>({ kind: "actions" });
  // A file on this computer or on the server can be downloaded, so a member can select it too.
  const canSave = (file: StoredFileRow) =>
    props.onSaveFiles !== undefined && (file.status === "available" || file.status === "remote");
  const canDeleteFile = (file: StoredFileRow) =>
    props.canDelete === true && file.deletable && props.onDeleteFiles !== undefined;
  /** A file of an agent whose folders the viewer can change can go into a folder, so the viewer can select it. */
  const canMove = (file: StoredFileRow) => folderMode() && organizes(file.agentId);
  const canSelect = (file: StoredFileRow) => canSave(file) || canDeleteFile(file) || canMove(file);
  const selecting = () => selection() !== null;
  const busy = () => step().kind === "working";
  const selectable = createMemo(() => shown().filter(canSelect));
  // A file that the search or type hides stays picked, but only the files on the page are acted on.
  const selected = createMemo(() => {
    const ids = selection()?.ids;
    return ids ? selectable().filter((file) => ids.has(file.id)) : [];
  });
  const savable = createMemo(() => selected().filter(canSave));
  const deletable = createMemo(() => selected().filter(canDeleteFile));
  const allSelected = () => selectable().length > 0 && selected().length === selectable().length;
  const isSelected = (file: StoredFileRow) => selection()?.ids.has(file.id) === true;
  const selectableFilesExist = () => scope().some(canSelect);
  const pressed = (file: StoredFileRow) => (selecting() ? (isSelected(file) ? "true" : "false") : undefined);
  const pillOpen = () => selected().length > 0 || step().kind !== "actions";
  const pillCanDelete = () => props.canDelete === true && props.onDeleteFiles !== undefined;
  /** Files move only in the library of their agent, so a selection from two agents has no Move. */
  const moveAgent = createMemo(() => {
    const ids = new Set(selected().map((file) => file.agentId));
    const [only = null] = ids;
    return folderMode() && ids.size === 1 && organizes(only) ? agentOf(only) : undefined;
  });
  const moveFolders = createMemo(() => {
    const agent = moveAgent();
    return agent ? libraryFolderTree(folderList(), agent.id) : [];
  });
  const selectionInFolder = () => selected().some((file) => folderOf(file) !== undefined);
  /** The Move menu of the selection has an item. */
  const canMoveSelection = () =>
    moveAgent() !== undefined && (moveFolders().length > 0 || selectionInFolder() || canCreateFolder());

  /**
   * The folders between the place and the file, when the file is in a folder below that place. An
   * agent and a folder show also the files of the folders in them, so a file names its folder.
   */
  function folderLine(file: StoredFileRow): string | undefined {
    const folder = folderOf(file);
    if (!folder) return undefined;
    const path = libraryFolderPath(folderList(), folder.id);
    const at = place();
    const below = at.kind === "folder" ? path.slice(path.findIndex((step) => step.id === at.folderId) + 1) : path;
    return below.length > 0 ? below.map((step) => step.name).join(" \u203a ") : undefined;
  }

  /** The name of the place: "All files", "Deleted agents", the agent, or the folder. */
  const title = () => {
    const at = place();
    if (at.kind === "all") return t("files.library.allFiles");
    if (at.kind === "removed") return t("files.library.removedAgents");
    if (at.kind === "folder") return folderById().get(at.folderId)?.name ?? "";
    return agentName(at.agentId) ?? "";
  };
  const placeAgent = () => {
    const at = place();
    return at.kind === "agent" || at.kind === "folder" ? agentOf(at.agentId) : undefined;
  };
  const parentFolders = createMemo(() => {
    const at = place();
    return at.kind === "folder" ? libraryFolderPath(folderList(), at.folderId).slice(0, -1) : NO_FOLDERS;
  });
  const searchLabel = () =>
    place().kind === "all" ? t("files.library.search") : t("files.library.searchIn", { name: title() });
  const listLabel = () => (folderMode() ? title() : t("files.library.title"));

  function send(action: LibraryFolderAction): void {
    props.onFolderAction?.(action);
  }

  /** Opens the agent, the folder and each folder above it, so the folders in that folder show. */
  function reveal(agentId: string, folderId: string | undefined): void {
    const keys = new Set([`agent:${agentId}`, ...libraryFolderPath(folderList(), folderId).map((folder) => folder.id)]);
    setCollapsed((current) => {
      const next = new Set([...current].filter((key) => !keys.has(key)));
      return next.size === current.size ? current : next;
    });
  }

  /** A new place shows all its files: a filter from the place before can hide each file of the new one. */
  function go(next: LibraryLocation): void {
    if (busy()) return;
    if (next.kind === "agent" || next.kind === "folder")
      reveal(next.agentId, next.kind === "folder" ? next.folderId : undefined);
    setLocation(next);
    clearFilters();
    setStep({ kind: "actions" });
    setSelection(null);
    setRenaming(null);
  }

  /**
   * Makes a folder, with files in it if the caller gives some, and shows it in the side panel. Returns
   * its id: the new folder list comes later, so the caller cannot read the folder from it.
   */
  function createFolder(agentId: string, parentId: string | undefined, targets: readonly StoredFileRow[]): string {
    const id = crypto.randomUUID();
    const name = freeFolderName(t("files.folder.new"), childFolders(folderList(), agentId, parentId));
    const [first, ...rest] = fileIdGroups(targets.map((file) => file.id));
    send({
      type: "create",
      id,
      agentId,
      name,
      ...(parentId === undefined ? {} : { parentId }),
      ...(first ? { fileIds: first } : {}),
    });
    for (const fileIds of rest) send({ type: "place", fileIds, folderId: id });
    reveal(agentId, parentId);
    if (targets.length > 0) toast.success(t("files.folder.filesMoved", { count: targets.length, name }));
    return id;
  }

  /** Starts creating a folder for an agent and focuses its inline name field. */
  function newFolder(agentId: string, parentId?: string): void {
    if (busy() || !canCreateFolder()) return;
    const id = createFolder(agentId, parentId, []);
    const at = place();
    if (parentId !== undefined) {
      if (at.kind !== "folder" || at.folderId !== parentId) {
        setLocation({ kind: "folder", agentId, folderId: parentId });
      }
    } else if (at.kind === "removed" || (at.kind === "folder" && at.agentId === agentId)) {
      setLocation({ kind: "agent", agentId });
    }
    setUnnamed(id);
    setRenaming(id);
  }

  function startRename(folderId: string): void {
    setUnnamed(null);
    setRenaming(folderId);
  }

  function commitName(folderId: string, raw: string): void {
    const trimmed = raw.trim();
    const current = folderById().get(folderId);
    setRenaming(null);
    setUnnamed(null);
    if (!current) return;
    if (trimmed && trimmed !== current.name) send({ type: "rename", folderId, name: trimmed });
  }

  /** Escape in the name field: removes a brand-new unnamed folder; restores a rename. */
  function cancelName(folderId: string): void {
    if (unnamed() === folderId) send({ type: "delete", folderId });
    setRenaming(null);
    setUnnamed(null);
  }

  /** Deletes a folder without deleting its files, and offers Undo via toast. */
  function deleteFolder(folder: LibraryFolder): void {
    const current = snapshot();
    if (!current) return;
    const gone = libraryFolderBranch(current.folders, folder.id);
    const at = place();
    if (at.kind === "folder" && gone.has(at.folderId)) go({ kind: "agent", agentId: folder.agentId });
    const folders = current.folders.flatMap((candidate, index) =>
      gone.has(candidate.id) ? [{ index, folder: { ...candidate } }] : [],
    );
    const placement = Object.fromEntries(
      Object.entries(current.placement).filter(([, folderId]) => gone.has(folderId)),
    );
    send({ type: "delete", folderId: folder.id });
    toast.success(t("files.folder.deleted", { name: agentName(folder.agentId) ?? "" }), {
      action: { label: t("files.folder.undo"), onClick: () => send({ type: "restore", folders, placement }) },
    });
  }

  /** Puts files into a folder. No folder puts them back into the library of the agent. */
  function placeFiles(targets: readonly StoredFileRow[], folder: LibraryFolder | null): void {
    if (targets.length === 0) return;
    for (const fileIds of fileIdGroups(targets.map((file) => file.id))) {
      send({ type: "place", fileIds, folderId: folder?.id ?? null });
    }
    const count = targets.length;
    toast.success(
      folder ? t("files.folder.filesMoved", { count, name: folder.name }) : t("files.folder.filesRemoved", { count }),
    );
  }

  function moveTo(folder: LibraryFolder | null): void {
    placeFiles(selected(), folder);
    setSelection(null);
  }

  /** Makes a folder at the top level of the agent, puts the files into it and opens its name field when visible. */
  function placeInNewFolder(agentId: string, targets: readonly StoredFileRow[]): void {
    const id = createFolder(agentId, undefined, targets);
    const at = place();
    if (at.kind === "all" || (at.kind === "agent" && at.agentId === agentId)) {
      setUnnamed(null);
      setRenaming(id);
    }
  }

  function moveToNewFolder(): void {
    const agent = moveAgent();
    if (!agent) return;
    placeInNewFolder(agent.id, selected());
    setSelection(null);
  }

  function moveFolder(folderId: string, parentId: string | undefined, beforeFolderId: string | null): void {
    send({ type: "move", folderId, parentId: parentId ?? null, beforeFolderId });
  }

  function onDrop(item: LibraryDragItem, target: LibraryDropTarget): void {
    if (item.kind === "files") {
      if (target.kind !== "into") return;
      const moved = item.ids.flatMap((id) => fileById().get(id) ?? []);
      const wasSelected = moved.some(isSelected);
      placeFiles(moved, (target.folderId === null ? undefined : folderById().get(target.folderId)) ?? null);
      if (wasSelected) setSelection(null);
      return;
    }
    if (target.kind === "line") {
      moveFolder(item.folderId, target.parentId, target.beforeId);
      return;
    }
    const parent = target.folderId === null ? undefined : folderById().get(target.folderId);
    moveFolder(item.folderId, parent?.id, null);
    reveal(item.agentId, parent?.id);
  }

  /** A press on a file drags that file. A press on a selected file drags the selection. */
  function dragFileItem(fileId: string): LibraryDragItem | null {
    const file = shown().find((candidate) => candidate.id === fileId);
    if (!file) return null;
    const moved = isSelected(file) ? selected() : [file];
    if (!moved.some(canMove)) return null;
    const owners = new Set(moved.map((candidate) => candidate.agentId));
    const [only = null] = owners;
    return {
      kind: "files",
      agentId: owners.size === 1 && organizes(only) ? only : null,
      ids: moved.map((candidate) => candidate.id),
      label: moved.length === 1 ? file.name : fileCountLabel(moved.length, t),
    };
  }

  const drag = createLibraryFolderDrag({
    enabled: () => folderMode() && !busy() && renamingId() === null,
    folders: folderList,
    organizes,
    folderIdOfFile: (fileId) => {
      const file = fileById().get(fileId);
      return file ? folderOf(file)?.id : undefined;
    },
    isCollapsed: () => false,
    fileItem: dragFileItem,
    onDrop,
    onOpen: () => undefined,
  });
  createEffect(shell, (element) => (element ? drag.attach(element) : undefined));

  const folderFileCounts = createMemo(() => {
    const map = new Map<string, number>();
    if (!folderMode()) return map;
    const all = folderList();
    const direct = new Map<string, number>();
    for (const file of files()) {
      const folder = folderOf(file);
      if (folder) direct.set(folder.id, (direct.get(folder.id) ?? 0) + 1);
    }
    for (const folder of all) {
      let total = 0;
      for (const id of libraryFolderBranch(all, folder.id)) total += direct.get(id) ?? 0;
      map.set(folder.id, total);
    }
    return map;
  });

  const visibleFolderGroups = createMemo<LibraryFolderCardGroup[]>(() => {
    if (!folderMode()) return [];
    const at = place();
    if (at.kind === "removed") return [];
    if (at.kind === "all") {
      return agents()
        .map((agent) => ({
          key: agent.id,
          agent,
          folders: childFolders(folderList(), agent.id, undefined),
        }))
        .filter((group) => group.folders.length > 0);
    }
    const agent = agentOf(at.agentId);
    if (!agent) return [];
    const parentId = at.kind === "folder" ? at.folderId : undefined;
    const folders = childFolders(folderList(), agent.id, parentId);
    return folders.length > 0 ? [{ key: `${agent.id}:${parentId ?? "root"}`, agent, folders }] : [];
  });

  const showPathHead = () => folderMode() && (place().kind === "agent" || place().kind === "folder");
  const canCreateInPlace = () => {
    const at = place();
    if (!folderMode() || !canCreateFolder()) return false;
    if (at.kind === "agent") return organizes(at.agentId);
    if (at.kind === "folder") return organizes(at.agentId) && canHoldFolder(folderList(), at.folderId);
    return false;
  };

  /** A new selection ends the delete question, because it asked about the files before. */
  function leaveConfirm(): void {
    if (step().kind === "confirm") setStep({ kind: "actions" });
  }

  function toggle(file: StoredFileRow, event: MouseEvent): void {
    if (!canSelect(file) || busy()) return;
    leaveConfirm();
    const current = selection() ?? { ids: new Set<string>(), anchor: null };
    const ids = new Set(current.ids);
    const list = shown();
    const from = current.anchor ? list.findIndex((candidate) => candidate.id === current.anchor) : -1;
    const to = list.indexOf(file);
    if (event.shiftKey && from >= 0 && to >= 0) {
      for (const candidate of list.slice(Math.min(from, to), Math.max(from, to) + 1)) {
        if (canSelect(candidate)) ids.add(candidate.id);
      }
      setSelection({ ids, anchor: current.anchor });
      return;
    }
    if (ids.has(file.id)) ids.delete(file.id);
    else ids.add(file.id);
    setSelection({ ids, anchor: file.id });
  }

  function toggleAll(): void {
    leaveConfirm();
    // Only the files on the page change; a file that the search or type hides keeps its state.
    const ids = new Set(selection()?.ids);
    const clear = allSelected();
    for (const file of selectable()) {
      if (clear) ids.delete(file.id);
      else ids.add(file.id);
    }
    setSelection({ ids, anchor: null });
  }

  function stopSelecting(): void {
    if (busy()) return;
    setStep({ kind: "actions" });
    setSelection(null);
  }

  /** Runs a download or a delete on the files and shows its progress in the pill. A toast tells the result. */
  async function run(action: LibraryBatchAction, targets: readonly StoredFileRow[]): Promise<void> {
    const handler = action === "delete" ? props.onDeleteFiles : props.onSaveFiles;
    const total = targets.length;
    if (!handler || total === 0) return;
    setStep({ kind: "working", action, done: 0, total });
    let failed = total;
    try {
      failed = await handler(targets, (done) => setStep({ kind: "working", action, done, total }));
    } catch {
      // The handler counts each failed file; a rejection means that none was done.
    }
    setStep({ kind: "actions" });
    if (failed > 0) {
      toast.error(t(action === "delete" ? "files.delete.someFailed" : "files.library.saveFailed", { count: failed }));
      // The files that are gone leave the page. Those that failed stay selected, so the user can try again.
      return;
    }
    toast.success(t(action === "delete" ? "files.library.deleted" : "files.library.saved", { count: total }));
    if (action === "delete") setSelection(null);
  }

  // A drag over the files selects them. The selection before the drag comes back when Escape stops it.
  let beforeDrag: LibrarySelection | null = null;
  let dragBase: ReadonlySet<string> = new Set();
  const marquee = createMarqueeSelection({
    enabled: () =>
      !busy() &&
      lightbox() === null &&
      selectableFilesExist() &&
      !(folderMode() && (drag.pressOnItem() || renamingId() !== null)),
    onStart: (additive) => {
      beforeDrag = selection();
      dragBase = additive ? (beforeDrag?.ids ?? new Set()) : new Set();
      leaveConfirm();
    },
    onChange: (hits) => {
      const ids = new Set(dragBase);
      for (const file of selectable()) if (hits.has(file.id)) ids.add(file.id);
      // Most pointer moves do not change the files under the rectangle. Do not update every tile for them.
      const current = selection()?.ids;
      if (current && current.size === ids.size && [...ids].every((id) => current.has(id))) return;
      // A drag that touches no file before a selection started does not start one.
      setSelection(ids.size === 0 && beforeDrag === null ? null : { ids, anchor: beforeDrag?.anchor ?? null });
    },
    onCancel: () => setSelection(beforeDrag),
  });

  const listSelection: FileSelection = {
    get active() {
      return selecting();
    },
    isSelected,
    canSelect,
    onToggle: toggle,
  };

  // Escape answers No to the delete question, or ends the selection. An open dialog handles its own Escape first.
  createEffect(selecting, (on) => {
    if (!on) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || pendingDelete() !== null) return;
      if (step().kind === "confirm") setStep({ kind: "actions" });
      else stopSelecting();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  /** A click on a tile: selects in selection mode or with Command, Control or Shift, and opens otherwise. */
  function activate(file: StoredFileRow, event: MouseEvent & { currentTarget: HTMLElement }): void {
    if (canSelect(file) && (selecting() || isSelectClick(event))) toggle(file, event);
    else if (!selecting()) open(file, thumbnails.get(file.id) ?? event.currentTarget);
  }

  function open(file: StoredFileRow, origin: HTMLElement | undefined): void {
    if (!isPicture(file)) {
      props.onOpen(file, origin);
      return;
    }
    const images = shown().filter(isPicture);
    setLightbox({ images, index: Math.max(0, images.indexOf(file)), origin });
  }

  function act(file: StoredFileRow, action: StoredFileAction): void {
    if (action === "delete") setPendingDelete(file);
    else void props.onAction(file, action);
  }

  function downloadImage(id: string): void {
    const file = files().find((candidate) => candidate.id === id);
    if (file) void props.onAction(file, "download");
  }

  function clearFilters(): void {
    setSearch("");
    setType("all");
  }

  const viewButtons = () => (
    <SlidingTabs.Root
      value={view() === "list" ? "list" : "grid"}
      onChange={(next) => setView(next === "list" ? "list" : "grid")}
    >
      <SlidingTabs.List class="library-views" aria-label={t("files.library.view")}>
        <SlidingTabs.Trigger value="grid" aria-label={t("files.library.grid")}>
          <LayoutGrid aria-hidden="true" />
          <span>{t("files.c6.viewGrid")}</span>
        </SlidingTabs.Trigger>
        <SlidingTabs.Trigger value="list" aria-label={t("files.library.list")}>
          <List aria-hidden="true" />
          <span>{t("files.c6.viewList")}</span>
        </SlidingTabs.Trigger>
      </SlidingTabs.List>
    </SlidingTabs.Root>
  );

  const sortLabel = () => {
    const option = FILE_SORTS.find((entry) => entry.value === sort()) ?? FILE_SORTS[0];
    return option ? t(option.label) : "";
  };

  const sortMenu = () => (
    <DropdownMenu.Root placement="bottom-end" gutter={4}>
      <DropdownMenu.Trigger
        as={Button}
        type="button"
        size="sm"
        variant="ghost"
        class="library-sort-trigger"
        aria-label={t("files.list.sort")}
      >
        <span class="library-sort-label">{sortLabel()}</span>
        <ChevronDown class="library-sort-chevron" aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content>
          <For each={FILE_SORTS}>
            {(option) => (
              <DropdownMenu.Item onSelect={() => setSort(option.value)}>
                <span>{t(option.label)}</span>
                <Show when={sort() === option.value}>
                  <Check class="library-menu-end" aria-hidden="true" />
                </Show>
              </DropdownMenu.Item>
            )}
          </For>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );

  const typeFilters = () => (
    <fieldset class="library-type-filters" aria-label={t("files.list.type")}>
      <For each={FILE_TYPE_FILTERS}>
        {(filter) => {
          const count = () => counts()[filter.value];
          const active = () => type() === filter.value;
          const disabled = () => filter.value !== "all" && count() === 0 && !active();
          return (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              class="library-type-chip"
              aria-pressed={active() ? "true" : "false"}
              disabled={disabled()}
              data-cuelume-tap="select"
              onClick={() => setType(filter.value)}
            >
              <span class="library-type-label">{t(filter.label)}</span>
            </Button>
          );
        }}
      </For>
    </fieldset>
  );

  const selectButtons = () => (
    <Show
      when={selecting()}
      fallback={
        <Show when={selectableFilesExist()}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setSelection({ ids: new Set(), anchor: null })}
          >
            {t("files.library.select")}
          </Button>
        </Show>
      }
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={selectable().length === 0 || busy()}
        onClick={toggleAll}
      >
        {allSelected() ? t("files.library.deselectAll") : t("files.library.selectAll")}
      </Button>
      <Button type="button" variant="ghost" size="sm" disabled={busy()} onClick={stopSelecting}>
        {t("common.done")}
      </Button>
    </Show>
  );

  /** "Move to" for the menu of one file. A file with no agent of this server has no folder. */
  const moveSubmenu = (file: () => StoredFileRow): JSX.Element => {
    const folders = () => {
      const agentId = file().agentId;
      return agentId ? libraryFolderTree(folderList(), agentId) : [];
    };
    const newFolderFor = () => {
      const agentId = file().agentId;
      return agentId && canCreateFolder() ? () => placeInNewFolder(agentId, [file()]) : undefined;
    };
    const offered = () =>
      canMove(file()) && (folders().length > 0 || folderOf(file()) !== undefined || canCreateFolder());
    return (
      <Show when={offered()}>
        <LibraryMoveSubmenu
          folders={folders()}
          current={folderOf(file())?.id}
          canRemove={folderOf(file()) !== undefined}
          onMove={(folder) => placeFiles([file()], folder)}
          onNewFolder={newFolderFor()}
        />
      </Show>
    );
  };
  const listRowMenu = () => (folderMode() ? (file: StoredFileRow) => moveSubmenu(() => file) : undefined);
  const listFolderLabel = () => (folderMode() ? folderLine : undefined);
  const selectionNewFolder = () => (canCreateFolder() ? moveToNewFolder : undefined);

  /** Move, for the pill of the selection. */
  const pillMove = (): JSX.Element => (
    <Show when={folderMode()}>
      <DropdownMenu.Root placement="top" gutter={12}>
        <DropdownMenu.Trigger
          class={`${buttonVariants({ variant: "ghost", size: "sm" })} library-pill-button`}
          disabled={!canMoveSelection()}
        >
          <FolderInput aria-hidden="true" />
          {t("files.folder.move")}
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content>
            <LibraryMoveItems
              folders={moveFolders()}
              canRemove={selectionInFolder()}
              onMove={moveTo}
              onNewFolder={selectionNewFolder()}
            />
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </Show>
  );

  const tileDisabled = (file: StoredFileRow) =>
    selecting() ? !canSelect(file) : !isPicture(file) && file.status !== "available";
  const tileMeta = (file: StoredFileRow) => {
    const now = props.now ?? new Date();
    const size = format.fileSize(file.size);
    const time =
      daysSince(file.createdAt, now) === 0
        ? format.date(new Date(file.createdAt), { hour: "2-digit", minute: "2-digit" })
        : fileDayLabel(file.createdAt, now, t, format);
    return `${size} · ${time}`;
  };
  const createTopFolder = () => {
    const firstAgent = placeAgent() ?? agents().find((candidate) => organizes(candidate.id));
    const currentPlace = place();
    if (firstAgent) newFolder(firstAgent.id, currentPlace.kind === "folder" ? currentPlace.folderId : undefined);
  };

  return (
    <div class="library-shell" ref={setShell}>
      <div class="library-frame" data-pill={pillOpen() ? "" : undefined}>
        <div
          class="library-page"
          data-selecting={selecting() ? "true" : undefined}
          ref={(element) => {
            marquee.attach(element);
            pictures.attach(element);
          }}
        >
          <header class="library-topbar">
            <h1 class="library-title">{t("files.library.title")}</h1>
            <FileSearch class="library-search" label={searchLabel()} value={search()} onChange={setSearch} />
          </header>

          <div class="library-bar">
            <LibraryAgentPicker
              agents={agentStats()}
              totalCount={files().length}
              removedCount={removedCount()}
              showRemoved={props.agents !== undefined}
              place={place()}
              onSelect={go}
            />
            <span class="library-bar-sep" aria-hidden="true" />
            {typeFilters()}
            <div class="library-bar-end">
              {sortMenu()}
              {viewButtons()}
              {selectButtons()}
            </div>
          </div>

          <Show when={showPathHead()}>
            <LibraryPathHead
              place={place()}
              title={title()}
              count={shown().length}
              agent={placeAgent()}
              parents={parentFolders()}
              dropMark={drag.dropMark}
              onGo={go}
            >
              <Show when={canCreateInPlace()}>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  class="library-new-folder-btn"
                  onClick={createTopFolder}
                >
                  <FolderPlus aria-hidden="true" />
                  <span>{t("files.folder.new")}</span>
                </Button>
              </Show>
            </LibraryPathHead>
          </Show>

          <Show when={visibleFolderGroups().length > 0}>
            <LibraryFolderCards
              groups={visibleFolderGroups()}
              showGroupHeaders={place().kind === "all"}
              allFolders={folderList()}
              fileCount={(folderId) => folderFileCounts().get(folderId) ?? 0}
              renaming={renamingId()}
              dropMark={drag.dropMark}
              canCreate={canCreateFolder()}
              canOrganize={organizes}
              onOpen={(folder) => go({ kind: "folder", agentId: folder.agentId, folderId: folder.id })}
              onNewFolder={newFolder}
              onRename={startRename}
              onCommitName={commitName}
              onCancelName={cancelName}
              onDelete={deleteFolder}
            />
          </Show>

          <FileListStatus
            loading={props.loading}
            error={props.error}
            onRetry={props.onRetry}
            empty={files().length === 0 && place().kind === "all" && visibleFolderGroups().length === 0}
            emptyTitle={t("files.c6.emptyTitle")}
            emptyDescription={t("files.c6.emptyDescription")}
          >
            <Show
              when={shown().length > 0}
              fallback={
                <Show
                  when={filtered()}
                  fallback={
                    <div class="file-list-message library-empty-state">
                      <FolderOpen class="library-empty-icon" aria-hidden="true" />
                      <p class="file-list-message-title">{t("files.c6.emptyTitle")}</p>
                      <p class="file-list-message-description">{t("files.c6.emptyDescription")}</p>
                      <Show when={place().kind !== "all"}>
                        <Button type="button" size="sm" variant="secondary" onClick={() => go(ALL_FILES)}>
                          {t("files.list.clearFilters")}
                        </Button>
                      </Show>
                    </div>
                  }
                >
                  <FileNoMatches filtered={true} onClear={clearFilters} />
                </Show>
              }
            >
              <Show
                when={view() !== "list"}
                fallback={
                  <FileList
                    label={listLabel()}
                    files={searched()}
                    agents={props.agents}
                    query={{ search: "", type: type(), sort: sort() }}
                    showConversation
                    groupByDay
                    groupHeadingLevel={3}
                    now={props.now}
                    canDelete={props.canDelete}
                    selection={listSelection}
                    folderLabel={listFolderLabel()}
                    rowMenu={listRowMenu()}
                    opensFiles={props.opensFiles}
                    onPreview={(file) => open(file, undefined)}
                    onAction={props.onAction}
                  />
                }
              >
                <div class="library-time-groups">
                  <For each={gridGroups()} keyed={(group) => group.key}>
                    {(group) => (
                      <section class="library-time-group" aria-label={group().label || listLabel()}>
                        <Show when={group().label}>
                          <h3 class="library-time-heading">{group().label}</h3>
                        </Show>
                        <ul class="library-grid" data-layout="grid">
                          <For each={group().files} keyed={(file) => file.id}>
                            {(file) => {
                              const id = untrack(() => file().id);
                              onCleanup(() => thumbnails.delete(id));
                              return (
                                <li
                                  class="library-tile"
                                  data-kind={isPicture(file()) ? "image" : "file"}
                                  data-selectable={canSelect(file()) ? "true" : undefined}
                                  data-selected={isSelected(file()) ? "true" : undefined}
                                  data-dragging={drag.draggedFile(id)}
                                  data-file-id={id}
                                >
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    class="library-folder-tile-main"
                                    disabled={tileDisabled(file())}
                                    aria-pressed={pressed(file())}
                                    onClick={(event) => activate(file(), event)}
                                  >
                                    <span
                                      class="library-folder-tile-thumb"
                                      ref={(element) => thumbnails.set(id, element)}
                                    >
                                      <Show
                                        when={isPicture(file())}
                                        fallback={
                                          <span class="library-doc-sheet" aria-hidden="true">
                                            <span
                                              class="library-doc-ext"
                                              data-file-tone={attachmentReferenceTone(file().name)}
                                            >
                                              {attachmentReferenceBadge(file().name) ?? fileBadge(file())}
                                            </span>
                                            <span class="library-doc-lines">
                                              <span class="library-doc-line" />
                                              <span class="library-doc-line" data-short="true" />
                                              <span class="library-doc-line" data-mid="true" />
                                            </span>
                                          </span>
                                        }
                                      >
                                        <img src={file().previewUrl ?? ""} alt="" loading="lazy" draggable="false" />
                                      </Show>
                                      <Show
                                        when={agentOf(file().agentId)}
                                        fallback={
                                          <Show when={fromRemovedAgent(file())}>
                                            <span
                                              class="library-tile-agent-badge library-tile-agent-removed"
                                              title={t("files.storage.removedAgent")}
                                              aria-hidden="true"
                                            >
                                              <Archive class="library-tile-agent-removed-icon" aria-hidden="true" />
                                            </span>
                                          </Show>
                                        }
                                      >
                                        {(owner) => (
                                          <span
                                            class="library-tile-agent-badge"
                                            title={owner().name}
                                            aria-hidden="true"
                                          >
                                            <AgentAvatar
                                              agent={owner()}
                                              motion="idle"
                                              class="library-tile-agent-avatar"
                                            />
                                          </span>
                                        )}
                                      </Show>
                                    </span>
                                    <span class="library-folder-tile-name library-truncate">{file().name}</span>
                                    <span class="library-folder-tile-source">
                                      <span class="library-truncate">{tileMeta(file())}</span>
                                    </span>
                                  </Button>
                                  <span class="library-tile-type-badge">
                                    {t(FILE_TYPE_BADGE_KEYS[fileTypeOf(file())])}
                                  </span>
                                  <Show when={canSelect(file())}>
                                    <FileSelectionMark selected={isSelected(file())} class="library-tile-mark" />
                                  </Show>
                                  <Show when={!selecting()}>
                                    <FileRowMenu
                                      file={file()}
                                      canDelete={props.canDelete === true && file().deletable}
                                      opensFiles={props.opensFiles}
                                      class="library-tile-menu"
                                      onAction={(action) => act(file(), action)}
                                    >
                                      {moveSubmenu(file)}
                                    </FileRowMenu>
                                  </Show>
                                </li>
                              );
                            }}
                          </For>
                        </ul>
                      </section>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </FileListStatus>
          <Show when={marquee.box()}>
            {(box) => (
              <div
                class="library-marquee"
                style={{
                  left: `${box().left}px`,
                  top: `${box().top}px`,
                  width: `${box().width}px`,
                  height: `${box().height}px`,
                }}
                aria-hidden="true"
              />
            )}
          </Show>
        </div>
        <LibrarySelectionPill
          open={pillOpen()}
          step={step()}
          count={selected().length}
          saveCount={savable().length}
          deleteCount={deletable().length}
          canDelete={pillCanDelete()}
          move={pillMove()}
          onSave={() => void run("save", savable())}
          onAskDelete={() => setStep({ kind: "confirm" })}
          onCancelDelete={() => setStep({ kind: "actions" })}
          onConfirmDelete={() => void run("delete", deletable())}
          onClear={stopSelecting}
        />
        <FileDeleteDialog
          file={pendingDelete()}
          onClose={() => setPendingDelete(null)}
          onDelete={(file) => props.onAction(file, "delete")}
        />
        <Show when={lightbox()} keyed>
          {(opening) => (
            <ImageLightbox
              opening={opening}
              thumbnail={(image) => thumbnails.get(image.id)}
              onDownload={(image) => downloadImage(image.id)}
              macWindowControls={props.macWindowControls}
              stripLabel={t("files.library.images")}
              onClose={() => setLightbox(null)}
            />
          )}
        </Show>
        <Show when={drag.state.item} keyed>
          {(item) => (
            <Portal>
              <div
                class="library-drag-chip"
                style={{ transform: `translate3d(${drag.state.x + 12}px, ${drag.state.y + 12}px, 0)` }}
                aria-hidden="true"
              >
                <Show when={item.kind === "folder"} fallback={<File aria-hidden="true" />}>
                  <Folder aria-hidden="true" />
                </Show>
                <span class="library-truncate">{item.label}</span>
              </div>
            </Portal>
          )}
        </Show>
      </div>
    </div>
  );
}
