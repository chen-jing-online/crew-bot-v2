import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, realpath, stat, statfs } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, extname, join, parse, relative, resolve, sep } from "node:path";
import { KNOWLEDGE_LIMITS, type KnowledgeEmbeddingMode } from "@crewbot/contracts/knowledge";
import {
  KB_BUILDER_LIMITS,
  type KbExcludedCategory,
  type KbExcludedSummary,
  type KbSampleFileSnippet,
  type KbSampleScannedFilesInput,
  type KbSampleScannedFilesResult,
  type KbSampleTocItem,
  type KbScanCostEstimate,
  type KbScanItemSummary,
  type KbScanResult,
  type KbScanSourceInput,
  type KbScanWhitelist,
  parseKbSampleScannedFilesInput,
  parseKbScanSourceInput,
} from "@crewbot/contracts/knowledge-builder";
import { casRelPathFor, KnowledgeError, type StatfsFn } from "./kb-cas";
import type { KbDatabase, KbScanItemRecord } from "./kb-db";
import { parseDocxBuffer, parsePptxBuffer, parseXlsxBuffer } from "./kb-parser-ooxml";
import { parsePdfBuffer } from "./kb-parser-pdf";
import { OCR_IMAGE_EXTENSIONS, parsePlainTextBuffer, SUPPORTED_NON_IMAGE_EXTENSIONS } from "./kb-parser-text";
import { redactTextForLlm } from "./kb-pii-redact";

const VIDEO_EXTENSIONS = new Set<string>([
  ".mp4",
  ".mov",
  ".mkv",
  ".avi",
  ".webm",
  ".flv",
  ".wmv",
  ".m4v",
  ".mpeg",
  ".mpg",
]);

const ARCHIVE_EXTENSIONS = new Set<string>([".zip", ".tar", ".gz", ".tgz", ".7z", ".rar", ".bz2", ".xz"]);

const BLACKLISTED_DIR_NAMES = new Set<string>([
  ".git",
  ".svn",
  ".hg",
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  "dist",
  "build",
  "target",
  "$recycle.bin",
  "system volume information",
]);

const POSIX_SYSTEM_DIRS = [
  "/System",
  "/Library",
  "/usr",
  "/bin",
  "/sbin",
  "/etc",
  "/var",
  "/private",
  "/proc",
  "/sys",
  "/dev",
] as const;

const HOME_SENSITIVE_SUBDIRS = [".ssh", ".gnupg", ".aws", ".kube"] as const;

const DRAFT_OR_TEMP_FILENAME_RE = /draft|草稿|副本|\.(?:tmp|bak)$/i;
const MD_HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*$/;
const CLAUSE_HEADING_RE =
  /^(?:第[一二三四五六七八九十百千万0-9]+[编章节条款]|(?:[一二三四五六七八九十]+、)|\d+(?:\.\d+){1,3}\s+\S)/;

const TEXT_SAMPLE_PREFIX_BYTES = 256 * 1024;
const MAX_TRACKED_DISCLOSURE_SESSIONS = 256;
const ONE_GIB_BYTES = 1024 * 1024 * 1024;
const REMOTE_TOKENS_PER_BYTE_MIN = 0.25;
const REMOTE_TOKENS_PER_BYTE_MAX = 0.6;
const REMOTE_CNY_PER_TOKEN_MIN = 0.000_000_7;
const REMOTE_CNY_PER_TOKEN_MAX = 0.000_001_5;

export interface KbScannerOptions {
  db: KbDatabase;
  blobsDir: string;
  dataDir: string;
  now?: (() => number) | undefined;
  statfsFn?: StatfsFn | undefined;
  pdfjsResourcesDir?: string | undefined;
}

export interface KbSampleSessionOptions {
  disclosedFileRefs?: Set<string> | undefined;
  activeModelIsLocal?: boolean | undefined;
  modelLabel?: string | undefined;
}

export interface EstimateBuildCostInput {
  rawDirBytes: number;
  filteredBytes: number;
  netNewDiskBytes: number;
  freeDiskBytes: number;
  uniqueAdmittedCount: number;
  embeddingMode: KnowledgeEmbeddingMode;
  truncated?: boolean | undefined;
  draftOrTempCount?: number | undefined;
}

function createId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

function stripTrailingSeparatorsForLstat(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (process.platform === "win32") {
    if (/^[A-Za-z]:[\\/]*$/.test(trimmed)) {
      return `${trimmed.slice(0, 2)}\\`;
    }
    if (/^\\\\[^\\]+\\[^\\]+[\\/]*$/.test(trimmed)) {
      return trimmed.replace(/[\\/]+$/, "");
    }
    return trimmed.replace(/[\\/]+$/, "") || trimmed;
  }
  return trimmed === "/" ? "/" : trimmed.replace(/\/+$/, "") || trimmed;
}

function normalizePathForCompare(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (process.platform === "win32" && /^[A-Za-z]:$/.test(trimmed)) {
    return `${trimmed.toLowerCase()}\\`;
  }
  const resolved = resolve(trimmed);
  if (process.platform === "win32") {
    const withoutExtendedPrefix = resolved.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
    const lower = withoutExtendedPrefix.toLowerCase();
    if (/^[a-z]:$/.test(lower)) return `${lower}\\`;
    if (/^[a-z]:\\$/.test(lower)) return lower;
    return lower.replace(/\\+$/, "");
  }
  return resolved === "/" ? "/" : resolved.replace(/\/+$/, "");
}

