import { open } from "node:fs/promises";
import type { OutgoingHttpHeaders } from "node:http";
import { basename } from "node:path";
import { pipeline } from "node:stream/promises";
import {
  isKnowledgeDocument,
  KNOWLEDGE_MAX_FILE_BYTES,
  type KnowledgeDocument,
  parseCreateKnowledgeBaseInput,
  parseCreateKnowledgeFolderInput,
  parseCreateKnowledgeNoteInput,
  parseDownloadOnnxModelInput,
  parseKnowledgeId,
  parseKnowledgeSearchTestInput,
  parseListAclAuditLogsInput,
  parseListKnowledgeDocumentChunksInput,
  parseListKnowledgeDocumentsInput,
  parseMoveKnowledgeDocumentsInput,
  parseOnnxModelId,
  parseReindexAllInput,
  parseRenameKnowledgeDocumentInput,
  parseRevokeKbBindingInput,
  parseSetBotKbsInput,
  parseSetChannelKbPolicyInput,
  parseTestEmbeddingInput,
  parseUpdateKnowledgeBaseInput,
  parseUpdateKnowledgeEngineSettingsInput,
  parseUpdateKnowledgeNoteInput,
} from "@crewbot/contracts/knowledge";
import {
  parseApplyBuildPlanInput,
  parseKbBuilderCancelInput,
  parseKbBuilderSendInput,
  parseKbBuildRunIdInput,
  parseKbInspectEnvInput,
  parseKbScanSourceInput,
  parseKbSmokeVerifyInput,
} from "@crewbot/contracts/knowledge-builder";
import {
  KNOWLEDGE_BUILDER_CAPABILITY,
  KNOWLEDGE_CAPABILITY,
  KNOWLEDGE_ROUTES,
} from "@crewbot/contracts/team-protocol/knowledge-v1";
import { sourceText } from "@crewbot/i18n/source";
import { Deferred, Effect } from "effect";
import { runCauseEffect } from "../../backend/effect-boundary";
import { KnowledgeError } from "../../backend/knowledge/kb-cas";
import type { KnowledgeService } from "../knowledge-service";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import {
  firstHeaderValue,
  pathIdentifier,
  readBinary,
  readJson,
  requireAdmin,
  requireOwner,
  WEBRTC_FRAME_BODY_BUDGET,
} from "./request-helpers";

/** Narrow Team API surface of `KnowledgeService` reachable over HTTP (`knowledge-v1` & `knowledge-builder-v1`). */
export type TeamApiKnowledge = Pick<
  KnowledgeService,
  | "listBases"
  | "createBase"
  | "updateBase"
  | "deleteBase"
  | "listDocuments"
  | "createFolder"
  | "importBuffer"
  | "createNote"
  | "updateNote"
  | "moveDocuments"
  | "renameDocument"
  | "deleteDocument"
  | "rebuildDocument"
  | "refreshDocument"
  | "getDocumentPreview"
  | "resolveDocumentBlobForStream"
  | "listDocumentChunks"
  | "getDocumentToc"
  | "getDocumentBlobInfo"
  | "searchTest"
  | "getEngineSettings"
  | "updateEngineSettings"
  | "testEmbedding"
  | "reindexAll"
  | "listOnnxPresets"
  | "getOnnxStatus"
  | "downloadOnnxModel"
  | "cancelOnnxDownload"
  | "deleteOnnxModel"
  | "getBotKbs"
  | "setBotKbs"
  | "listChannelPolicies"
  | "setChannelPolicy"
  | "getKbBindings"
  | "revokeKbBinding"
  | "listAuditLogs"
  | "builderSend"
  | "builderCancel"
  | "scanSource"
  | "inspectEnvironment"
  | "applyBuildPlan"
  | "getBuildRun"
  | "resumeBuildRun"
  | "cancelBuildRun"
  | "undoBuildRun"
  | "verifyBuild"
>;

const KNOWLEDGE_UPLOAD_SLOTS = 2;

class UploadSlots {
  readonly #waiting: Deferred.Deferred<void>[] = [];
  #free: number;

  constructor(count: number) {
    this.#free = count;
  }

