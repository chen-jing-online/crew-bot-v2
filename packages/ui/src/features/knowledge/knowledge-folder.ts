import type { KnowledgeBase, KnowledgeDocument } from "@crewbot/contracts/knowledge";

/** Sentinel key for the synthetic root folder row in the folder tree. */
export const KNOWLEDGE_FOLDER_ROOT = "__kb_root__";

export interface KnowledgeFolderNode {
  key: string;
  path: string;
  name: string;
  children: KnowledgeFolderNode[];
}

export interface KnowledgeMoveTargetNode {
  key: string;
  kbId: string;
  path: string;
  name: string;
  disabled: boolean;
  reusesVectors: boolean;
  children: KnowledgeMoveTargetNode[];
}

export interface KnowledgeBreadcrumbItem {
  path: string;
  label: string;
}

export function normalizeKnowledgeRelPath(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replaceAll("\\", "/")
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== "." && segment !== "..")
    .join("/");
}

export function knowledgePathParent(raw: string): string {
  const normalized = normalizeKnowledgeRelPath(raw);
  const slash = normalized.lastIndexOf("/");
  return slash < 0 ? "" : normalized.slice(0, slash);
}

export function knowledgeBasename(raw: string): string {
  const normalized = normalizeKnowledgeRelPath(raw);
  const slash = normalized.lastIndexOf("/");
  return slash < 0 ? normalized : normalized.slice(slash + 1);
}

export function joinKnowledgePath(folder: string, leaf: string): string {
  const base = normalizeKnowledgeRelPath(folder);
  const name = normalizeKnowledgeRelPath(leaf);
  if (!base) return name;
  if (!name) return base;
  return `${base}/${name}`;
}

export function isDirectKnowledgeChild(entryPath: string, folderPath: string): boolean {
  const normalized = normalizeKnowledgeRelPath(entryPath);
  if (!normalized) return false;
  return knowledgePathParent(normalized) === normalizeKnowledgeRelPath(folderPath);
}

export function buildKnowledgeBreadcrumb(folderPath: string, rootLabel: string): KnowledgeBreadcrumbItem[] {
  const normalized = normalizeKnowledgeRelPath(folderPath);
  const crumbs: KnowledgeBreadcrumbItem[] = [{ path: "", label: rootLabel }];
  if (!normalized) return crumbs;
  let acc = "";
  for (const part of normalized.split("/")) {
    acc = acc ? `${acc}/${part}` : part;
    crumbs.push({ path: acc, label: part });
  }
  return crumbs;
}

export function knowledgeEntryPath(doc: Pick<KnowledgeDocument, "path" | "filename">): string {
  return normalizeKnowledgeRelPath(doc.path || doc.filename);
}

export function canMoveKnowledgeEntryTo(
  moving: Pick<KnowledgeDocument, "path" | "filename" | "isDir">,
  targetFolderPath: string,
  sameBase: boolean,
): boolean {
  const sourcePath = knowledgeEntryPath(moving);
  if (!sourcePath) return false;
  const target = normalizeKnowledgeRelPath(targetFolderPath);
  if (sameBase && target === knowledgePathParent(sourcePath)) return false;
  if (sameBase && moving.isDir && (target === sourcePath || target.startsWith(`${sourcePath}/`))) {
    return false;
  }
  return true;
}

/** Whether moving a document between two bases keeps the exact same embedding space (reuses vectors). */
export function basesShareEmbeddingSpace(
  source: Pick<KnowledgeBase, "embeddingMode" | "embeddingModel" | "embeddingDim">,
  target: Pick<KnowledgeBase, "embeddingMode" | "embeddingModel" | "embeddingDim">,
): boolean {
  if (source.embeddingMode !== target.embeddingMode) return false;
  if (source.embeddingMode === "off") return true;
  return source.embeddingModel === target.embeddingModel && source.embeddingDim === target.embeddingDim;
}

interface MutableFolderNode {
  path: string;
  name: string;
  children: Map<string, MutableFolderNode>;
}