function isSameOrDescendant(parentNorm: string, candidateNorm: string): boolean {
  if (candidateNorm === parentNorm) return true;
  const separator = process.platform === "win32" ? "\\" : "/";
  const prefix = parentNorm.endsWith(separator) ? parentNorm : `${parentNorm}${separator}`;
  return candidateNorm.startsWith(prefix);
}

function isRootOrUncShare(rawOrResolved: string): boolean {
  const trimmed = rawOrResolved.trim();
  if (trimmed === "/") return true;
  if (process.platform === "win32") {
    if (/^[A-Za-z]:[\\/]*$/.test(trimmed)) return true;
    if (/^\\\\[^\\]+(?:\\[^\\]+)?[\\/]*$/.test(trimmed)) return true;
  }
  const normalized = normalizePathForCompare(trimmed);
  if (normalized === "/") return true;
  if (process.platform === "win32") {
    if (/^[a-z]:\\?$/.test(normalized)) return true;
    if (/^\\\\[^\\]+(?:\\[^\\]+)?$/.test(normalized)) return true;
    const rootNorm = normalizePathForCompare(parse(normalized).root);
    if (rootNorm === normalized) return true;
  } else {
    if (parse(normalized).root === normalized) return true;
  }
  return false;
}

function collectForbiddenSystemDirs(): string[] {
  const dirs: string[] = [];
  if (process.platform === "win32") {
    const sysDrive = (process.env.SystemDrive?.trim() || "C:").replace(/[\\/]+$/, "");
    const candidates = [
      process.env.SystemRoot,
      process.env.WINDIR,
      `${sysDrive}\\Windows`,
      process.env.ProgramFiles,
      `${sysDrive}\\Program Files`,
      process.env["ProgramFiles(x86)"],
      `${sysDrive}\\Program Files (x86)`,
      process.env.ProgramData,
      `${sysDrive}\\ProgramData`,
      process.env.APPDATA,
      process.env.LOCALAPPDATA,
    ];
    for (const candidate of candidates) {
      if (candidate?.trim()) {
        dirs.push(normalizePathForCompare(candidate.trim()));
      }
    }
  } else {
    for (const posixDir of POSIX_SYSTEM_DIRS) {
      dirs.push(normalizePathForCompare(posixDir));
    }
  }
  return [...new Set(dirs)];
}

/**
 * Validates that `rawRootPath` is an existing, non-symlink, non-junction directory outside OS
 * system directories, drive/UNC roots, sensitive dotfiles, and the user home root itself.
 */
export async function assertSafeScanRoot(rawRootPath: string): Promise<string> {
  const trimmed = rawRootPath.trim();
  if (!trimmed) {
    throw new KnowledgeError("INVALID_INPUT", "Scan root path is required.");
  }
  if (isRootOrUncShare(trimmed)) {
    throw new KnowledgeError("INVALID_INPUT", "Scanning a filesystem or network share root is not allowed.");
  }

  const lstatTarget = stripTrailingSeparatorsForLstat(trimmed);
  let targetStat: Awaited<ReturnType<typeof lstat>>;
  try {
    targetStat = await lstat(lstatTarget);
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
        ? error.code
        : "";
    if (code === "ENOENT" || code === "ENOTDIR") {
      throw new KnowledgeError("INVALID_INPUT", "Scan root path does not exist or is not a directory.");
    }
    throw new KnowledgeError("INVALID_INPUT", "Unable to inspect scan root directory.");
  }

  if (targetStat.isSymbolicLink()) {
    throw new KnowledgeError("INVALID_INPUT", "Scanning a symbolic link or directory junction root is not allowed.");
  }
  if (!targetStat.isDirectory()) {
    throw new KnowledgeError("INVALID_INPUT", "Scan root path must be a directory.");
  }

  let canonicalRoot: string;
  try {
    canonicalRoot = await realpath(lstatTarget);
  } catch {
    throw new KnowledgeError("INVALID_INPUT", "Unable to resolve canonical scan root path.");
  }

  const normalizedCanonical = normalizePathForCompare(canonicalRoot);
  if (isRootOrUncShare(canonicalRoot)) {
    throw new KnowledgeError("INVALID_INPUT", "Scanning a filesystem or network share root is not allowed.");
  }

  const homeNorm = normalizePathForCompare(homedir());
  if (normalizedCanonical === homeNorm) {
    throw new KnowledgeError(
      "INVALID_INPUT",
      "Scanning the user home root directory directly is not allowed; choose a specific project or document subfolder.",
    );
  }

  for (const sub of HOME_SENSITIVE_SUBDIRS) {
    const sensitiveNorm = normalizePathForCompare(join(homedir(), sub));
    if (isSameOrDescendant(sensitiveNorm, normalizedCanonical)) {
      throw new KnowledgeError("INVALID_INPUT", `Scanning sensitive directory (${sub}) is not allowed.`);
    }
  }

  // Test fixtures live in `os.tmpdir()` (which sits under `%LOCALAPPDATA%\Temp` on Windows and
  // `/private/var/folders` on macOS). Allow strict descendants of `os.tmpdir()` while blocking
  // `%LOCALAPPDATA%` / `/var` / `/private` and every other system subdirectory.
  const realTmp = await realpath(tmpdir()).catch(() => resolve(tmpdir()));
  const realTmpNorm = normalizePathForCompare(realTmp);
  const insideTmpSubdir = normalizedCanonical !== realTmpNorm && isSameOrDescendant(realTmpNorm, normalizedCanonical);

  const forbiddenSystemDirs = collectForbiddenSystemDirs();
  for (const forbiddenNorm of forbiddenSystemDirs) {
    if (isSameOrDescendant(forbiddenNorm, normalizedCanonical)) {
      const isTmpParentSystemDir =
        insideTmpSubdir &&
        ((process.platform === "win32" &&
          process.env.LOCALAPPDATA !== undefined &&
          forbiddenNorm === normalizePathForCompare(process.env.LOCALAPPDATA)) ||
          (process.platform !== "win32" && (forbiddenNorm === "/var" || forbiddenNorm === "/private")));
      if (!isTmpParentSystemDir) {
        throw new KnowledgeError(
          "INVALID_INPUT",
          "Scanning an operating system or application directory is not allowed.",
        );
      }
    }
  }

  return canonicalRoot;
}

