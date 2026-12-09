// @vitest-environment node

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OnnxRuntimeStatus } from "@crewbot/contracts/knowledge";
import { afterEach, describe, expect, it } from "vitest";
import { KbDatabase } from "./kb-db";
import { inspectKnowledgeEnvironment } from "./kb-environment";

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

function buildTextRichPdf(): Uint8Array {
  const line = "This searchable PDF page contains more than forty non-whitespace characters for verification.";
  const stream = `BT\n/F1 12 Tf\n1 0 0 1 50 720 Tm (${line}) Tj\nET`;
  return assemblePdf([
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>\nendobj",
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream\nendobj`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj",
  ]);
}

function buildImageOnlyPdf(): Uint8Array {
  const stream = "q 100 0 0 100 100 500 cm BI /W 1 /H 1 /CS /G /BPC 8 ID \x80 EI Q";
  return assemblePdf([
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >>\nendobj",
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream\nendobj`,
  ]);
}

function makeOnnxStatus(overrides: Partial<OnnxRuntimeStatus>): OnnxRuntimeStatus {
  return {
    runtimeInstalled: false,
    runtimeVersion: null,
    activeModelId: "BAAI/bge-small-zh-v1.5",
    downloadedModelIds: [],
    downloadingModelId: null,
    presets: [],
    ...overrides,
  };
}

describe("inspectKnowledgeEnvironment", () => {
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

  it("falls back cleanly to off/off/off when neither cloud endpoints nor ONNX are configured", async () => {
    const db = new KbDatabase(":memory:");
    try {
      const report = await inspectKnowledgeEnvironment({ db });
      expect(report.cloudEmbeddingConfigured).toBe(false);
      expect(report.cloudRerankConfigured).toBe(false);
      expect(report.cloudVisionOcrConfigured).toBe(false);
      expect(report.localOnnxAvailable).toBe(false);
      expect(report.installedOnnxModels).toEqual([]);
      expect(report.scannedPageRatio).toBeNull();
      expect(report.recommendedEmbeddingMode).toBe("off");
      expect(report.recommendedOcrMode).toBe("off");
      expect(report.recommendedRerankMode).toBe("off");
      expect(report.reasons.length).toBeGreaterThan(0);
    } finally {
      db.close();
    }
  });

  it("recommends local_onnx when ONNX runtime and model weights are ready, and falls back to off when runtime is missing", async () => {
    const db = new KbDatabase(":memory:");
    try {
      const readyReport = await inspectKnowledgeEnvironment({
        db,
        activeModelIsLocal: true,
        onnxManager: {
          getStatus: () =>
            makeOnnxStatus({
              runtimeInstalled: true,
              runtimeVersion: "1.21.0",
              downloadedModelIds: ["BAAI/bge-small-zh-v1.5"],
            }),
        },
      });
      expect(readyReport.localOnnxAvailable).toBe(true);
      expect(readyReport.activeModelIsLocal).toBe(true);
      expect(readyReport.installedOnnxModels).toEqual(["BAAI/bge-small-zh-v1.5"]);
      expect(readyReport.recommendedEmbeddingMode).toBe("local_onnx");

      const noRuntimeReport = await inspectKnowledgeEnvironment({
        db,
        onnxManager: {
          getStatus: () =>
            makeOnnxStatus({
              runtimeInstalled: false,
              downloadedModelIds: ["BAAI/bge-small-zh-v1.5"],
            }),
        },
      });
      expect(noRuntimeReport.localOnnxAvailable).toBe(false);
      expect(noRuntimeReport.recommendedEmbeddingMode).toBe("off");
      expect(noRuntimeReport.reasons.some((r) => r.includes("ONNX WASM runtime"))).toBe(true);
    } finally {
      db.close();
    }
  });

  it("recommends remote / remote_vision when cloud endpoints are configured and never exposes API keys", async () => {
    const db = new KbDatabase(":memory:");
    try {
      const embedKey = "sk-secret-embed-key-999999";
      const rerankKey = "sk-secret-rerank-key-888888";
      const ocrKey = "sk-secret-ocr-key-777777";

      db.updateEngineSettings({
        remoteEmbeddingBaseUrl: "https://api.example.com/v1",
        remoteEmbeddingModel: "text-embedding-3-small",
        remoteEmbeddingApiKey: embedKey,
        rerankBaseUrl: "https://api.example.com/v1",
        rerankModel: "bge-reranker-v2-m3",
        rerankApiKey: rerankKey,
        ocrMode: "remote_vision",
        ocrBaseUrl: "https://api.example.com/v1",
        ocrModel: "qwen-vl-ocr",
        ocrApiKey: ocrKey,
      });

      const report = await inspectKnowledgeEnvironment({ db });
      expect(report.cloudEmbeddingConfigured).toBe(true);
      expect(report.cloudRerankConfigured).toBe(true);
      expect(report.cloudVisionOcrConfigured).toBe(true);
      expect(report.recommendedEmbeddingMode).toBe("remote");
      expect(report.recommendedRerankMode).toBe("remote");
      expect(report.recommendedOcrMode).toBe("remote_vision");

      const serialized = JSON.stringify(report);
      expect(serialized).not.toContain(embedKey);
      expect(serialized).not.toContain(rerankKey);
      expect(serialized).not.toContain(ocrKey);
    } finally {
      db.close();
    }
  });

  it("probes scanned-page ratio on text-rich vs image-only PDFs and emits OCR warnings or recommendations", async () => {
    const dir = makeTempDir("crewbot-kb-env-pdf-");
    const textPdfPath = join(dir, "text-rich.pdf");
    const scannedPdfPath = join(dir, "scanned-only.pdf");
    writeFileSync(textPdfPath, buildTextRichPdf());
    writeFileSync(scannedPdfPath, buildImageOnlyPdf());

    const db = new KbDatabase(":memory:");
    try {
      // 1. Text-rich PDF -> scannedPageRatio === 0, OCR off
      const textReport = await inspectKnowledgeEnvironment({
        db,
        samplePdfPaths: [textPdfPath],
      });
      expect(textReport.scannedPageRatio).toBe(0);
      expect(textReport.recommendedOcrMode).toBe("off");
      expect(textReport.reasons.some((r) => r.includes("embedded text layer"))).toBe(true);

      // 2. Scanned image-only PDF with cloud vision OFF -> scannedPageRatio === 1 + Warning in reasons
      const scannedNoCloud = await inspectKnowledgeEnvironment({
        db,
        samplePdfPaths: [scannedPdfPath],
      });
      expect(scannedNoCloud.scannedPageRatio).toBe(1);
      expect(scannedNoCloud.recommendedOcrMode).toBe("off");
      expect(scannedNoCloud.reasons.some((r) => r.includes("Warning:") && r.includes("Vision OCR"))).toBe(true);

      // 3. Scanned image-only PDF with cloud vision ON -> recommends remote_vision
      db.updateEngineSettings({
        ocrBaseUrl: "https://vision.example.com/v1",
        ocrModel: "vision-ocr-1",
        ocrApiKey: "sk-vision-secret-123456",
      });
      const scannedWithCloud = await inspectKnowledgeEnvironment({
        db,
        samplePdfPaths: [scannedPdfPath],
      });
      expect(scannedWithCloud.scannedPageRatio).toBe(1);
      expect(scannedWithCloud.recommendedOcrMode).toBe("remote_vision");
      expect(JSON.stringify(scannedWithCloud)).not.toContain("sk-vision-secret-123456");
    } finally {
      db.close();
    }
  });
});