function ensureFolder(root: Map<string, MutableFolderNode>, folderPath: string): void {
  const normalized = normalizeKnowledgeRelPath(folderPath);
  if (!normalized) return;
  let map = root;
  let acc = "";
  for (const part of normalized.split("/")) {
    acc = acc ? `${acc}/${part}` : part;
    let node = map.get(part);
    if (!node) {
      node = { path: acc, name: part, children: new Map() };
      map.set(part, node);
    }
    map = node.children;
  }
}

function freezeTree(map: Map<string, MutableFolderNode>): KnowledgeFolderNode[] {
  return [...map.values()]
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((node) => ({
      key: node.path,
      path: node.path,
      name: node.name,
      children: freezeTree(node.children),
    }));
}

export function buildKnowledgeFolderTree(
  documents: readonly Pick<KnowledgeDocument, "path" | "filename" | "isDir">[],
): KnowledgeFolderNode[] {
  const root = new Map<string, MutableFolderNode>();
  for (const doc of documents) {
    const path = knowledgeEntryPath(doc);
    if (!path) continue;
    ensureFolder(root, doc.isDir ? path : knowledgePathParent(path));
  }
  return freezeTree(root);
}

export function buildKnowledgeMoveTargets(
  bases: readonly KnowledgeBase[],
  documentsByBase: Readonly<Record<string, readonly KnowledgeDocument[] | undefined>>,
  moving: Pick<KnowledgeDocument, "path" | "filename" | "isDir">,
  sourceBase: KnowledgeBase,
): KnowledgeMoveTargetNode[] {
  return bases.map((base) => {
    const sameBase = base.id === sourceBase.id;
    const reusesVectors = !sameBase && basesShareEmbeddingSpace(sourceBase, base);
    const toTarget = (node: KnowledgeFolderNode): KnowledgeMoveTargetNode => ({
      key: `${base.id}:${node.path}`,
      kbId: base.id,
      path: node.path,
      name: node.name,
      disabled: !canMoveKnowledgeEntryTo(moving, node.path, sameBase),
      reusesVectors,
      children: node.children.map(toTarget),
    });
    return {
      key: `${base.id}:`,
      kbId: base.id,
      path: "",
      name: base.name,
      disabled: !canMoveKnowledgeEntryTo(moving, "", sameBase),
      reusesVectors,
      children: buildKnowledgeFolderTree(documentsByBase[base.id] ?? []).map(toTarget),
    };
  });
}

export function isMarkdownKnowledgeFilename(filename: string): boolean {
  const lower = filename.toLowerCase();
  return lower.endsWith(".md") || lower.endsWith(".markdown");
}

export function isTextKnowledgeFilename(filename: string): boolean {
  const lower = filename.toLowerCase();
  return lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".txt");
}

export function isEditableKnowledgeDocument(
  doc: Pick<KnowledgeDocument, "isDir" | "sourceKind" | "filename">,
): boolean {
  if (doc.isDir) return false;
  if (doc.sourceKind === "note") return true;
  const lower = doc.filename.toLowerCase();
  return lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".txt");
}

export function isPdfKnowledgeDocument(doc: Pick<KnowledgeDocument, "filename" | "mimeType">): boolean {
  return doc.mimeType.toLowerCase() === "application/pdf" || doc.filename.toLowerCase().endsWith(".pdf");
}

export function isSpreadsheetKnowledgeDocument(doc: Pick<KnowledgeDocument, "filename" | "mimeType">): boolean {
  const lower = doc.filename.toLowerCase();
  return (
    lower.endsWith(".xlsx") ||
    lower.endsWith(".xlsm") ||
    lower.endsWith(".xls") ||
    doc.mimeType.toLowerCase().includes("spreadsheetml")
  );
}

export function isImageKnowledgeDocument(doc: Pick<KnowledgeDocument, "filename" | "mimeType">): boolean {
  const lower = doc.filename.toLowerCase();
  return (
    doc.mimeType.toLowerCase().startsWith("image/") ||
    lower.endsWith(".png") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg") ||
    lower.endsWith(".webp")
  );
}