export function estimateBuildCost(input: EstimateBuildCostInput): KbScanCostEstimate {
  const rawDirBytes = Math.max(0, Math.floor(input.rawDirBytes));
  const filteredBytes = Math.max(0, Math.floor(input.filteredBytes));
  const netNewDiskBytes = Math.max(0, Math.floor(input.netNewDiskBytes));
  const freeDiskBytes = Math.max(0, Math.floor(input.freeDiskBytes));
  const requiredWithMargin = Math.ceil(netNewDiskBytes * 1.5);
  const diskEnough = requiredWithMargin <= freeDiskBytes;
  const over1GbWarning = netNewDiskBytes > ONE_GIB_BYTES;

  let estimatedTokensMin = 0;
  let estimatedTokensMax = 0;
  let estimatedCostCnyRange: [number, number] = [0, 0];

  if (input.embeddingMode === "remote" && filteredBytes > 0) {
    estimatedTokensMin = Math.max(1, Math.round(filteredBytes * REMOTE_TOKENS_PER_BYTE_MIN));
    estimatedTokensMax = Math.max(estimatedTokensMin, Math.round(filteredBytes * REMOTE_TOKENS_PER_BYTE_MAX));
    const minCny = Number((estimatedTokensMin * REMOTE_CNY_PER_TOKEN_MIN).toFixed(4));
    const maxCny = Number((estimatedTokensMax * REMOTE_CNY_PER_TOKEN_MAX).toFixed(4));
    estimatedCostCnyRange = [minCny, Math.max(minCny, maxCny)];
  }

  const estimatedDurationSeconds =
    input.uniqueAdmittedCount === 0
      ? 0
      : Math.max(1, Math.ceil(input.uniqueAdmittedCount * 0.5 + filteredBytes / (2 * 1024 * 1024)));

  const warnings: string[] = [];
  if (!diskEnough) {
    warnings.push(
      `磁盘空间不足：净新增存储需要约 ${(requiredWithMargin / (1024 * 1024)).toFixed(1)} MiB（含 1.5x 安全余量），当前可用 ${(freeDiskBytes / (1024 * 1024)).toFixed(1)} MiB。`,
    );
  }
  if (over1GbWarning) {
    warnings.push("净新增知识库存储体积超过 1 GiB，建议先剔除无需入库的大文件或分批构建。");
  }
  if (input.truncated) {
    warnings.push(
      `扫描结果已达到单次上限（${KB_BUILDER_LIMITS.maxScanFiles} 个文件或 2 GiB），部分文件未纳入候选清单。`,
    );
  }
  if ((input.draftOrTempCount ?? 0) > 0) {
    warnings.push(`检测到 ${input.draftOrTempCount} 个草稿或副本类文件，建议在构建计划中核对是否排除。`);
  }

  return {
    rawDirBytes,
    filteredBytes,
    netNewDiskBytes,
    freeDiskBytes,
    diskEnough,
    over1GbWarning,
    estimatedTokensMin,
    estimatedTokensMax,
    estimatedCostCnyRange,
    estimatedDurationSeconds,
    warnings,
  };
}

function createEmptyExcludedSummary(): KbExcludedSummary {
  return {
    video: { count: 0, totalBytes: 0, samples: [] },
    archive: { count: 0, totalBytes: 0, samples: [] },
    image_ocr_off: { count: 0, totalBytes: 0, samples: [] },
    oversized: { count: 0, totalBytes: 0, samples: [] },
    unsupported: { count: 0, totalBytes: 0, samples: [] },
    symlink: { count: 0, totalBytes: 0, samples: [] },
    duplicate_hash: { count: 0, totalBytes: 0, samples: [] },
    blacklisted: { count: 0, totalBytes: 0, samples: [] },
    unreadable: { count: 0, totalBytes: 0, samples: [] },
    truncated_cap: { count: 0, totalBytes: 0, samples: [] },
  };
}

function buildWhitelist(ocrEnabled: boolean): KbScanWhitelist {
  return {
    document: [".docx"],
    spreadsheet: [".xlsx", ".xlsm", ".csv", ".tsv"],
    pdf: [".pdf"],
    markdown: [".md", ".markdown"],
    presentation: [".pptx"],
    text: [
      ".txt",
      ".rst",
      ".json",
      ".jsonl",
      ".yaml",
      ".yml",
      ".xml",
      ".html",
      ".htm",
      ".ts",
      ".tsx",
      ".js",
      ".jsx",
      ".py",
      ".rs",
      ".go",
      ".java",
      ".css",
      ".sql",
    ],
    image: ocrEnabled ? [...OCR_IMAGE_EXTENSIONS] : [],
    ocrEnabled,
  };
}