  use<A, E>(run: Effect.Effect<A, E>): Effect.Effect<A, E> {
    return Effect.acquireUseRelease(
      this.#take(),
      () => run,
      () => Effect.sync(() => this.#release()),
    );
  }

  #take(): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.#free > 0) {
        this.#free -= 1;
        return Effect.void;
      }
      const slot = Deferred.makeUnsafe<void>();
      this.#waiting.push(slot);
      return Deferred.await(slot);
    });
  }

  #release(): void {
    const next = this.#waiting.shift();
    if (next) Deferred.doneUnsafe(next, Effect.void);
    else this.#free += 1;
  }
}

const knowledgeUploads = new UploadSlots(KNOWLEDGE_UPLOAD_SLOTS);

const JSON_ROUTE_PATHS: ReadonlySet<string> = new Set(
  Object.entries(KNOWLEDGE_ROUTES)
    .filter(([key]) => key !== "uploadDocument" && key !== "documentBlobPrefix")
    .map(([, path]) => path),
);

const BUILDER_ROUTE_PATHS: ReadonlySet<string> = new Set([
  KNOWLEDGE_ROUTES.builderSend,
  KNOWLEDGE_ROUTES.builderCancel,
  KNOWLEDGE_ROUTES.scanSource,
  KNOWLEDGE_ROUTES.inspectEnv,
  KNOWLEDGE_ROUTES.applyBuildPlan,
  KNOWLEDGE_ROUTES.getBuildRun,
  KNOWLEDGE_ROUTES.resumeBuildRun,
  KNOWLEDGE_ROUTES.cancelBuildRun,
  KNOWLEDGE_ROUTES.undoBuildRun,
  KNOWLEDGE_ROUTES.verifyBuild,
]);

const BLOB_ROUTE_RE = /^\/v1\/knowledge\/documents\/([^/]+)\/blob$/u;

/** Strip host filesystem paths before sending document rows across HTTP. */
function sanitizeDocumentForWire(doc: KnowledgeDocument): KnowledgeDocument {
  return doc.sourcePath === null ? doc : { ...doc, sourcePath: null };
}

function mapKnowledgeError(error: unknown): never {
  if (error instanceof HttpError) throw error;
  if (error instanceof KnowledgeError) {
    switch (error.code) {
      case "NOT_FOUND":
        throw new HttpError(404, error.message);
      case "CONFLICT":
      case "MOVE_NAME_TAKEN":
      case "MOVE_BUSY":
        throw new HttpError(409, error.message);
      case "FILE_TOO_LARGE":
        throw new HttpError(413, error.message);
      case "INSUFFICIENT_DISK_SPACE":
        throw new HttpError(507, error.message);
      default:
        throw new HttpError(400, error.message);
    }
  }
  if (error instanceof Error) {
    throw new HttpError(400, "Knowledge operation failed.");
  }
  throw new HttpError(500, "Knowledge operation failed.");
}

function parseForHttp<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, error instanceof Error ? error.message : "Invalid knowledge request.");
  }
}

async function runKnowledgeCall<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    mapKnowledgeError(error);
  }
}

function builderJson(json: TeamApiRequestContext["json"], status: number, value: object | null): RouteOutcome {
  const encoded = JSON.stringify(value);
  if (encoded === undefined) {
    throw new HttpError(400, "Invalid knowledge builder response.");
  }
  if (Buffer.byteLength(encoded, "utf8") > WEBRTC_FRAME_BODY_BUDGET) {
    throw new HttpError(413, "Knowledge builder response exceeds WebRTC frame budget.");
  }
  return json(status, value);
}

function decodeHeaderComponent(raw: string | undefined, field: string, required: boolean): string {
  const trimmed = raw?.trim();
  if (!trimmed) {
    if (required) throw new HttpError(400, `${field} is required.`);
    return "";
  }
  try {
    return decodeURIComponent(trimmed);
  } catch {
    throw new HttpError(400, `${field} is invalid.`);
  }
}

