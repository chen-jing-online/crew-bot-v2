import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, stat, statfs, unlink, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { KNOWLEDGE_MAX_FILE_BYTES, type KnowledgeErrorCode } from "@crewbot/contracts/knowledge";

export class KnowledgeError extends Error {
  readonly code: KnowledgeErrorCode;

  constructor(code: KnowledgeErrorCode, message: string) {
    super(message);
    this.name = "KnowledgeError";
    this.code = code;
  }
}

export interface StatfsLike {
  bavail: number | bigint;
  bsize: number | bigint;
}

export type StatfsFn = (targetPath: string) => Promise<StatfsLike>;

export interface StoreCasOptions {
  maxFileBytes?: number | undefined;
  statfsFn?: StatfsFn | undefined;
}

export interface CasStoreResult {
  blobRelPath: string;
  contentHash: string;
  byteSize: number;
  deduplicated: boolean;
}

export interface BlobRefCounter {
  countBlobReferences(blobRelPath: string): number;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function normalizeBlobExt(filenameOrExt: string): string {
  const trimmed = filenameOrExt.trim();
  if (!trimmed) return "";
  const raw = trimmed.startsWith(".") && !trimmed.includes("/") && !trimmed.includes("\\") ? trimmed : extname(trimmed);
  const clean = raw.toLowerCase().replace(/[^a-z0-9.]/g, "");
  if (!clean || clean === ".") return "";
  return clean.length > 16 ? clean.slice(0, 16) : clean;
}

/**
 * Returns the canonical POSIX content-addressed path under `{userDataPath}/knowledge/blobs/`:
 * `cas/{sha256[0..2]}/{sha256}{ext}`.
 */
export function casRelPathFor(sha256: string, filenameOrExt: string): string {
  const cleanHash = sha256.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(cleanHash)) {
    throw new KnowledgeError("INVALID_INPUT", "Invalid SHA-256 hex digest for CAS blob path.");
  }
  const ext = normalizeBlobExt(filenameOrExt);
  return `cas/${cleanHash.slice(0, 2)}/${cleanHash}${ext}`;
}

function isContainedInDir(rootDir: string, candidatePath: string): boolean {
  const rel = relative(resolve(rootDir), resolve(candidatePath));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * Resolves a stored `blobRelPath` (either new `cas/{xx}/{sha256}{ext}` or legacy `{kbId}/{docId}{ext}`)
 * strictly inside `blobsDir`, rejecting traversal attempts.
 */
export function resolveBlobAbsPath(blobsDir: string, blobRelPath: string): string {
  const normalized = blobRelPath.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (!normalized) {
    throw new KnowledgeError("INVALID_INPUT", "Empty blob relative path.");
  }
  const parts = normalized.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) {
    throw new KnowledgeError("INVALID_INPUT", "Invalid blob relative path.");
  }
  const resolvedRoot = resolve(blobsDir);
  const absPath = resolve(resolvedRoot, normalized);
  if (!isContainedInDir(resolvedRoot, absPath) || absPath === resolvedRoot) {
    throw new KnowledgeError("INVALID_INPUT", "Blob path escapes knowledge blobs directory.");
  }
  return absPath;
}

/**
 * Checks free disk space on the filesystem hosting `targetDir`.
 * Rejects with `INSUFFICIENT_DISK_SPACE` whenever `requiredBytes * 1.5 > freeBytes`.
 */
export async function checkDiskSpace(
  targetDir: string,
  requiredBytes: number,
  statfsFn: StatfsFn = (p) => statfs(p),
): Promise<{ freeBytes: number; requiredWithMargin: number }> {
  await mkdir(targetDir, { recursive: true });
  const stats = await statfsFn(targetDir);
  const freeBytes = Number(stats.bavail) * Number(stats.bsize);
  const requiredWithMargin = Math.ceil(Math.max(0, requiredBytes) * 1.5);
  if (!Number.isFinite(freeBytes) || requiredWithMargin > freeBytes) {
    throw new KnowledgeError(
      "INSUFFICIENT_DISK_SPACE",
      `Insufficient disk space for knowledge storage (need ${requiredWithMargin} bytes with 1.5x safety margin, available ${Math.max(0, Math.floor(freeBytes))} bytes).`,
    );
  }
  return { freeBytes, requiredWithMargin };
}