function compileIgnoreMatcher(patterns: readonly string[] | undefined): (relPosix: string, name: string) => boolean {
  if (!patterns || patterns.length === 0) {
    return () => false;
  }
  const matchers: Array<{ matchPath: boolean; re: RegExp }> = [];
  for (const rawPattern of patterns) {
    const normalized = rawPattern.trim().replace(/\\/g, "/").replace(/^\/+/, "");
    if (!normalized) continue;
    const matchPath = normalized.includes("/");
    let regexBody = "";
    for (let i = 0; i < normalized.length; i += 1) {
      const ch = normalized[i] ?? "";
      if (ch === "*") {
        let starCount = 1;
        while (normalized[i + 1] === "*") {
          starCount += 1;
          i += 1;
        }
        if (starCount > 1) {
          if (!regexBody.endsWith(".*")) {
            regexBody += ".*";
          }
        } else {
          regexBody += matchPath ? "[^/]*" : ".*";
        }
      } else if (ch === "?") {
        regexBody += matchPath ? "[^/]" : ".";
      } else if (/[.+^${}()|[\]\\]/.test(ch)) {
        regexBody += `\\${ch}`;
      } else {
        regexBody += ch;
      }
    }
    const flags = process.platform === "win32" ? "i" : "";
    matchers.push({ matchPath, re: new RegExp(`^${regexBody}$`, flags) });
  }

  return (relPosix: string, name: string) => {
    for (const matcher of matchers) {
      if (matcher.matchPath ? matcher.re.test(relPosix) : matcher.re.test(name)) {
        return true;
      }
    }
    return false;
  };
}

async function hashFileStreaming(filePath: string): Promise<string> {
  return new Promise((resolveHash, rejectHash) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => {
      hash.update(chunk);
    });
    stream.on("error", (err) => {
      rejectHash(err);
    });
    stream.on("end", () => {
      resolveHash(hash.digest("hex"));
    });
  });
}

