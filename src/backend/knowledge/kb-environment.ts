import { readFile } from "node:fs/promises";
import type { KnowledgeEmbeddingMode, KnowledgeOcrMode, KnowledgeRerankMode } from "@crewbot/contracts/knowledge";
import type { KbEnvironmentReport } from "@crewbot/contracts/knowledge-builder";
import type { KbDatabase } from "./kb-db";
import type { KbOnnxManager } from "./kb-onnx";
import { type PdfParseResult, parsePdfBuffer } from "./kb-parser-pdf";

const MAX_PROBE_PDFS = 5;
const SCANNED_PAGE_MIN_NON_WS_CHARS = 40;
const HIGH_SCANNED_RATIO_THRESHOLD = 0.3;
const MAX_REASONS = 64;
const MAX_REASON_CHARS = 512;

export interface InspectKnowledgeEnvironmentDeps {
  db: KbDatabase;
  onnxManager?: Pick<KbOnnxManager, "getStatus"> | undefined;
  activeModelIsLocal?: boolean | undefined;
  scanSessionId?: string | undefined;
  samplePdfPaths?: readonly string[] | undefined;
  pdfjsResourcesDir?: string | undefined;
  parsePdfFn?: ((bytes: Uint8Array) => Promise<PdfParseResult>) | undefined;
}

function isLoopbackHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

function isRemoteEndpointConfigured(baseUrl: string, model: string, hasApiKey: boolean): boolean {
  const cleanUrl = baseUrl.trim();
  const cleanModel = model.trim();
  if (!cleanUrl || !cleanModel) return false;
  return hasApiKey || isLoopbackHttpUrl(cleanUrl);
}

function pushReason(reasons: string[], text: string): void {
  if (reasons.length >= MAX_REASONS) return;
  const trimmed = text.trim();
  if (!trimmed) return;
  reasons.push(trimmed.slice(0, MAX_REASON_CHARS));
}

function countNonWhitespaceChars(text: string) {
  return text.replace(/\s+/g, "").length;
}

async function probeScannedPageRatio(
  pdfPaths: readonly string[],
  parsePdf: (bytes: Uint8Array) => Promise<PdfParseResult>,
): Promise<{ ratio: number | null; probedFiles: number; totalPages: number; scannedPages: number }> {
  if (pdfPaths.length === 0) {
    return { ratio: null, probedFiles: 0, totalPages: 0, scannedPages: 0 };
  }

  let probedFiles = 0;
  let totalPages = 0;
  let scannedPages = 0;

  for (const pdfPath of pdfPaths.slice(0, MAX_PROBE_PDFS)) {
    try {
      const raw = await readFile(pdfPath);
      const parsed = await parsePdf(new Uint8Array(raw));
      if (parsed.totalPages <= 0) continue;

      probedFiles += 1;
      const pageTextMap = new Map<number, string>();
      for (const page of parsed.pages) {
        pageTextMap.set(page.pageNumber, page.text);
      }

      for (let pageNum = 1; pageNum <= parsed.totalPages; pageNum += 1) {
        const text = pageTextMap.get(pageNum) ?? "";
        if (countNonWhitespaceChars(text) < SCANNED_PAGE_MIN_NON_WS_CHARS) {
          scannedPages += 1;
        }
      }
      totalPages += parsed.totalPages;
    } catch {
      // Skip unreadable or malformed PDFs without failing environment inspection.
    }
  }

  if (totalPages === 0) {
    return { ratio: null, probedFiles, totalPages: 0, scannedPages: 0 };
  }
  return {
    ratio: Number((scannedPages / totalPages).toFixed(4)),
    probedFiles,
    totalPages,
    scannedPages,
  };
}

/**
 * Inspects configured cloud/local knowledge engine capabilities and optionally samples up to 5 PDFs
 * from a scan session (or explicit paths) to estimate the scanned-page ratio and recommend modes.
 */
