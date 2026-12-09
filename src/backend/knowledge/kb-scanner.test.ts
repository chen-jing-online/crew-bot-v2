// @vitest-environment node

import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, truncate, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, parse } from "node:path";
import { KB_BUILDER_LIMITS } from "@crewbot/contracts/knowledge-builder";
import { zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { KnowledgeError, storeBufferToCas } from "./kb-cas";
import { KbDatabase } from "./kb-db";
import { assertSafeScanRoot, estimateBuildCost, KbScanner } from "./kb-scanner";

function assemblePdf(objects: string[]): Uint8Array {
  let out = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${obj}\n`;
  }
  const xrefOffset = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    out += `${String(offsets[i] ?? 0).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Uint8Array.from(Buffer.from(out, "latin1"));
}

function buildAsciiTextPdf(lineText: string): Uint8Array {
  const escaped = lineText.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const stream = `BT\n/F1 12 Tf\n1 0 0 1 50 720 Tm (${escaped}) Tj\nET`;
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>\nendobj",
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream\nendobj`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj",
  ];
  return assemblePdf(objects);
}

function buildSampleDocx(heading: string, body: string): Uint8Array {
  const enc = new TextEncoder();
  return zipSync({
    "word/styles.xml": enc.encode(
      `<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="Heading 1"/></w:style></w:styles>`,
    ),
    "word/document.xml": enc.encode(
      `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${heading}</w:t></w:r></w:p>
          <w:p><w:r><w:t>${body}</w:t></w:r></w:p>
        </w:body>
      </w:document>`,
    ),
  });
}

describe("KbScanner (Pass 1 privacy, hard boundaries, exclusions, caps, Pass 2 sampling, and cost precheck)", () => {
  const tempDirs: string[] = [];

  const makeTempDir = (prefix: string): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("Pass 1 scanSource returns metadata without absPath or file body/PII content", async () => {
    const dir = makeTempDir("crewbot-kb-scan-privacy-");
    const sourceDir = join(dir, "workspace-docs");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    mkdirSync(sourceDir, { recursive: true });

    const bodyMarker = "DISTINCTIVE_BODY_SECRET_987654";
    const idCard = "11010519900307881X";
    const mobile = "13800138000";
    const apiKey = "sk-privatetest1234567890";
    writeFileSync(
      join(sourceDir, "handbook.md"),
      `# Title\n${bodyMarker}\nID: ${idCard}\nPhone: ${mobile}\nKey: ${apiKey}\n`,
      "utf8",
    );
    writeFileSync(join(sourceDir, "13912345678_notes.txt"), "notes body", "utf8");

    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });

      const result = await scanner.scanSource({ rootPath: sourceDir });
      expect(result.admittedCount).toBe(2);
      expect(result.items).toHaveLength(2);

      for (const item of result.items) {
        expect(item.fileRefId).toMatch(KB_BUILDER_LIMITS.frefPattern);
        expect(item.sha256).toHaveLength(64);
        expect(item.byteSize).toBeGreaterThan(0);
        expect("absPath" in item).toBe(false);
        expect("absolutePath" in item).toBe(false);
      }

      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain("absPath");
      expect(serialized).not.toContain("absolutePath");
      expect(serialized).not.toContain(sourceDir);
      expect(serialized).not.toContain(bodyMarker);
      expect(serialized).not.toContain(idCard);
      expect(serialized).not.toContain(mobile);
      expect(serialized).not.toContain(apiKey);
      expect(serialized).not.toContain("13912345678");
      expect(serialized).toContain("[REDACTED_PHONE]_notes.txt");
      expect(result.whitelist.markdown).toContain(".md");
    } finally {
      db.close();
    }
  });

  it("enforces hard scan boundaries (drive roots, homedir, system dirs, symlink/junction roots) while allowing tmpdir subdirs", async () => {
    const dir = makeTempDir("crewbot-kb-scan-bounds-");
    const validSubdir = join(dir, "allowed-folder");
    mkdirSync(validSubdir, { recursive: true });

    const resolvedValid = await assertSafeScanRoot(validSubdir);
    expect(existsSync(resolvedValid)).toBe(true);

    const driveOrFsRoot = parse(tmpdir()).root;
    await expect(assertSafeScanRoot(driveOrFsRoot)).rejects.toBeInstanceOf(KnowledgeError);
    await expect(assertSafeScanRoot(homedir())).rejects.toBeInstanceOf(KnowledgeError);

    const systemDir = process.platform === "win32" ? `${process.env.SystemDrive ?? "C:"}\\Windows` : "/etc";
    await expect(assertSafeScanRoot(systemDir)).rejects.toBeInstanceOf(KnowledgeError);

    const junctionRoot = join(dir, "root-link");
    symlinkSync(validSubdir, junctionRoot, process.platform === "win32" ? "junction" : "dir");
    await expect(assertSafeScanRoot(junctionRoot)).rejects.toThrow(/symbolic link|junction/i);

    const regularFile = join(dir, "file.txt");
    writeFileSync(regularFile, "not a dir", "utf8");
    await expect(assertSafeScanRoot(regularFile)).rejects.toBeInstanceOf(KnowledgeError);
    await expect(assertSafeScanRoot(join(dir, "missing-dir"))).rejects.toBeInstanceOf(KnowledgeError);
  });

  it("applies blacklist, symlink loop protection, oversized/media/unsupported exclusions, OCR toggle, dedup, and draft flagging", async () => {
    const dir = makeTempDir("crewbot-kb-scan-rules-");
    const sourceDir = join(dir, "corpus");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");

    mkdirSync(join(sourceDir, ".git"), { recursive: true });
    mkdirSync(join(sourceDir, "node_modules", "pkg"), { recursive: true });
    mkdirSync(join(sourceDir, "sub"), { recursive: true });

    writeFileSync(join(sourceDir, ".git", "config"), "[core]\n", "utf8");
    writeFileSync(join(sourceDir, "node_modules", "pkg", "index.js"), "export const x = 1;", "utf8");
    writeFileSync(join(sourceDir, ".hidden.md"), "# hidden", "utf8");
    writeFileSync(join(sourceDir, "~$temp.docx"), "lockfile", "utf8");
    writeFileSync(join(sourceDir, "clip.mp4"), "video bytes", "utf8");
    writeFileSync(join(sourceDir, "bundle.zip"), "zip bytes", "utf8");
    writeFileSync(join(sourceDir, "photo.png"), "png bytes", "utf8");
    writeFileSync(join(sourceDir, "legacy.doc"), "binary doc", "utf8");
    writeFileSync(join(sourceDir, "empty.md"), "", "utf8");

    // > 50 MiB sparse file
    const oversizedPath = join(sourceDir, "oversized.pdf");
    await writeFile(oversizedPath, "");
    await truncate(oversizedPath, KB_BUILDER_LIMITS.maxSingleFileBytes + 1);

    // Duplicate + draft files
    const sharedBody = "# Company Onboarding Guide\nRead all sections carefully.\n";
    writeFileSync(join(sourceDir, "guide_v1.md"), sharedBody, "utf8");
    writeFileSync(join(sourceDir, "sub", "guide_draft.md"), sharedBody, "utf8");

    // Directory symlink/junction loop back to sourceDir
    symlinkSync(sourceDir, join(sourceDir, "loop-link"), process.platform === "win32" ? "junction" : "dir");

    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: 5_000_000, bsize: 4096 }),
      });

      const scanOff = await scanner.scanSource({ rootPath: sourceDir });
      expect(scanOff.excludedSummary.blacklisted.count).toBe(4);
      expect(scanOff.excludedSummary.symlink.count).toBe(1);
      expect(scanOff.excludedSummary.video.count).toBe(1);
      expect(scanOff.excludedSummary.archive.count).toBe(1);
      expect(scanOff.excludedSummary.image_ocr_off.count).toBe(1);
      expect(scanOff.excludedSummary.unsupported.count).toBe(2);
      expect(scanOff.excludedSummary.oversized.count).toBe(1);
      expect(scanOff.excludedSummary.duplicate_hash.count).toBe(1);
      expect(scanOff.admittedCount).toBe(2);
      expect(scanOff.draftOrTempCount).toBe(1);
      expect(scanOff.dedupSavedBytes).toBe(Buffer.byteLength(sharedBody, "utf8"));
      expect(scanOff.whitelist.ocrEnabled).toBe(false);

      const firstGuide = scanOff.items.find((item) => item.filename === "guide_v1.md");
      const draftGuide = scanOff.items.find((item) => item.filename === "guide_draft.md");
      expect(firstGuide?.duplicateOfFileRefId).toBeNull();
      expect(draftGuide?.duplicateOfFileRefId).toBe(firstGuide?.fileRefId);
      expect(draftGuide?.isDraftOrTemp).toBe(true);
      expect(draftGuide?.suggestedFolder).toBe("sub");

      // Enabling remote_vision OCR admits photo.png
      db.updateEngineSettings({ ocrMode: "remote_vision" });
      const scanOn = await scanner.scanSource({ rootPath: sourceDir });
      expect(scanOn.whitelist.ocrEnabled).toBe(true);
      expect(scanOn.whitelist.image).toContain(".png");
      expect(scanOn.excludedSummary.image_ocr_off.count).toBe(0);
      expect(scanOn.admittedCount).toBe(3);
      expect(scanOn.items.some((item) => item.filename === "photo.png")).toBe(true);
    } finally {
      db.close();
    }
  });

  it("truncates gracefully when maxScanFiles (5,000) is exceeded", async () => {
    const dir = makeTempDir("crewbot-kb-scan-cap-");
    const sourceDir = join(dir, "many-files");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    mkdirSync(sourceDir, { recursive: true });

    const totalFiles = KB_BUILDER_LIMITS.maxScanFiles + 4;
    const bucketCount = 50;
    const bucketDirs: string[] = [];
    for (let b = 0; b < bucketCount; b += 1) {
      const bucket = join(sourceDir, `b_${String(b).padStart(2, "0")}`);
      bucketDirs.push(bucket);
      await mkdir(bucket, { recursive: true });
    }

    const writeTasks: Array<Promise<void>> = [];
    for (let i = 0; i < totalFiles; i += 1) {
      const bucket = bucketDirs[i % bucketCount] ?? sourceDir;
      writeTasks.push(writeFile(join(bucket, `f_${String(i).padStart(4, "0")}.txt`), "x"));
      if (writeTasks.length >= 250) {
        await Promise.all(writeTasks.splice(0, writeTasks.length));
      }
    }
    if (writeTasks.length > 0) {
      await Promise.all(writeTasks);
    }

    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: 5_000_000, bsize: 4096 }),
      });

      const result = await scanner.scanSource({ rootPath: sourceDir });
      expect(result.truncated).toBe(true);
      expect(result.admittedCount).toBe(KB_BUILDER_LIMITS.maxScanFiles);
      expect(result.items).toHaveLength(KB_BUILDER_LIMITS.maxScanFiles);
      expect(result.excludedSummary.truncated_cap.count).toBe(4);
      expect(result.costEstimate.warnings.some((w) => w.includes("5000"))).toBe(true);
    } finally {
      db.close();
    }
  });

  it("Pass 2 sampleScannedFiles enforces 30/call & 60/session caps, extracts bounded excerpts + TOC, redacts PII, and tracks disclosure", async () => {
    const dir = makeTempDir("crewbot-kb-sample-");
    const sourceDir = join(dir, "sample-src");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    mkdirSync(sourceDir, { recursive: true });

    const idCard = "11010519900307881X";
    const mobile = "13800138000";
    const bankCard = "4111 1111 1111 1111";
    const apiKey = "sk-samplekey1234567890";

    const longBody = "A".repeat(750);
    writeFileSync(
      join(sourceDir, "01_policy.md"),
      `# 人员档案 11010519900307881X\n## 联系方式 13800138000\n身份证：${idCard}，手机：${mobile}，卡号：${bankCard}，密钥：${apiKey}\n${longBody}\n`,
      "utf8",
    );
    writeFileSync(
      join(sourceDir, "02_contract.docx"),
      buildSampleDocx(`合同负责人 ${mobile}`, `银行卡 ${bankCard}，密钥 ${apiKey}`),
    );
    writeFileSync(
      join(sourceDir, "03_brief.pdf"),
      buildAsciiTextPdf("Company Architecture Overview and Security Standards Document"),
    );

    // Create 58 more small files so total admitted = 61 (> 60 session cap)
    for (let i = 4; i <= 61; i += 1) {
      writeFileSync(join(sourceDir, `doc_${String(i).padStart(2, "0")}.txt`), `Item ${i}`, "utf8");
    }

    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: 5_000_000, bsize: 4096 }),
      });

      const scan = await scanner.scanSource({ rootPath: sourceDir });
      expect(scan.admittedCount).toBe(61);

      const mdItem = scan.items.find((i) => i.filename === "01_policy.md");
      const docxItem = scan.items.find((i) => i.filename === "02_contract.docx");
      const pdfItem = scan.items.find((i) => i.filename === "03_brief.pdf");
      expect(mdItem).toBeDefined();
      expect(docxItem).toBeDefined();
      expect(pdfItem).toBeDefined();

      // Reject > 30 files per call
      const thirtyOneIds = scan.items.slice(0, 31).map((i) => i.fileRefId);
      await expect(
        scanner.sampleScannedFiles({ scanSessionId: scan.scanSessionId, fileRefIds: thirtyOneIds }),
      ).rejects.toBeInstanceOf(KnowledgeError);

      // Sample first batch including MD, DOCX, PDF + 27 txt files (30 unique)
      const txtIds = scan.items.filter((i) => i.ext === ".txt").map((i) => i.fileRefId);
      const batch1Ids = [
        mdItem?.fileRefId ?? "",
        docxItem?.fileRefId ?? "",
        pdfItem?.fileRefId ?? "",
        ...txtIds.slice(0, 27),
      ];
      const batch1 = await scanner.sampleScannedFiles(
        { scanSessionId: scan.scanSessionId, fileRefIds: batch1Ids },
        { activeModelIsLocal: false, modelLabel: "remote-llm" },
      );

      expect(batch1.disclosedFileCount).toBe(30);
      expect(batch1.zeroExternalDisclosure).toBe(false);
      expect(batch1.modelLabel).toBe("remote-llm");
      expect(batch1.totalRedactedCount).toBeGreaterThan(0);

      const mdSample = batch1.samples.find((s) => s.fileRefId === mdItem?.fileRefId);
      expect(mdSample?.truncated).toBe(true);
      expect(mdSample?.excerpt.length).toBeLessThanOrEqual(KB_BUILDER_LIMITS.sampleExcerptChars + 64);
      expect(mdSample?.excerpt).toContain("[REDACTED_ID_CARD]");
      expect(mdSample?.excerpt).toContain("[REDACTED_PHONE]");
      expect(mdSample?.excerpt).toContain("[REDACTED_BANK_CARD]");
      expect(mdSample?.excerpt).not.toContain(apiKey);
      expect(mdSample?.toc[0]?.title).toContain("[REDACTED_ID_CARD]");
      expect(mdSample?.toc[1]?.title).toContain("[REDACTED_PHONE]");
      expect(JSON.stringify(mdSample)).not.toContain(idCard);
      expect(JSON.stringify(mdSample)).not.toContain(mobile);
      expect(JSON.stringify(mdSample)).not.toContain(bankCard);
      expect(JSON.stringify(mdSample)).not.toContain(apiKey);

      const docxSample = batch1.samples.find((s) => s.fileRefId === docxItem?.fileRefId);
      expect(docxSample?.toc[0]?.title).toContain("[REDACTED_PHONE]");
      expect(docxSample?.excerpt).toContain("[REDACTED_BANK_CARD]");
      expect(docxSample?.excerpt).not.toContain(apiKey);

      const pdfSample = batch1.samples.find((s) => s.fileRefId === pdfItem?.fileRefId);
      expect(pdfSample?.excerpt).toContain("Company Architecture Overview");

      // Sample second batch of 30 unique txt files -> total 60, local model -> zeroExternalDisclosure: true
      const batch2Ids = txtIds.slice(27, 57);
      const batch2 = await scanner.sampleScannedFiles(
        { scanSessionId: scan.scanSessionId, fileRefIds: batch2Ids },
        { activeModelIsLocal: true, modelLabel: "local-ollama" },
      );
      expect(batch2.disclosedFileCount).toBe(60);
      expect(batch2.zeroExternalDisclosure).toBe(true);

      // 61st unique file exceeds session cap (60)
      const sixtyFirstId = txtIds[57] ?? "";
      await expect(
        scanner.sampleScannedFiles({ scanSessionId: scan.scanSessionId, fileRefIds: [sixtyFirstId] }),
      ).rejects.toThrow(/Sampling cap exceeded/);
    } finally {
      db.close();
    }
  });

  it("computes CAS-deduplicated netNewDiskBytes, 1.5x diskEnough precheck, and over1GbWarning", async () => {
    const dir = makeTempDir("crewbot-kb-cost-");
    const sourceDir = join(dir, "cost-src");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    mkdirSync(sourceDir, { recursive: true });

    const cachedBytes = new TextEncoder().encode("Cached document content already stored in CAS.");
    const newBytes = new TextEncoder().encode("Fresh document content that needs new CAS disk storage.");
    await storeBufferToCas(blobsDir, cachedBytes, "cached.md");

    writeFileSync(join(sourceDir, "cached.md"), cachedBytes);
    writeFileSync(join(sourceDir, "new.md"), newBytes);

    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      let availBlocks = 1;
      const blockSize = 10; // free = 10 bytes (< netNewDiskBytes * 1.5)
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: availBlocks, bsize: blockSize }),
      });

      const lowSpaceScan = await scanner.scanSource({ rootPath: sourceDir });
      expect(lowSpaceScan.costEstimate.filteredBytes).toBe(cachedBytes.byteLength + newBytes.byteLength);
      expect(lowSpaceScan.costEstimate.netNewDiskBytes).toBe(newBytes.byteLength);
      expect(lowSpaceScan.costEstimate.freeDiskBytes).toBe(10);
      expect(lowSpaceScan.costEstimate.diskEnough).toBe(false);
      expect(lowSpaceScan.costEstimate.warnings.length).toBeGreaterThan(0);

      // Exact boundary: netNew * 1.5 <= freeDiskBytes
      const requiredBytes = Math.ceil(newBytes.byteLength * 1.5);
      availBlocks = Math.ceil(requiredBytes / blockSize);
      const ampleSpaceScan = await scanner.scanSource({ rootPath: sourceDir });
      expect(ampleSpaceScan.costEstimate.diskEnough).toBe(true);
      expect(ampleSpaceScan.costEstimate.over1GbWarning).toBe(false);

      // > 1 GiB net new disk warning
      const over1Gb = estimateBuildCost({
        rawDirBytes: 1024 ** 3 + 100,
        filteredBytes: 1024 ** 3 + 100,
        netNewDiskBytes: 1024 ** 3 + 1,
        freeDiskBytes: 10 * 1024 ** 3,
        uniqueAdmittedCount: 10,
        embeddingMode: "remote",
      });
      expect(over1Gb.over1GbWarning).toBe(true);
      expect(over1Gb.estimatedTokensMin).toBeGreaterThan(0);
      expect(over1Gb.estimatedCostCnyRange[1]).toBeGreaterThan(0);
      expect(over1Gb.warnings.some((w) => w.includes("1 GiB"))).toBe(true);
    } finally {
      db.close();
    }
  });

  it("blocks Windows drive roots (C:, C:\\, c:\\), junction parent escapes, and enforces exact 50 MiB boundary", async () => {
    const dir = makeTempDir("crewbot-kb-win-bounds-");
    const sourceDir = join(dir, "exact-bounds");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    mkdirSync(sourceDir, { recursive: true });

    if (process.platform === "win32") {
      for (const winRoot of ["C:", "C:\\", "c:\\", "c:"]) {
        await expect(assertSafeScanRoot(winRoot)).rejects.toBeInstanceOf(KnowledgeError);
      }

      const systemDir = `${process.env.SystemDrive ?? "C:"}\\Windows`;
      const juncToWin = join(dir, "junc-win");
      symlinkSync(systemDir, juncToWin, "junction");
      await expect(assertSafeScanRoot(join(juncToWin, "System32"))).rejects.toBeInstanceOf(KnowledgeError);

      const juncToHome = join(dir, "junc-home");
      symlinkSync(homedir(), juncToHome, "junction");
      await expect(assertSafeScanRoot(juncToHome)).rejects.toBeInstanceOf(KnowledgeError);
      const sshDir = join(homedir(), ".ssh");
      if (existsSync(sshDir)) {
        await expect(assertSafeScanRoot(join(juncToHome, ".ssh"))).rejects.toBeInstanceOf(KnowledgeError);
      }
    }

    const exact50Path = join(sourceDir, "exact_50mib.txt");
    await writeFile(exact50Path, "");
    await truncate(exact50Path, KB_BUILDER_LIMITS.maxSingleFileBytes);

    const over50Path = join(sourceDir, "over_50mib.txt");
    await writeFile(over50Path, "");
    await truncate(over50Path, KB_BUILDER_LIMITS.maxSingleFileBytes + 1);

    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: 5_000_000, bsize: 4096 }),
      });

      const scan = await scanner.scanSource({ rootPath: sourceDir });
      expect(scan.admittedCount).toBe(1);
      expect(scan.items[0]?.filename).toBe("exact_50mib.txt");
      expect(scan.excludedSummary.oversized.count).toBe(1);
      expect(scan.excludedSummary.oversized.samples[0]?.relativePath).toBe("over_50mib.txt");
    } finally {
      db.close();
    }
  });

  it("sampleScannedFiles redacts absPath from failure errors and does not increment disclosedFileCount on failed files or duplicates", async () => {
    const dir = makeTempDir("crewbot-kb-sample-fail-");
    const sourceDir = join(dir, "src");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    mkdirSync(sourceDir, { recursive: true });

    const validPath = join(sourceDir, "valid.md");
    const vanishedPath = join(sourceDir, "vanished.md");
    writeFileSync(validPath, "# Valid\nBody content.", "utf8");
    writeFileSync(vanishedPath, "# Vanished\nWill disappear.", "utf8");

    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: 5_000_000, bsize: 4096 }),
      });

      const scan = await scanner.scanSource({ rootPath: sourceDir });
      const validItem = scan.items.find((i) => i.filename === "valid.md");
      const vanishedItem = scan.items.find((i) => i.filename === "vanished.md");
      expect(validItem).toBeDefined();
      expect(vanishedItem).toBeDefined();

      // Remove file before Pass 2 sampling
      unlinkSync(vanishedPath);

      const failedOnly = await scanner.sampleScannedFiles(
        { scanSessionId: scan.scanSessionId, fileRefIds: [vanishedItem?.fileRefId ?? ""] },
        { activeModelIsLocal: false, modelLabel: "cloud" },
      );

      expect(failedOnly.samples).toHaveLength(1);
      expect(failedOnly.samples[0]?.error).toBeDefined();
      expect(failedOnly.samples[0]?.error).not.toContain(sourceDir);
      expect(failedOnly.samples[0]?.error).not.toContain(vanishedPath);
      expect(failedOnly.disclosedFileCount).toBe(0);
      expect(failedOnly.zeroExternalDisclosure).toBe(true);

      // Duplicate fileRefId in one call and across calls counts once
      const dupBatch = await scanner.sampleScannedFiles(
        {
          scanSessionId: scan.scanSessionId,
          fileRefIds: [validItem?.fileRefId ?? "", validItem?.fileRefId ?? ""],
        },
        { activeModelIsLocal: false, modelLabel: "cloud" },
      );
      expect(dupBatch.disclosedFileCount).toBe(1);
      expect(dupBatch.zeroExternalDisclosure).toBe(false);
    } finally {
      db.close();
    }
  });
});
