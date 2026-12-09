// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { storeBufferToCas } from "./kb-cas";
import { KbDatabase } from "./kb-db";
import { KbIndexer } from "./kb-indexer";
import { isOcrNoImageRefusal, type OcrFetchFn, runRemoteVisionOcr } from "./kb-ocr";
import { extractPdfPagesAsPng } from "./kb-parser-pdf";

function assembleTestPdf(objects: string[]): Uint8Array {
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

function buildScannedXObjectPdf(): Uint8Array {
  // 4x4 DeviceRGB XObject image (48 raw bytes)
  const rgbBytes = Buffer.alloc(4 * 4 * 3, 0xcc).toString("latin1");
  const pageStream = "q 200 0 0 200 100 500 cm /Im0 Do Q";
  return assembleTestPdf([
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>\nendobj",
    `4 0 obj\n<< /Length ${Buffer.byteLength(pageStream, "latin1")} >>\nstream\n${pageStream}\nendstream\nendobj`,
    `5 0 obj\n<< /Type /XObject /Subtype /Image /Width 4 /Height 4 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${rgbBytes.length} >>\nstream\n${rgbBytes}\nendstream\nendobj`,
  ]);
}

function buildScannedInlineImagePdf(): Uint8Array {
  const stream = "q 100 0 0 100 100 500 cm BI /W 2 /H 2 /CS /G /BPC 8 ID \x10\x40\x80\xff EI Q";
  return assembleTestPdf([
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >>\nendobj",
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream\nendobj`,
  ]);
}

describe("kb-ocr Vision OCR and anti-refusal guardrails", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("detects short English and Chinese no-image refusals without false-positiving on long real pages", () => {
    const refusals = [
      "No image was attached. Please upload an image.",
      "I cannot see the image you are referring to.",
      "As an AI, I am unable to view images.",
      "未看到图片，请重新上传附件。",
      "抱歉，我没有收到任何图像文件，请提供图片。",
      "作为AI，我无法识别该图片的文字内容。",
    ];
    for (const sample of refusals) {
      expect(isOcrNoImageRefusal(sample)).toBe(true);
    }

    const legitimateLongPage = `${"系统使用说明：用户在提交报销申请时，请上传图片或清晰发票照片以便财务复核。".repeat(12)}`;
    expect(legitimateLongPage.length).toBeGreaterThan(400);
    expect(isOcrNoImageRefusal(legitimateLongPage)).toBe(false);

    expect(isOcrNoImageRefusal("合同编号：HT-2026-001\n甲方：星河科技有限公司")).toBe(false);
  });

  it("discards refusal output from remote vision OCR and prevents index pollution in KbIndexer", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crewbot-kb-ocr-"));
    tempDirs.push(dir);
    const blobsDir = join(dir, "blobs");
    const db = new KbDatabase(join(dir, "kb.db"));

    try {
      db.updateEngineSettings({
        ocrMode: "remote_vision",
        ocrBaseUrl: "https://vision.example.invalid/v1",
        ocrApiKey: "test-key",
        ocrModel: "qwen-vl-ocr",
      });

      const fakePng = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const refusalFetch: OcrFetchFn = async () => ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            choices: [{ message: { content: "未检测到图片，请上传清晰的扫描件。" } }],
          }),
      });

      const directRefusal = await runRemoteVisionOcr({
        imageBytes: fakePng,
        mimeType: "image/png",
        config: {
          mode: "remote_vision",
          baseUrl: "https://vision.example.invalid/v1",
          apiKey: "test-key",
          model: "qwen-vl-ocr",
        },
        fetchFn: refusalFetch,
      });
      expect(directRefusal.rejectedAsRefusal).toBe(true);
      expect(directRefusal.text).toBe("");
      expect(directRefusal.warning).not.toBeNull();

      const kb = db.createBase({ name: "发票OCR库" });
      const stored = await storeBufferToCas(blobsDir, fakePng, "invoice.png");
      const doc = db.createDocumentRecord({
        kbId: kb.id,
        path: "invoice.png",
        sourceKind: "upload",
        blobRelPath: stored.blobRelPath,
        mimeType: "image/png",
        byteSize: stored.byteSize,
        contentHash: stored.contentHash,
      });

      const warnings: string[] = [];
      const refusalIndexer = new KbIndexer({
        db,
        blobsDir,
        ocrFetchFn: refusalFetch,
        onOcrWarning: (_docId, warning) => warnings.push(warning),
      });
      const refusedDoc = await refusalIndexer.enqueueDocument(doc.id);
      expect(refusedDoc.status).toBe("no_text_layer");
      expect(refusedDoc.chunkCount).toBe(0);
      expect(warnings.length).toBe(1);

      // Now retry with a valid vision OCR transcription -> indexes to ready!
      const validFetch: OcrFetchFn = async (_url, init) => {
        expect(init.body).toContain("data:image/png;base64,");
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              choices: [{ message: { content: "# 增值税电子发票\n金额合计：人民币 3,280.00 元" } }],
            }),
        };
      };
      const okIndexer = new KbIndexer({ db, blobsDir, ocrFetchFn: validFetch });
      const readyDoc = await okIndexer.rebuildDocument(doc.id);
      expect(readyDoc.status).toBe("ready");
      expect(readyDoc.chunkCount).toBe(1);
      const chunks = db.listDocumentChunks(doc.id);
      expect(chunks[0]?.content).toContain("3,280.00");
    } finally {
      db.close();
    }
  });

  it("extracts scanned PDF pages as PNG via pure-JS pdfjs extractor and completes remote_vision OCR end-to-end", async () => {
    const xobjPdf = buildScannedXObjectPdf();
    const inlinePdf = buildScannedInlineImagePdf();

    const extractedXObj = await extractPdfPagesAsPng(xobjPdf, [1]);
    expect(extractedXObj.length).toBe(1);
    expect(extractedXObj[0]?.pageNumber).toBe(1);
    expect(Array.from(extractedXObj[0]?.pngBytes.subarray(0, 8) ?? [])).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);

    const extractedInline = await extractPdfPagesAsPng(inlinePdf, [1]);
    expect(extractedInline.length).toBe(1);
    expect(Array.from(extractedInline[0]?.pngBytes.subarray(0, 8) ?? [])).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);

    const dir = mkdtempSync(join(tmpdir(), "crewbot-kb-pdf-ocr-"));
    tempDirs.push(dir);
    const blobsDir = join(dir, "blobs");
    const db = new KbDatabase(join(dir, "kb.db"));

    try {
      db.updateEngineSettings({
        ocrMode: "remote_vision",
        ocrBaseUrl: "https://vision.example.invalid/v1",
        ocrApiKey: "test-key",
        ocrModel: "qwen-vl-ocr",
      });

      const kb = db.createBase({ name: "扫描PDF视觉OCR库" });
      const stored = await storeBufferToCas(blobsDir, xobjPdf, "scanned-contract.pdf");
      const doc = db.createDocumentRecord({
        kbId: kb.id,
        path: "scanned-contract.pdf",
        sourceKind: "upload",
        blobRelPath: stored.blobRelPath,
        mimeType: "application/pdf",
        byteSize: stored.byteSize,
        contentHash: stored.contentHash,
      });

      // Step 1: Vision model returns refusal -> discarded, zero chunks, no_text_layer (default pure-JS renderer used!)
      const refusalWarnings: string[] = [];
      let sawValidPngDataUrl = false;
      const refusalFetch: OcrFetchFn = async (_url, init) => {
        const match = /data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(init.body);
        if (match?.[1]) {
          const decoded = Buffer.from(match[1], "base64");
          sawValidPngDataUrl =
            decoded.length > 24 &&
            decoded[0] === 0x89 &&
            decoded[1] === 0x50 &&
            decoded[2] === 0x4e &&
            decoded[3] === 0x47;
        }
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              choices: [{ message: { content: "I cannot see any image attached." } }],
            }),
        };
      };
      const refusalIndexer = new KbIndexer({
        db,
        blobsDir,
        ocrFetchFn: refusalFetch,
        onOcrWarning: (_docId, warning) => refusalWarnings.push(warning),
      });
      const refused = await refusalIndexer.enqueueDocument(doc.id);
      expect(sawValidPngDataUrl).toBe(true);
      expect(refused.status).toBe("no_text_layer");
      expect(refused.chunkCount).toBe(0);
      expect(refusalWarnings.length).toBe(1);

      // Step 2: Vision model returns valid transcription -> doc becomes ready with pageStart=1, pageEnd=1!
      const okFetch: OcrFetchFn = async (_url, init) => {
        expect(init.body).toContain("data:image/png;base64,");
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              choices: [{ message: { content: "# 采购框架协议\n第二条 付款周期为验收合格后三十日内。" } }],
            }),
        };
      };
      const okIndexer = new KbIndexer({ db, blobsDir, ocrFetchFn: okFetch });
      const ready = await okIndexer.rebuildDocument(doc.id);
      expect(ready.status).toBe("ready");
      expect(ready.noTextPages).toBe(0);
      expect(ready.chunkCount).toBeGreaterThanOrEqual(1);
      const chunks = db.listDocumentChunks(doc.id);
      expect(chunks.length).toBeGreaterThanOrEqual(1);
      expect(chunks.every((c) => c.pageStart === 1 && c.pageEnd === 1)).toBe(true);
      expect(chunks.map((c) => c.content).join("\n")).toContain("付款周期为验收合格后三十日内");
    } finally {
      db.close();
    }
  });
});