async function readBoundedFilePrefix(
  filePath: string,
  maxBytes: number,
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const handle = await open(filePath, "r");
  try {
    const info = await handle.stat();
    const readLen = Math.min(info.size, maxBytes);
    const buffer = Buffer.alloc(readLen);
    let offset = 0;
    while (offset < readLen) {
      const { bytesRead } = await handle.read(buffer, offset, readLen - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return {
      bytes: new Uint8Array(buffer.subarray(0, offset)),
      truncated: info.size > maxBytes,
    };
  } finally {
    await handle.close();
  }
}

function toPosixRelative(rootDir: string, targetPath: string): string {
  return relative(rootDir, targetPath).split(sep).join("/").replace(/^\/+/, "");
}

function redactRelPath(relPosix: string): string {
  return redactTextForLlm(relPosix).text;
}

function sanitizeLeafForDisplay(name: string): string {
  return redactTextForLlm(name).text.slice(0, KNOWLEDGE_LIMITS.filename);
}

function parentFolderOfRelPath(relPosix: string): string {
  const idx = relPosix.lastIndexOf("/");
  return idx <= 0 ? "" : relPosix.slice(0, idx);
}

function isBlacklistedEntryName(name: string, isDir: boolean): boolean {
  if (name.startsWith(".") || name.startsWith("~$")) {
    return true;
  }
  if (isDir && BLACKLISTED_DIR_NAMES.has(name.toLowerCase())) {
    return true;
  }
  return false;
}

function extractTocAndRedact(
  pages: ReadonlyArray<{ pageNumber: number; text: string }>,
  redactedKinds: string[],
): { toc: KbSampleTocItem[]; tocRedactedCount: number } {
  const toc: KbSampleTocItem[] = [];
  let tocRedactedCount = 0;
  const pushKind = (kind: string) => {
    if (!redactedKinds.includes(kind)) {
      redactedKinds.push(kind);
    }
  };

  for (const page of pages) {
    if (toc.length >= KB_BUILDER_LIMITS.sampleTocMaxNodes) break;
    const lines = page.text.replace(/\r\n/g, "\n").split("\n");
    let inFence = false;
    for (const rawLine of lines) {
      if (toc.length >= KB_BUILDER_LIMITS.sampleTocMaxNodes) break;
      const trimmed = rawLine.trim();
      if (trimmed.startsWith("```")) {
        inFence = !inFence;
        continue;
      }
      if (inFence || !trimmed) continue;

      let level: number | null = null;
      let rawTitle: string | null = null;

      const mdMatch = MD_HEADING_RE.exec(trimmed);
      if (mdMatch?.[1] && mdMatch[2]) {
        level = Math.min(6, Math.max(1, mdMatch[1].length));
        rawTitle = mdMatch[2].trim();
      } else if (CLAUSE_HEADING_RE.test(trimmed) && trimmed.length <= 120) {
        level = /^第.+[编]/.test(trimmed)
          ? 1
          : /^第.+章/.test(trimmed)
            ? 2
            : /^第.+节|^[一二三四五六七八九十]+、/.test(trimmed)
              ? 3
              : 4;
        rawTitle = trimmed;
      }

      if (level !== null && rawTitle) {
        const redacted = redactTextForLlm(rawTitle);
        tocRedactedCount += redacted.redactedCount;
        for (const k of redacted.redactedKinds) pushKind(k);
        const boundedTitle = redacted.text.trim().slice(0, KNOWLEDGE_LIMITS.docTitle);
        if (boundedTitle) {
          toc.push({
            title: boundedTitle,
            level,
            ...(page.pageNumber > 0 ? { page: page.pageNumber } : {}),
          });
        }
      }
    }
  }

  return { toc, tocRedactedCount };
}

function buildRedactedExcerpt(
  fullText: string,
  filePrefixTruncated: boolean,
): { excerpt: string; truncated: boolean; redactedCount: number; redactedKinds: string[] } {
  const maxChars = KB_BUILDER_LIMITS.sampleExcerptChars;
  if (!fullText) {
    return { excerpt: "", truncated: filePrefixTruncated, redactedCount: 0, redactedKinds: [] };
  }

  // Extend slightly past `maxChars` up to the next whitespace so tokens like phone numbers or
  // API keys straddling the 600-char boundary are redacted whole rather than truncated mid-secret.
  let sliceEnd = Math.min(fullText.length, maxChars);
  if (fullText.length > maxChars) {
    const hardLookahead = Math.min(fullText.length, maxChars + 64);
    while (sliceEnd < hardLookahead && !/\s/.test(fullText[sliceEnd] ?? "")) {
      sliceEnd += 1;
    }
  }

  const windowText = fullText.slice(0, sliceEnd);
  const redacted = redactTextForLlm(windowText);
  const maxAllowed = maxChars * 4;
  const finalExcerpt = redacted.text.length > maxAllowed ? redacted.text.slice(0, maxAllowed) : redacted.text;
  const truncated = filePrefixTruncated || fullText.length > sliceEnd || redacted.text.length > maxAllowed;

  return {
    excerpt: finalExcerpt,
    truncated,
    redactedCount: redacted.redactedCount,
    redactedKinds: redacted.redactedKinds,
  };
}

function sanitizeSampleError(error: unknown, absPath: string): string {
  if (error instanceof KnowledgeError) {
    return redactTextForLlm(error.message).text.slice(0, KNOWLEDGE_LIMITS.errorMessage);
  }
  const code =
    typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : "";
  if (code) {
    return code === "ENOENT" ? "Failed to sample file (ENOENT: file not found)." : `Failed to sample file (${code}).`;
  }
  const raw = error instanceof Error ? error.message : String(error);
  const parentDir = dirname(absPath);
  const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const flags = process.platform === "win32" ? "gi" : "g";
  let cleaned = raw.replace(new RegExp(escapeRe(absPath), flags), "[file]");
  if (parentDir && parentDir.length > 3) {
    cleaned = cleaned.replace(new RegExp(escapeRe(parentDir), flags), "[dir]");
  }
  return redactTextForLlm(cleaned).text.slice(0, KNOWLEDGE_LIMITS.errorMessage) || "Failed to sample file.";
}

export class KbScanner {
  readonly #db: KbDatabase;
  readonly #blobsDir: string;
  readonly #dataDir: string;
  readonly #now: () => number;
  readonly #statfsFn: StatfsFn;
  readonly #pdfjsResourcesDir: string | undefined;
  readonly #sessionDisclosedRefs = new Map<string, Set<string>>();

  constructor(options: KbScannerOptions) {
    this.#db = options.db;
    this.#blobsDir = options.blobsDir;
    this.#dataDir = options.dataDir;
    this.#now = options.now ?? (() => Date.now());
    this.#statfsFn = options.statfsFn ?? ((p) => statfs(p));
    this.#pdfjsResourcesDir = options.pdfjsResourcesDir;
  }

  #pruneSessionDisclosedRefs(nowIso: string): void {
    for (const sid of this.#sessionDisclosedRefs.keys()) {
      if (this.#db.getScanSession(sid, nowIso) === null) {
        this.#sessionDisclosedRefs.delete(sid);
      }
    }
    while (this.#sessionDisclosedRefs.size > MAX_TRACKED_DISCLOSURE_SESSIONS) {
      const oldestKey = this.#sessionDisclosedRefs.keys().next().value;
      if (oldestKey === undefined) break;
      this.#sessionDisclosedRefs.delete(oldestKey);
    }
  }

  async scanSource(rawInput: KbScanSourceInput): Promise<KbScanResult> {
    let parsedInput: KbScanSourceInput;
    try {
      parsedInput = parseKbScanSourceInput(rawInput);
    } catch (error) {
      throw new KnowledgeError("INVALID_INPUT", error instanceof Error ? error.message : String(error));
    }

    const canonicalRoot = await assertSafeScanRoot(parsedInput.rootPath);
    const maxDepth = parsedInput.maxDepth ?? KB_BUILDER_LIMITS.maxScanDepth;
    const matchesIgnore = compileIgnoreMatcher(parsedInput.ignorePatterns);
    const settings = this.#db.getEngineSettings();
    const ocrEnabled = settings.ocrMode !== "off";
    const whitelist = buildWhitelist(ocrEnabled);
    const excludedSummary = createEmptyExcludedSummary();

    const recordExclusion = (
      category: KbExcludedCategory,
      relPosix: string,
      byteSize: number,
      detail?: string,
    ): void => {
      const group = excludedSummary[category];
      group.count += 1;
      group.totalBytes += Math.max(0, byteSize);
      if (group.samples.length < KB_BUILDER_LIMITS.maxExcludedSamples) {
        const redactedPath = redactRelPath(relPosix) || "(root)";
        group.samples.push({
          relativePath: redactedPath.slice(0, KNOWLEDGE_LIMITS.path),
          byteSize: Math.max(0, byteSize),
          ...(detail ? { detail: detail.slice(0, KNOWLEDGE_LIMITS.errorMessage) } : {}),
        });
      }
    };

    const scanSessionId = createId("scan");
    const nowMs = this.#now();
    const createdAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + KB_BUILDER_LIMITS.scanSessionTtlMs).toISOString();
    this.#db.purgeExpiredScanSessions(createdAt);
    this.#pruneSessionDisclosedRefs(createdAt);

    let totalCandidatesSeen = 0;
    let rawDirBytes = 0;
    let admittedCount = 0;
    let admittedBytes = 0;
    let dedupSavedBytes = 0;
    let draftOrTempCount = 0;
    let truncated = false;

    const admittedItems: KbScanItemSummary[] = [];
    const persistedItems: KbScanItemRecord[] = [];
    const seenHashToFirstFref = new Map<string, string>();
    const uniqueNewBlobs = new Map<string, { sha256: string; ext: string; byteSize: number }>();

    interface WalkDir {
      dirPath: string;
      depth: number;
    }

    const queue: WalkDir[] = [{ dirPath: canonicalRoot, depth: 0 }];

    const capReached = (): boolean =>
      admittedCount >= KB_BUILDER_LIMITS.maxScanFiles || admittedBytes >= KB_BUILDER_LIMITS.maxScanTotalBytes;

    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) continue;

      let entries: string[];
      try {
        entries = await readdir(current.dirPath);
      } catch {
        const relDir = toPosixRelative(canonicalRoot, current.dirPath) || ".";
        recordExclusion("unreadable", relDir, 0, "Failed to read directory.");
        continue;
      }

      entries.sort((a, b) => a.localeCompare(b));

      for (const name of entries) {
        const entryAbsPath = join(current.dirPath, name);
        const relPosix = toPosixRelative(canonicalRoot, entryAbsPath);

        let st: Awaited<ReturnType<typeof lstat>>;
        try {
          st = await lstat(entryAbsPath);
        } catch {
          totalCandidatesSeen += 1;
          recordExclusion("unreadable", relPosix, 0, "Failed to lstat entry.");
          continue;
        }

        if (st.isSymbolicLink()) {
          totalCandidatesSeen += 1;
          recordExclusion("symlink", relPosix, 0, "Symbolic links and junctions are excluded.");
          continue;
        }

        const isDir = st.isDirectory();
        if (isBlacklistedEntryName(name, isDir) || matchesIgnore(relPosix, name)) {
          totalCandidatesSeen += 1;
          const byteSize = st.isFile() ? st.size : 0;
          rawDirBytes += byteSize;
          recordExclusion("blacklisted", relPosix, byteSize, isDir ? "Excluded directory." : "Excluded entry.");
          continue;
        }

        if (isDir) {
          if (current.depth + 1 < maxDepth && !capReached()) {
            queue.push({ dirPath: entryAbsPath, depth: current.depth + 1 });
          }
          continue;
        }

        if (!st.isFile()) {
          totalCandidatesSeen += 1;
          recordExclusion("unsupported", relPosix, 0, "Not a regular file.");
          continue;
        }

        totalCandidatesSeen += 1;
        rawDirBytes += st.size;

        if (capReached()) {
          truncated = true;
          recordExclusion("truncated_cap", relPosix, st.size, "Scan admission cap reached.");
          continue;
        }

        const ext = extname(name).toLowerCase();
        if (VIDEO_EXTENSIONS.has(ext)) {
          recordExclusion("video", relPosix, st.size);
          continue;
        }
        if (ARCHIVE_EXTENSIONS.has(ext)) {
          recordExclusion("archive", relPosix, st.size);
          continue;
        }
        if (OCR_IMAGE_EXTENSIONS.has(ext) && !ocrEnabled) {
          recordExclusion("image_ocr_off", relPosix, st.size, "Vision OCR is disabled.");
          continue;
        }

        const isSupportedExt = SUPPORTED_NON_IMAGE_EXTENSIONS.has(ext) || (ocrEnabled && OCR_IMAGE_EXTENSIONS.has(ext));
        if (!isSupportedExt || st.size === 0) {
          recordExclusion(
            "unsupported",
            relPosix,
            st.size,
            st.size === 0 ? "Empty 0-byte file." : `Unsupported file extension: ${ext || "(none)"}`,
          );
          continue;
        }

        if (st.size > KB_BUILDER_LIMITS.maxSingleFileBytes) {
          recordExclusion(
            "oversized",
            relPosix,
            st.size,
            `Exceeds ${Math.round(KB_BUILDER_LIMITS.maxSingleFileBytes / (1024 * 1024))} MiB limit.`,
          );
          continue;
        }

        if (admittedBytes + st.size > KB_BUILDER_LIMITS.maxScanTotalBytes) {
          truncated = true;
          recordExclusion("truncated_cap", relPosix, st.size, "Total admitted scan bytes cap (2 GiB) exceeded.");
          continue;
        }

        let sha256: string;
        try {
          sha256 = await hashFileStreaming(entryAbsPath);
        } catch {
          recordExclusion("unreadable", relPosix, st.size, "Unable to read file for hashing.");
          continue;
        }

        const fileRefId = createId("fref");
        const existingFref = seenHashToFirstFref.get(sha256) ?? null;
        if (existingFref !== null) {
          dedupSavedBytes += st.size;
          recordExclusion("duplicate_hash", relPosix, st.size, `Duplicate of ${existingFref}`);
        } else {
          seenHashToFirstFref.set(sha256, fileRefId);
        }

        const blobRelPath = casRelPathFor(sha256, ext);
        if (!uniqueNewBlobs.has(blobRelPath)) {
          uniqueNewBlobs.set(blobRelPath, { sha256, ext, byteSize: st.size });
        }

        const isDraftOrTemp = DRAFT_OR_TEMP_FILENAME_RE.test(name);
        if (isDraftOrTemp) {
          draftOrTempCount += 1;
        }

        const redactedRel = redactRelPath(relPosix);
        const redactedFilename = sanitizeLeafForDisplay(name);
        const suggestedFolder = parentFolderOfRelPath(redactedRel).slice(0, KB_BUILDER_LIMITS.maxTargetPathChars);

        const summaryItem: KbScanItemSummary = {
          fileRefId,
          relativePath: redactedRel.slice(0, KNOWLEDGE_LIMITS.path),
          filename: redactedFilename,
          ext,
          byteSize: st.size,
          mtimeMs: Math.floor(st.mtimeMs),
          sha256,
          isDraftOrTemp,
          duplicateOfFileRefId: existingFref,
          suggestedFolder,
        };

        admittedItems.push(summaryItem);
        persistedItems.push({
          scanSessionId,
          fileRefId,
          absPath: entryAbsPath,
          relativePath: summaryItem.relativePath,
          filename: summaryItem.filename,
          ext,
          byteSize: st.size,
          mtimeMs: summaryItem.mtimeMs,
          sha256,
          status: "admitted",
          excludedReason: null,
          isDraftOrTemp,
          duplicateOfFileRefId: existingFref,
          suggestedFolder,
        });

        admittedCount += 1;
        admittedBytes += st.size;
      }
    }

    let netNewDiskBytes = 0;
    for (const [blobRelPath, meta] of uniqueNewBlobs) {
      const targetBlobPath = join(this.#blobsDir, blobRelPath);
      const existsOnDisk = await stat(targetBlobPath)
        .then((s) => s.isFile())
        .catch(() => false);
      if (!existsOnDisk) {
        netNewDiskBytes += meta.byteSize;
      }
    }

    await mkdir(this.#dataDir, { recursive: true });
    const fsStats = await this.#statfsFn(this.#dataDir);
    const freeDiskBytes = Math.max(0, Math.floor(Number(fsStats.bavail) * Number(fsStats.bsize)));
    const filteredBytes = Math.max(0, admittedBytes - dedupSavedBytes);

    const costEstimate = estimateBuildCost({
      rawDirBytes,
      filteredBytes,
      netNewDiskBytes,
      freeDiskBytes,
      uniqueAdmittedCount: uniqueNewBlobs.size,
      embeddingMode: settings.embeddingMode,
      truncated,
      draftOrTempCount,
    });

    const rawRootLabel = basename(canonicalRoot) || canonicalRoot;
    const rootLabel = redactTextForLlm(rawRootLabel).text.slice(0, KNOWLEDGE_LIMITS.docTitle) || "source";

    this.#db.saveScanSession({
      id: scanSessionId,
      roots: [canonicalRoot],
      excludedSummary,
      stats: {
        rootLabel,
        truncated,
        totalCandidatesSeen,
        admittedCount,
        admittedBytes,
        whitelist,
        costEstimate,
        dedupSavedBytes,
        draftOrTempCount,
      },
      items: persistedItems,
      createdAt,
      expiresAt,
    });

    return {
      scanSessionId,
      rootLabel,
      expiresAt,
      truncated,
      totalCandidatesSeen,
      admittedCount,
      admittedBytes,
      whitelist,
      items: admittedItems,
      excludedSummary,
      costEstimate,
      dedupSavedBytes,
      draftOrTempCount,
    };
  }

  async sampleScannedFiles(
    rawInput: KbSampleScannedFilesInput,
    options?: KbSampleSessionOptions,
  ): Promise<KbSampleScannedFilesResult> {
    let parsed: KbSampleScannedFilesInput;
    try {
      parsed = parseKbSampleScannedFilesInput(rawInput);
    } catch (error) {
      throw new KnowledgeError("INVALID_INPUT", error instanceof Error ? error.message : String(error));
    }

    const nowIso = new Date(this.#now()).toISOString();
    this.#pruneSessionDisclosedRefs(nowIso);
    const session = this.#db.getScanSession(parsed.scanSessionId, nowIso);
    if (!session) {
      throw new KnowledgeError("NOT_FOUND", `Scan session not found or expired: ${parsed.scanSessionId}`);
    }

    const sessionTracker = this.#sessionDisclosedRefs.get(parsed.scanSessionId) ?? new Set<string>();
    this.#sessionDisclosedRefs.set(parsed.scanSessionId, sessionTracker);

    const externalTracker = options?.disclosedFileRefs;
    const projectedRefs = new Set<string>(externalTracker ?? sessionTracker);
    for (const fref of parsed.fileRefIds) {
      projectedRefs.add(fref);
    }
    if (projectedRefs.size > KB_BUILDER_LIMITS.maxSampleFilesPerSession) {
      throw new KnowledgeError(
        "INVALID_INPUT",
        `Sampling cap exceeded: at most ${KB_BUILDER_LIMITS.maxSampleFilesPerSession} unique files may be sampled per session.`,
      );
    }

    const dbItems = this.#db.getScanItemsByFrefs(parsed.scanSessionId, parsed.fileRefIds);
    const byFref = new Map<string, KbScanItemRecord>();
    for (const item of dbItems) {
      byFref.set(item.fileRefId, item);
    }

    for (const fref of parsed.fileRefIds) {
      const found = byFref.get(fref);
      if (found?.status !== "admitted") {
        throw new KnowledgeError(
          "INVALID_INPUT",
          `File reference ${fref} is not an admitted item in scan session ${parsed.scanSessionId}.`,
        );
      }
    }

    const samples: KbSampleFileSnippet[] = [];
    let totalRedactedCount = 0;

    for (const fref of parsed.fileRefIds) {
      const item = byFref.get(fref);
      if (!item) continue;

      try {
        const snippet = await this.extractSnippetForItem(item);
        sessionTracker.add(fref);
        externalTracker?.add(fref);
        samples.push(snippet);
        totalRedactedCount += snippet.redactedCount;
      } catch (error) {
        samples.push({
          fileRefId: item.fileRefId,
          relativePath: item.relativePath,
          ext: item.ext,
          byteSize: item.byteSize,
          excerpt: "",
          toc: [],
          truncated: false,
          redactedCount: 0,
          redactedKinds: [],
          error: sanitizeSampleError(error, item.absPath),
        });
      }
    }

    const activeTracker = externalTracker ?? sessionTracker;
    const disclosedFileCount = activeTracker.size;
    const activeModelIsLocal = options?.activeModelIsLocal ?? false;
    const modelLabel = (options?.modelLabel ?? (activeModelIsLocal ? "local" : "unknown")).slice(
      0,
      KB_BUILDER_LIMITS.maxModelLabelChars,
    );
    const zeroExternalDisclosure = activeModelIsLocal || disclosedFileCount === 0;

    return {
      scanSessionId: parsed.scanSessionId,
      samples,
      totalRedactedCount,
      disclosedFileCount,
      zeroExternalDisclosure,
      modelLabel,
    };
  }

  private async extractSnippetForItem(item: KbScanItemRecord): Promise<KbSampleFileSnippet> {
    const ext = item.ext.toLowerCase();
    if (OCR_IMAGE_EXTENSIONS.has(ext)) {
      return {
        fileRefId: item.fileRefId,
        relativePath: item.relativePath,
        ext: item.ext,
        byteSize: item.byteSize,
        excerpt: "",
        toc: [],
        truncated: false,
        redactedCount: 0,
        redactedKinds: [],
      };
    }

    const st = await stat(item.absPath);
    if (!st.isFile()) {
      throw new KnowledgeError("INVALID_INPUT", "Target is not a regular file.");
    }
    if (st.size > KB_BUILDER_LIMITS.maxSingleFileBytes) {
      throw new KnowledgeError("FILE_TOO_LARGE", "Target exceeds single-file sampling limit.");
    }

    let pages: Array<{ pageNumber: number; text: string }> = [];
    let prefixTruncated = false;

    if (ext === ".pdf") {
      const bytes = new Uint8Array(await readFile(item.absPath));
      const parsed = await parsePdfBuffer(bytes, { pdfjsResourcesDir: this.#pdfjsResourcesDir });
      pages = parsed.pages;
    } else if (ext === ".docx") {
      const bytes = new Uint8Array(await readFile(item.absPath));
      pages = parseDocxBuffer(bytes).pages;
    } else if (ext === ".pptx") {
      const bytes = new Uint8Array(await readFile(item.absPath));
      pages = parsePptxBuffer(bytes).pages;
    } else if (ext === ".xlsx" || ext === ".xlsm") {
      const bytes = new Uint8Array(await readFile(item.absPath));
      pages = parseXlsxBuffer(bytes, { maxRowsPerSheet: 50, maxColsPerSheet: 30 }).pages;
    } else {
      const prefix = await readBoundedFilePrefix(item.absPath, TEXT_SAMPLE_PREFIX_BYTES);
      prefixTruncated = prefix.truncated;
      pages = parsePlainTextBuffer(prefix.bytes, item.ext || item.filename).pages;
    }

    const combinedText = pages
      .map((p) => p.text)
      .join("\n\n")
      .trim();
    const excerptRes = buildRedactedExcerpt(combinedText, prefixTruncated);
    const kinds = [...excerptRes.redactedKinds];
    const tocRes = extractTocAndRedact(pages, kinds);
    const redactedCount = excerptRes.redactedCount + tocRes.tocRedactedCount;

    return {
      fileRefId: item.fileRefId,
      relativePath: item.relativePath,
      ext: item.ext,
      byteSize: item.byteSize,
      excerpt: excerptRes.excerpt,
      toc: tocRes.toc,
      truncated: excerptRes.truncated,
      redactedCount,
      redactedKinds: kinds,
    };
  }
}