export async function inspectKnowledgeEnvironment(deps: InspectKnowledgeEnvironmentDeps): Promise<KbEnvironmentReport> {
  const settings = deps.db.getEngineSettings();
  const activeModelIsLocal = deps.activeModelIsLocal ?? false;

  const cloudEmbeddingConfigured = isRemoteEndpointConfigured(
    settings.remoteEmbeddingBaseUrl,
    settings.remoteEmbeddingModel,
    settings.hasRemoteEmbeddingApiKey,
  );
  const cloudRerankConfigured = isRemoteEndpointConfigured(
    settings.rerankBaseUrl,
    settings.rerankModel,
    settings.hasRerankApiKey,
  );
  const cloudVisionOcrConfigured = isRemoteEndpointConfigured(
    settings.ocrBaseUrl,
    settings.ocrModel,
    settings.hasOcrApiKey,
  );

  const onnxStatus = deps.onnxManager ? deps.onnxManager.getStatus(settings.localOnnxModelId) : null;
  const installedOnnxModels = onnxStatus ? [...onnxStatus.downloadedModelIds] : [];
  const localOnnxAvailable = Boolean(onnxStatus?.runtimeInstalled && installedOnnxModels.length > 0);

  const reasons: string[] = [];

  if (activeModelIsLocal) {
    pushReason(reasons, "Active builder LLM runs locally; sampled snippets stay on this machine.");
  } else {
    pushReason(
      reasons,
      "Active builder LLM is a remote model; Pass 2 sampling applies local PII redaction before sending excerpts.",
    );
  }

  let recommendedEmbeddingMode: KnowledgeEmbeddingMode;
  if (settings.embeddingMode === "local_onnx" && localOnnxAvailable) {
    recommendedEmbeddingMode = "local_onnx";
    pushReason(reasons, `Local ONNX embedding is ready (${installedOnnxModels.join(", ")}).`);
  } else if (cloudEmbeddingConfigured) {
    recommendedEmbeddingMode = "remote";
    pushReason(reasons, `Cloud embedding endpoint is configured (${settings.remoteEmbeddingModel.trim()}).`);
  } else if (localOnnxAvailable) {
    recommendedEmbeddingMode = "local_onnx";
    pushReason(reasons, `Using local ONNX embedding (${installedOnnxModels.join(", ")}).`);
  } else {
    recommendedEmbeddingMode = "off";
    if (installedOnnxModels.length > 0 && onnxStatus && !onnxStatus.runtimeInstalled) {
      pushReason(
        reasons,
        "ONNX model weights are present, but the ONNX WASM runtime is not installed yet; falling back to BM25/FTS5 full-text search.",
      );
    } else {
      pushReason(
        reasons,
        "No cloud embedding or local ONNX model is configured; falling back to zero-config BM25/FTS5 keyword search.",
      );
    }
  }

  let recommendedRerankMode: KnowledgeRerankMode;
  if (cloudRerankConfigured) {
    recommendedRerankMode = "remote";
    pushReason(reasons, `Cloud rerank endpoint is configured (${settings.rerankModel.trim()}).`);
  } else {
    recommendedRerankMode = "off";
    pushReason(reasons, "Cloud rerank is not configured; using RRF/FTS ranking without remote rerank.");
  }

  let candidatePdfPaths: string[] = [];
  if (deps.samplePdfPaths && deps.samplePdfPaths.length > 0) {
    candidatePdfPaths = deps.samplePdfPaths
      .filter((p) => p.trim().toLowerCase().endsWith(".pdf"))
      .slice(0, MAX_PROBE_PDFS);
  } else if (deps.scanSessionId) {
    const session = deps.db.getScanSession(deps.scanSessionId);
    if (session) {
      candidatePdfPaths = deps.db
        .getScanItemsByFrefs(deps.scanSessionId)
        .filter((item) => item.status === "admitted" && item.ext.toLowerCase() === ".pdf")
        .slice(0, MAX_PROBE_PDFS)
        .map((item) => item.absPath);
    } else {
      pushReason(reasons, "Scan session was not found or expired; skipped PDF scanned-page probe.");
    }
  }

  const parsePdf =
    deps.parsePdfFn ?? ((bytes: Uint8Array) => parsePdfBuffer(bytes, { pdfjsResourcesDir: deps.pdfjsResourcesDir }));
  const pdfProbe = await probeScannedPageRatio(candidatePdfPaths, parsePdf);
  const scannedPageRatio = pdfProbe.ratio;

  let recommendedOcrMode: KnowledgeOcrMode;
  if (scannedPageRatio !== null && scannedPageRatio >= HIGH_SCANNED_RATIO_THRESHOLD) {
    const pct = Math.round(scannedPageRatio * 100);
    if (cloudVisionOcrConfigured) {
      recommendedOcrMode = "remote_vision";
      pushReason(
        reasons,
        `Sampled PDFs have ${pct}% low-text/scanned pages (${pdfProbe.scannedPages}/${pdfProbe.totalPages} pages); recommending remote_vision OCR.`,
      );
    } else {
      recommendedOcrMode = "off";
      pushReason(
        reasons,
        `Warning: sampled PDFs have ${pct}% low-text/scanned pages (${pdfProbe.scannedPages}/${pdfProbe.totalPages} pages), but remote Vision OCR is not configured; scanned pages will lack searchable text unless Vision OCR is enabled.`,
      );
    }
  } else if (settings.ocrMode === "remote_vision" && cloudVisionOcrConfigured) {
    recommendedOcrMode = "remote_vision";
    pushReason(reasons, "Remote Vision OCR is enabled and configured.");
  } else {
    recommendedOcrMode = "off";
    if (scannedPageRatio !== null) {
      const pct = Math.round(scannedPageRatio * 100);
      pushReason(reasons, `Sampled PDFs have an embedded text layer (${pct}% low-text pages); OCR is not needed.`);
    } else if (cloudVisionOcrConfigured) {
      pushReason(reasons, "Remote Vision OCR is configured and available if scanned documents are encountered.");
    } else {
      pushReason(reasons, "Vision OCR is off.");
    }
  }

  return {
    cloudEmbeddingConfigured,
    cloudRerankConfigured,
    cloudVisionOcrConfigured,
    localOnnxAvailable,
    installedOnnxModels,
    activeModelIsLocal,
    scannedPageRatio,
    recommendedEmbeddingMode,
    recommendedOcrMode,
    recommendedRerankMode,
    reasons,
  };
}