/**
 * Stores raw bytes into content-addressed storage (`blobs/cas/{sha256[0..2]}/{sha256}{ext}`).
 * - Enforces single-file byte limit (default 50 MB).
 * - Deduplicates instantly when an identical CAS object already exists on disk.
 * - Pre-checks disk space (`requiredBytes * 1.5 <= freeBytes`).
 * - Writes atomically via same-directory `.tmp.{uuid}` + `rename`.
 */
export async function storeBufferToCas(
  blobsDir: string,
  bytes: Uint8Array,
  filenameOrExt: string,
  options?: StoreCasOptions,
): Promise<CasStoreResult> {
  const maxFileBytes = options?.maxFileBytes ?? KNOWLEDGE_MAX_FILE_BYTES;
  if (bytes.byteLength > maxFileBytes) {
    throw new KnowledgeError(
      "FILE_TOO_LARGE",
      `Document exceeds maximum allowed size of ${Math.round(maxFileBytes / (1024 * 1024))} MB.`,
    );
  }

  const contentHash = sha256Hex(bytes);
  const blobRelPath = casRelPathFor(contentHash, filenameOrExt);
  const targetAbsPath = resolveBlobAbsPath(blobsDir, blobRelPath);

  if (existsSync(targetAbsPath)) {
    return {
      blobRelPath,
      contentHash,
      byteSize: bytes.byteLength,
      deduplicated: true,
    };
  }

  await checkDiskSpace(blobsDir, bytes.byteLength, options?.statfsFn);

  const shardDir = dirname(targetAbsPath);
  await mkdir(shardDir, { recursive: true });
  const tmpPath = join(shardDir, `.tmp.${randomUUID()}`);

  try {
    await writeFile(tmpPath, bytes);
    if (existsSync(targetAbsPath)) {
      await unlink(tmpPath).catch(() => undefined);
      return {
        blobRelPath,
        contentHash,
        byteSize: bytes.byteLength,
        deduplicated: true,
      };
    }
    try {
      await rename(tmpPath, targetAbsPath);
    } catch (renameError) {
      if (existsSync(targetAbsPath)) {
        await unlink(tmpPath).catch(() => undefined);
        return {
          blobRelPath,
          contentHash,
          byteSize: bytes.byteLength,
          deduplicated: true,
        };
      }
      throw renameError;
    }
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }

  return {
    blobRelPath,
    contentHash,
    byteSize: bytes.byteLength,
    deduplicated: false,
  };
}

/**
 * Copies a local file into CAS storage after verifying size limit before buffering into RAM.
 */
export async function storeFileToCas(
  blobsDir: string,
  sourceAbsPath: string,
  options?: StoreCasOptions,
): Promise<CasStoreResult> {
  const maxFileBytes = options?.maxFileBytes ?? KNOWLEDGE_MAX_FILE_BYTES;
  const info = await stat(sourceAbsPath);
  if (!info.isFile()) {
    throw new KnowledgeError("INVALID_INPUT", "Knowledge import target is not a regular file.");
  }
  if (info.size > maxFileBytes) {
    throw new KnowledgeError(
      "FILE_TOO_LARGE",
      `Document exceeds maximum allowed size of ${Math.round(maxFileBytes / (1024 * 1024))} MB.`,
    );
  }
  const raw = await readFile(sourceAbsPath);
  return storeBufferToCas(blobsDir, new Uint8Array(raw), sourceAbsPath, options);
}

/**
 * Reference-counted blob garbage collector.
 * Must be called AFTER deleting the `knowledge_documents` row(s) in SQLite.
 * Physically unlinks a blob ONLY when `countBlobReferences(blobRelPath) === 0`.
 */
export async function gcUnreferencedBlobs(
  counter: BlobRefCounter,
  blobsDir: string,
  candidateRelPaths: readonly string[],
): Promise<string[]> {
  const uniquePaths = [...new Set(candidateRelPaths.map((p) => p.trim()).filter(Boolean))];
  const unlinked: string[] = [];

  for (const relPath of uniquePaths) {
    if (counter.countBlobReferences(relPath) > 0) {
      continue;
    }
    let absPath: string;
    try {
      absPath = resolveBlobAbsPath(blobsDir, relPath);
    } catch {
      continue;
    }
    try {
      await unlink(absPath);
      unlinked.push(relPath);
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
          ? error.code
          : "";
      if (code !== "ENOENT") {
        throw error;
      }
    }
  }

  return unlinked;
}