function safeContentDisposition(filename: string): string {
  const leaf = basename(filename).replace(/[\r\n"]/g, "_") || "document";
  const ascii = leaf.replace(/[^\x20-\x7e]/g, "_");
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(leaf)}`;
}

/**
 * `knowledge-v1`: HTTP routes mounted in `TeamApiServer` so desktop remote peers, remote Web
 * clients, and phone PWA share the exact same knowledge base CRUD, hybrid hit-testing, and
 * citation/document preview backend over `proxyTeamHttpRequest`.
 */
export async function routeKnowledge(
  context: TeamApiRequestContext,
  knowledge: TeamApiKnowledge | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, response, json } = context;

  const blobMatch = method === "GET" ? BLOB_ROUTE_RE.exec(url.pathname) : null;
  const isUpload = method === "POST" && url.pathname === KNOWLEDGE_ROUTES.uploadDocument;
  const isJsonRoute = method === "POST" && JSON_ROUTE_PATHS.has(url.pathname);
  const isBuilderRoute = method === "POST" && BUILDER_ROUTE_PATHS.has(url.pathname);

  if (!blobMatch && !isUpload && !isJsonRoute) {
    return "unmatched";
  }

  if (!knowledge || (!isBuilderRoute && !capabilities.has(KNOWLEDGE_CAPABILITY))) {
    throw new HttpError(400, "Knowledge base API is not supported on this host.");
  }
  if (isBuilderRoute) {
    if (!capabilities.has(KNOWLEDGE_BUILDER_CAPABILITY)) {
      throw new HttpError(400, "Knowledge builder API is not supported on this host.");
    }
    requireOwner(member);
  }

  // --- Binary blob streaming (`GET /v1/knowledge/documents/:docId/blob`) ---
  if (blobMatch) {
    const docId = pathIdentifier(blobMatch[1], "docId");
    const resolved = await runKnowledgeCall(() => knowledge.resolveDocumentBlobForStream(docId));
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      handle = await open(resolved.absPath, "r");
    } catch {
      throw new HttpError(404, "Knowledge document file is unavailable.");
    }
    try {
      const fileStat = await handle.stat();
      if (!fileStat.isFile()) {
        await handle.close().catch(() => undefined);
        throw new HttpError(404, "Knowledge document file is unavailable.");
      }
      const headers: OutgoingHttpHeaders = {
        "Content-Type": resolved.mimeType || "application/octet-stream",
        "Content-Length": String(fileStat.size),
        "Content-Disposition": safeContentDisposition(resolved.filename),
        "Cache-Control": "private, max-age=60",
        "X-Content-Type-Options": "nosniff",
      };
      response.writeHead(200, headers);
      const stream = handle.createReadStream();
      await pipeline(stream, response);
      return "handled";
    } catch (error) {
      await handle.close().catch(() => undefined);
      if (response.headersSent) {
        response.destroy();
        return "handled";
      }
      if (error instanceof HttpError) throw error;
      throw new HttpError(500, "Failed to stream knowledge document.");
    }
  }

  // --- Binary document upload (`POST /v1/knowledge/documents/upload`, <= 50 MB) ---
  if (isUpload) {
    requireAdmin(member);
    const kbId = await runKnowledgeCall(() =>
      parseKnowledgeId(firstHeaderValue(request.headers["x-crewbot-kb-id"]) ?? url.searchParams.get("kbId"), "kbId"),
    );
    const filename = decodeHeaderComponent(
      firstHeaderValue(request.headers["x-crewbot-filename"]) ?? url.searchParams.get("filename") ?? undefined,
      "filename",
      true,
    );
    const folderPath = decodeHeaderComponent(
      firstHeaderValue(request.headers["x-crewbot-folder-path"]) ?? url.searchParams.get("folderPath") ?? undefined,
      "folderPath",
      false,
    );

    const doc = await runCauseEffect(
      knowledgeUploads.use(
        Effect.tryPromise({
          try: async () => {
            let bytes: Uint8Array;
            try {
              bytes = await readBinary(request, KNOWLEDGE_MAX_FILE_BYTES);
            } catch (error) {
              if (error instanceof HttpError && error.status === 413) {
                throw new HttpError(413, "Knowledge document exceeds the 50 MB limit.");
              }
              throw error;
            }
            if (bytes.byteLength === 0) {
              throw new HttpError(400, "Knowledge document upload cannot be empty.");
            }
            return runKnowledgeCall(() =>
              knowledge.importBuffer({
                kbId,
                folderPath: folderPath || null,
                filename,
                bytes,
              }),
            );
          },
          catch: (cause) => ({ cause }),
        }),
      ),
    );

    const sanitized = sanitizeDocumentForWire(doc);
    if (!isKnowledgeDocument(sanitized)) {
      throw new HttpError(500, "Invalid uploaded knowledge document response.");
    }
    response.writeHead(201, { "Content-Type": "application/json; charset=utf-8" });
    response.end(`${JSON.stringify(sanitized)}\n`);
    return "handled";
  }

  // --- JSON `knowledge-v1` routes (`POST /v1/knowledge/*`) ---
  const body = await readJson(request);

  switch (url.pathname) {
    case KNOWLEDGE_ROUTES.listBases:
      return json(200, await runKnowledgeCall(() => knowledge.listBases()));

    case KNOWLEDGE_ROUTES.createBase: {
      requireAdmin(member);
      const input = parseForHttp(() => parseCreateKnowledgeBaseInput(body));
      return json(200, await runKnowledgeCall(() => knowledge.createBase(input)));
    }

    case KNOWLEDGE_ROUTES.updateBase: {
      requireAdmin(member);
      const input = parseForHttp(() => parseUpdateKnowledgeBaseInput(body));
      return json(200, await runKnowledgeCall(() => knowledge.updateBase(input)));
    }

    case KNOWLEDGE_ROUTES.deleteBase: {
      requireAdmin(member);
      const kbId = parseForHttp(() => parseKnowledgeId(body.kbId, "kbId"));
      await runKnowledgeCall(() => knowledge.deleteBase(kbId));
      return json(200, { ok: true });
    }

    case KNOWLEDGE_ROUTES.listDocuments: {
      const input = parseForHttp(() => parseListKnowledgeDocumentsInput(body));
      const docs = await runKnowledgeCall(() => knowledge.listDocuments(input));
      return json(200, docs.map(sanitizeDocumentForWire));
    }

    case KNOWLEDGE_ROUTES.createFolder: {
      requireAdmin(member);
      const input = parseForHttp(() => parseCreateKnowledgeFolderInput(body));
      const folder = await runKnowledgeCall(() => knowledge.createFolder(input));
      return json(200, sanitizeDocumentForWire(folder));
    }

    case KNOWLEDGE_ROUTES.createNote: {
      requireAdmin(member);
      const input = parseForHttp(() => parseCreateKnowledgeNoteInput(body));
      const doc = await runKnowledgeCall(() => knowledge.createNote(input));
      return json(200, sanitizeDocumentForWire(doc));
    }

    case KNOWLEDGE_ROUTES.updateNote: {
      requireAdmin(member);
      const input = parseForHttp(() => parseUpdateKnowledgeNoteInput(body));
      const doc = await runKnowledgeCall(() => knowledge.updateNote(input));
      return json(200, sanitizeDocumentForWire(doc));
    }

    case KNOWLEDGE_ROUTES.moveDocuments: {
      requireAdmin(member);
      const input = parseForHttp(() => parseMoveKnowledgeDocumentsInput(body));
      const moved = await runKnowledgeCall(() => knowledge.moveDocuments(input));
      return json(200, {
        moved: moved.moved.map(sanitizeDocumentForWire),
        reindexedDocIds: moved.reindexedDocIds,
      });
    }

    case KNOWLEDGE_ROUTES.renameDocument: {
      requireAdmin(member);
      const input = parseForHttp(() => parseRenameKnowledgeDocumentInput(body));
      const doc = await runKnowledgeCall(() => knowledge.renameDocument(input));
      return json(200, sanitizeDocumentForWire(doc));
    }

    case KNOWLEDGE_ROUTES.deleteDocument: {
      requireAdmin(member);
      const docId = parseForHttp(() => parseKnowledgeId(body.docId, "docId"));
      await runKnowledgeCall(() => knowledge.deleteDocument(docId));
      return json(200, { ok: true });
    }

    case KNOWLEDGE_ROUTES.rebuildDocument: {
      requireAdmin(member);
      const docId = parseForHttp(() => parseKnowledgeId(body.docId, "docId"));
      const doc = await runKnowledgeCall(() => knowledge.rebuildDocument(docId));
      return json(200, sanitizeDocumentForWire(doc));
    }

    case KNOWLEDGE_ROUTES.refreshDocument: {
      requireAdmin(member);
      const docId = parseForHttp(() => parseKnowledgeId(body.docId, "docId"));
      const doc = await runKnowledgeCall(() => knowledge.refreshDocument(docId));
      return json(200, sanitizeDocumentForWire(doc));
    }

    case KNOWLEDGE_ROUTES.previewDocument: {
      const docId = parseForHttp(() => parseKnowledgeId(body.docId, "docId"));
      return json(200, await runKnowledgeCall(() => knowledge.getDocumentPreview(docId)));
    }

    case KNOWLEDGE_ROUTES.listDocumentChunks: {
      const input = parseForHttp(() => parseListKnowledgeDocumentChunksInput(body));
      return json(200, await runKnowledgeCall(() => knowledge.listDocumentChunks(input)));
    }

    case KNOWLEDGE_ROUTES.getDocumentToc: {
      const docId = parseForHttp(() => parseKnowledgeId(body.docId, "docId"));
      return json(200, await runKnowledgeCall(() => knowledge.getDocumentToc(docId)));
    }

    case KNOWLEDGE_ROUTES.getDocumentBlobInfo: {
      const docId = parseForHttp(() => parseKnowledgeId(body.docId, "docId"));
      return json(200, await runKnowledgeCall(() => knowledge.getDocumentBlobInfo(docId)));
    }

    case KNOWLEDGE_ROUTES.searchTest: {
      const input = parseForHttp(() => parseKnowledgeSearchTestInput(body));
      return json(200, await runKnowledgeCall(() => knowledge.searchTest(input)));
    }

    case KNOWLEDGE_ROUTES.getEngineSettings: {
      requireAdmin(member);
      return json(200, await runKnowledgeCall(() => knowledge.getEngineSettings()));
    }

    case KNOWLEDGE_ROUTES.updateEngineSettings: {
      requireAdmin(member);
      const input = parseForHttp(() => parseUpdateKnowledgeEngineSettingsInput(body));
      return json(200, await runKnowledgeCall(() => knowledge.updateEngineSettings(input)));
    }

    case KNOWLEDGE_ROUTES.testEmbedding: {
      requireAdmin(member);
      const input = parseForHttp(() => parseTestEmbeddingInput(body));
      return json(200, await runKnowledgeCall(() => knowledge.testEmbedding(input)));
    }

    case KNOWLEDGE_ROUTES.reindexAll: {
      requireAdmin(member);
      const input = parseForHttp(() => parseReindexAllInput(body));
      return json(200, await runKnowledgeCall(() => knowledge.reindexAll(input)));
    }

    case KNOWLEDGE_ROUTES.listOnnxPresets:
      return json(200, await runKnowledgeCall(() => knowledge.listOnnxPresets()));

    case KNOWLEDGE_ROUTES.getOnnxStatus:
      return json(200, await runKnowledgeCall(() => knowledge.getOnnxStatus()));

    case KNOWLEDGE_ROUTES.downloadOnnxModel: {
      requireAdmin(member);
      const input = parseForHttp(() => parseDownloadOnnxModelInput(body));
      return json(200, await runKnowledgeCall(() => knowledge.downloadOnnxModel(input)));
    }

    case KNOWLEDGE_ROUTES.cancelOnnxDownload: {
      requireAdmin(member);
      const modelId = parseForHttp(() => parseOnnxModelId(body.modelId));
      await runKnowledgeCall(() => knowledge.cancelOnnxDownload(modelId));
      return json(200, { ok: true });
    }

    case KNOWLEDGE_ROUTES.deleteOnnxModel: {
      requireAdmin(member);
      const modelId = parseForHttp(() => parseOnnxModelId(body.modelId));
      await runKnowledgeCall(() => knowledge.deleteOnnxModel(modelId));
      return json(200, { ok: true });
    }

    case KNOWLEDGE_ROUTES.getBotKbs: {
      const botId = parseForHttp(() => parseKnowledgeId(body.botId, "botId"));
      if (hiddenAgentIds.has(botId)) {
        throw new HttpError(404, sourceText("error.team.agentNotFound"));
      }
      return json(200, await runKnowledgeCall(() => knowledge.getBotKbs(botId)));
    }

    case KNOWLEDGE_ROUTES.setBotKbs: {
      requireAdmin(member);
      const input = parseForHttp(() => parseSetBotKbsInput(body));
      if (hiddenAgentIds.has(input.botId)) {
        throw new HttpError(404, sourceText("error.team.agentNotFound"));
      }
      return json(200, await runKnowledgeCall(() => knowledge.setBotKbs(input)));
    }

    case KNOWLEDGE_ROUTES.listChannelPolicies: {
      requireAdmin(member);
      return json(200, await runKnowledgeCall(() => knowledge.listChannelPolicies()));
    }

    case KNOWLEDGE_ROUTES.setChannelPolicy: {
      requireAdmin(member);
      const input = parseForHttp(() => parseSetChannelKbPolicyInput(body));
      return json(200, await runKnowledgeCall(() => knowledge.setChannelPolicy(input)));
    }

    case KNOWLEDGE_ROUTES.getKbBindings: {
      requireAdmin(member);
      const kbId = parseForHttp(() => parseKnowledgeId(body.kbId, "kbId"));
      const bindings = await runKnowledgeCall(() => knowledge.getKbBindings(kbId));
      return json(200, {
        kbId: bindings.kbId,
        bots: bindings.bots.filter((entry) => !hiddenAgentIds.has(entry.botId)),
        channels: bindings.channels,
      });
    }

    case KNOWLEDGE_ROUTES.revokeKbBinding: {
      requireAdmin(member);
      const input = parseForHttp(() => parseRevokeKbBindingInput(body));
      await runKnowledgeCall(() => knowledge.revokeKbBinding(input));
      return json(200, { ok: true });
    }

    case KNOWLEDGE_ROUTES.listAuditLogs: {
      requireAdmin(member);
      const input = parseForHttp(() => parseListAclAuditLogsInput(body));
      return json(200, await runKnowledgeCall(() => knowledge.listAuditLogs(input)));
    }

    case KNOWLEDGE_ROUTES.builderSend: {
      const input = parseForHttp(() => parseKbBuilderSendInput(body));
      return builderJson(json, 200, await runKnowledgeCall(() => knowledge.builderSend(input)));
    }

    case KNOWLEDGE_ROUTES.builderCancel: {
      const input = parseForHttp(() => parseKbBuilderCancelInput(body));
      return builderJson(json, 200, await runKnowledgeCall(() => knowledge.builderCancel(input)));
    }

    case KNOWLEDGE_ROUTES.scanSource: {
      const input = parseForHttp(() => parseKbScanSourceInput(body));
      return builderJson(json, 200, await runKnowledgeCall(() => knowledge.scanSource(input)));
    }

    case KNOWLEDGE_ROUTES.inspectEnv: {
      const input = parseForHttp(() => parseKbInspectEnvInput(body));
      return builderJson(json, 200, await runKnowledgeCall(() => knowledge.inspectEnvironment(input)));
    }

    case KNOWLEDGE_ROUTES.applyBuildPlan: {
      const input = parseForHttp(() => parseApplyBuildPlanInput(body));
      return builderJson(json, 200, await runKnowledgeCall(() => knowledge.applyBuildPlan(input)));
    }

    case KNOWLEDGE_ROUTES.getBuildRun: {
      const input = parseForHttp(() => parseKbBuildRunIdInput(body));
      return builderJson(json, 200, await runKnowledgeCall(() => knowledge.getBuildRun(input)));
    }

    case KNOWLEDGE_ROUTES.resumeBuildRun: {
      const input = parseForHttp(() => parseKbBuildRunIdInput(body));
      return builderJson(json, 200, await runKnowledgeCall(() => knowledge.resumeBuildRun(input)));
    }

    case KNOWLEDGE_ROUTES.cancelBuildRun: {
      const input = parseForHttp(() => parseKbBuildRunIdInput(body));
      return builderJson(json, 200, await runKnowledgeCall(() => knowledge.cancelBuildRun(input)));
    }

    case KNOWLEDGE_ROUTES.undoBuildRun: {
      const input = parseForHttp(() => parseKbBuildRunIdInput(body));
      return builderJson(json, 200, await runKnowledgeCall(() => knowledge.undoBuildRun(input)));
    }

    case KNOWLEDGE_ROUTES.verifyBuild: {
      const input = parseForHttp(() => parseKbSmokeVerifyInput(body));
      return builderJson(json, 200, await runKnowledgeCall(() => knowledge.verifyBuild(input)));
    }

    default:
      return "unmatched";
  }
}
