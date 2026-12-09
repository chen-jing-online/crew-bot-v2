/**
 * Workspace-style POSIX relative path utilities for multi-level knowledge folders and documents.
 * Rejects path traversal (`..`) and strips leading/trailing slashes.
 */
export function normalizeKbPath(raw: string | null | undefined): string {
  const text = String(raw ?? "")
    .replace(/\\/g, "/")
    .trim();
  if (!text || text === ".") {
    return "";
  }
  const stripped = text.replace(/^\/+/, "");
  const parts = stripped.split("/").filter((part) => part.length > 0 && part !== ".");
  if (parts.some((part) => part === "..")) {
    throw new Error("Invalid knowledge document path.");
  }
  return parts.join("/");
}

export function pathBasename(relPath: string): string {
  const normalized = normalizeKbPath(relPath);
  if (!normalized) return "";
  const idx = normalized.lastIndexOf("/");
  return idx === -1 ? normalized : normalized.slice(idx + 1);
}

export function pathParent(relPath: string): string {
  const normalized = normalizeKbPath(relPath);
  const idx = normalized.lastIndexOf("/");
  return idx === -1 ? "" : normalized.slice(0, idx);
}

/** True when `candidate` is an immediate child of folder `prefix` (`""` = root). */
export function pathIsDirectChild(candidate: string, prefix: string): boolean {
  const normalized = normalizeKbPath(candidate);
  const parent = normalizeKbPath(prefix);
  if (!normalized || normalized === parent) return false;
  if (!parent) return !normalized.includes("/");
  if (!normalized.startsWith(`${parent}/`)) return false;
  const rest = normalized.slice(parent.length + 1);
  return rest.length > 0 && !rest.includes("/");
}

/** Parent folder paths from root toward the item, excluding the item itself. */
export function ancestorDirs(relPath: string): string[] {
  const normalized = normalizeKbPath(relPath);
  if (!normalized.includes("/")) return [];
  const parts = normalized.split("/").slice(0, -1);
  const out: string[] = [];
  const acc: string[] = [];
  for (const part of parts) {
    acc.push(part);
    out.push(acc.join("/"));
  }
  return out;
}

export function joinKbPath(parentFolder: string | null | undefined, leafName: string): string {
  const cleanLeaf = leafName.replace(/\\/g, "/").trim();
  if (!cleanLeaf || cleanLeaf.includes("/") || cleanLeaf === "." || cleanLeaf === "..") {
    throw new Error("Invalid knowledge item name.");
  }
  const parent = normalizeKbPath(parentFolder);
  return parent ? `${parent}/${cleanLeaf}` : cleanLeaf;
}
