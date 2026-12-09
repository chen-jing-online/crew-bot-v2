import { randomUUID } from "node:crypto";
import { INPUT_LIMITS } from "@crewbot/contracts/input-limits";
import { KNOWLEDGE_EMBEDDING_MODES, KNOWLEDGE_LIMITS } from "@crewbot/contracts/knowledge";
import {
  KB_BUILDER_LIMITS,
  KB_BUILDER_TOOL_NAMES,
  type KbBuilderCancelResult,
  type KbBuilderEvent,
  type KbBuilderSendInput,
  type KbBuilderSendResult,
  type KbBuilderToolName,
  type KbBuildPlan,
  parseKbBuilderSendInput,
  parseKbBuildPlan,
} from "@crewbot/contracts/knowledge-builder";
import { type DynamicRecord, isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import { createCrewBotLogger } from "@crewbot/logging";
import { z } from "zod";
import { extractJsonObject, StructuredOutputError } from "../structured-output";
import { KnowledgeError } from "./kb-cas";
import type { KbDatabase } from "./kb-db";
import { inspectKnowledgeEnvironment } from "./kb-environment";
import type { KbOnnxManager } from "./kb-onnx";
import { redactStringsForLlm, redactTextForLlm } from "./kb-pii-redact";
import type { KbScanner } from "./kb-scanner";

const logger = createCrewBotLogger("knowledge-builder");

const MAX_SESSIONS_RETAINED = 100;
const MAX_HISTORY_ENTRIES = 64;

export interface KbBuilderLlmPromptInput {
  prompt: string;
  signal: AbortSignal;
  onTextDelta: (delta: string) => void;
}

export interface KbBuilderLlmPromptResult {
  text: string;
  modelLabel: string;
  isLocalModel: boolean;
}

export interface KbBuilderLlmDriver {
  runPrompt(input: KbBuilderLlmPromptInput): Promise<KbBuilderLlmPromptResult>;
}

export interface KbBuilderSessionManagerOptions {
  db: KbDatabase;
  scanner: KbScanner;
  llmDriver: KbBuilderLlmDriver;
  onnxManager?: Pick<KbOnnxManager, "getStatus"> | undefined;
  pdfjsResourcesDir?: string | undefined;
  emitEvent: (event: KbBuilderEvent) => void;
}

export const kbInspectEnvironmentArgsSchema = z
  .object({
    scanSessionId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export const kbScanSourceArgsSchema = z
  .object({
    rootPath: z.string().trim().min(1).max(INPUT_LIMITS.path),
    maxDepth: z.number().int().min(1).max(KB_BUILDER_LIMITS.maxScanDepth).optional(),
    ignorePatterns: z
      .array(z.string().trim().min(1).max(KB_BUILDER_LIMITS.maxIgnorePatternChars))
      .max(KB_BUILDER_LIMITS.maxIgnorePatterns)
      .optional(),
  })
  .strict();

export const kbSampleScannedFilesArgsSchema = z
  .object({
    scanSessionId: z.string().trim().min(1).max(128),
    fileRefIds: z
      .array(z.string().regex(KB_BUILDER_LIMITS.frefPattern))
      .min(1)
      .max(KB_BUILDER_LIMITS.maxSampleFilesPerCall),
  })
  .strict();

const planTargetCreateSchema = z
  .object({
    mode: z.literal("create"),
    name: z.string().trim().min(1).max(KNOWLEDGE_LIMITS.baseName),
    description: z.string().max(KNOWLEDGE_LIMITS.description).optional(),
    iconName: z.string().max(KNOWLEDGE_LIMITS.iconName).optional(),
    embeddingMode: z.enum(KNOWLEDGE_EMBEDDING_MODES).optional(),
    chunkSize: z.number().int().min(KNOWLEDGE_LIMITS.chunkSizeMin).max(KNOWLEDGE_LIMITS.chunkSizeMax).optional(),
    chunkOverlap: z.number().int().min(0).max(KNOWLEDGE_LIMITS.chunkOverlapMax).optional(),
  })
  .strict();

const planTargetExistingSchema = z
  .object({
    mode: z.literal("existing"),
    kbId: z.string().trim().min(1).max(128),
  })
  .strict();

const planBaseEntrySchema = z
  .object({
    refId: z.string().trim().min(1).max(KB_BUILDER_LIMITS.maxRefIdChars),
    target: z.discriminatedUnion("mode", [planTargetCreateSchema, planTargetExistingSchema]),
    mountAgentIds: z.array(z.string().trim().min(1).max(128)).max(KB_BUILDER_LIMITS.maxPlanAgents).optional(),
  })
  .strict();

const planItemSchema = z
  .object({
    fileRefId: z.string().regex(KB_BUILDER_LIMITS.frefPattern),
    targetBaseRef: z.string().trim().min(1).max(KB_BUILDER_LIMITS.maxRefIdChars),
    folderPath: z.string().max(KB_BUILDER_LIMITS.maxTargetPathChars),
    title: z.string().trim().min(1).max(KNOWLEDGE_LIMITS.docTitle),
    exclude: z.boolean().optional(),
  })
  .strict();

export const kbProposeBuildPlanArgsSchema = z
  .object({
    planId: z.string().trim().min(1).max(128),
    scanSessionId: z.string().trim().min(1).max(128),
    summary: z.string().trim().min(1).max(KB_BUILDER_LIMITS.maxPlanSummaryChars),
    bases: z.array(planBaseEntrySchema).min(1).max(KB_BUILDER_LIMITS.maxPlanBases),
    items: z.array(planItemSchema).max(KB_BUILDER_LIMITS.maxPlanItems),
    recommendedVerifyQueries: z
      .array(z.string().trim().min(1).max(KNOWLEDGE_LIMITS.searchQuery))
      .max(KB_BUILDER_LIMITS.maxVerifyCoreQueries),
  })
  .strict();

export type KbBuilderToolSchema =
  | typeof kbInspectEnvironmentArgsSchema
  | typeof kbScanSourceArgsSchema
  | typeof kbSampleScannedFilesArgsSchema
  | typeof kbProposeBuildPlanArgsSchema;

export interface KbBuilderToolDefinition {
  readonly name: KbBuilderToolName;
  readonly description: string;
  readonly schema: KbBuilderToolSchema;
  readonly argumentGuide: string;
}

export const KB_BUILDER_TOOL_DEFINITIONS: readonly KbBuilderToolDefinition[] = [
  {
    name: "kb_inspect_environment",
    description:
      "Inspect configured embedding, rerank, OCR, local ONNX availability, and PDF scanned-page ratio for a scan session.",
    schema: kbInspectEnvironmentArgsSchema,
    argumentGuide: '{ "scanSessionId"?: string }',
  },
  {
    name: "kb_scan_source",
    description:
      "Scan a local source directory (Pass 1 metadata, exclusions, duplicates, disk and token cost estimate; zero body text read).",
    schema: kbScanSourceArgsSchema,
    argumentGuide: '{ "rootPath": string, "maxDepth"?: number (1..64), "ignorePatterns"?: string[] }',
  },
  {
    name: "kb_sample_scanned_files",
    description:
      "Sample up to 30 admitted files per call (max 60 unique files per session), returning redacted 600-char excerpts and TOC skeletons.",
    schema: kbSampleScannedFilesArgsSchema,
    argumentGuide: '{ "scanSessionId": string, "fileRefIds": string[] (fref_*, 1..30) }',
  },
  {
    name: "kb_propose_build_plan",
    description:
      "Propose a structured KbBuildPlan referencing only admitted fileRefIds from the scan session. Never executes writes or binds external IM channels.",
    schema: kbProposeBuildPlanArgsSchema,
    argumentGuide:
      '{ "planId": string, "scanSessionId": string, "summary": string, "bases": [{ "refId": string, "target": { "mode": "create", "name": string, ... } | { "mode": "existing", "kbId": string }, "mountAgentIds"?: string[] }], "items": [{ "fileRefId": string, "targetBaseRef": string, "folderPath": string, "title": string, "exclude"?: boolean }], "recommendedVerifyQueries": string[] (0..3) }',
  },
] as const;

export function getToolSpecs(): readonly KbBuilderToolDefinition[] {
  return KB_BUILDER_TOOL_DEFINITIONS;
}

const ALLOWED_TOOL_SET = new Set<string>(KB_BUILDER_TOOL_NAMES);

function createId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

function isAllowedToolName(name: string): name is KbBuilderToolName {
  return ALLOWED_TOOL_SET.has(name);
}

function formatZodIssues(issues: readonly z.core.$ZodIssue[]): string {
  return issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
}

/**
 * Validates `rawArgs` for `kb_propose_build_plan` using Zod `.strict()`, `parseKbBuildPlan`,
 * scan-session `fileRefId` membership, and existing KB existence checks.
 */
export function validateProposedBuildPlan(rawArgs: DynamicRecord, db: KbDatabase): KbBuildPlan {
  const zodParsed = kbProposeBuildPlanArgsSchema.safeParse(rawArgs);
  if (!zodParsed.success) {
    throw new KnowledgeError("INVALID_INPUT", `Invalid build plan schema: ${formatZodIssues(zodParsed.error.issues)}`);
  }

  let plan: KbBuildPlan;
  try {
    plan = parseKbBuildPlan(zodParsed.data);
  } catch (error) {
    throw new KnowledgeError("INVALID_INPUT", error instanceof Error ? error.message : String(error));
  }

  const scanSession = db.getScanSession(plan.scanSessionId);
  if (!scanSession) {
    throw new KnowledgeError("NOT_FOUND", `Scan session not found or expired: ${plan.scanSessionId}`);
  }

  const frefs = plan.items.map((item) => item.fileRefId);
  const scanItems = db.getScanItemsByFrefs(plan.scanSessionId, frefs);
  const admittedFrefs = new Set<string>();
  for (const item of scanItems) {
    if (item.status === "admitted") {
      admittedFrefs.add(item.fileRefId);
    }
  }
  for (const item of plan.items) {
    if (!admittedFrefs.has(item.fileRefId)) {
      throw new KnowledgeError(
        "INVALID_INPUT",
        `File reference "${item.fileRefId}" is not an admitted item in scan session ${plan.scanSessionId}.`,
      );
    }
  }

  for (const base of plan.bases) {
    if (base.target.mode === "existing" && !db.getBase(base.target.kbId)) {
      throw new KnowledgeError("NOT_FOUND", `Target knowledge base not found: ${base.target.kbId}`);
    }
  }

  return plan;
}

interface BuilderHistoryEntry {
  role: "user" | "assistant" | "tool";
  content: string;
}

interface BuilderSessionState {
  sessionId: string;
  scanSessionId: string | null;
  disclosedFileRefs: Set<string>;
  totalRedactedCount: number;
  latestPlan: KbBuildPlan | null;
  modelLabel: string;
  lastModelIsLocal: boolean;
  history: BuilderHistoryEntry[];
  updatedAt: number;
}

/**
 * Restricted 4-tool AI builder session controller over a toolless LLM driver.
 * Enforces strict Zod `.strict()` tool boundaries, rejects any tool outside the 4-tool allowlist,
 * redacts every tool output with `redactStringsForLlm` before re-entering model context,
 * and tracks `disclosedFileCount` / `zeroExternalDisclosure`.
 */
export class KbBuilderSessionManager {
  readonly #db: KbDatabase;
  readonly #scanner: KbScanner;
  readonly #llmDriver: KbBuilderLlmDriver;
  readonly #onnxManager: Pick<KbOnnxManager, "getStatus"> | undefined;
  readonly #pdfjsResourcesDir: string | undefined;
  readonly #emitEvent: (event: KbBuilderEvent) => void;
  readonly #sessions = new Map<string, BuilderSessionState>();
  readonly #activeTurns = new Map<string, AbortController>();

  constructor(options: KbBuilderSessionManagerOptions) {
    this.#db = options.db;
    this.#scanner = options.scanner;
    this.#llmDriver = options.llmDriver;
    this.#onnxManager = options.onnxManager;
    this.#pdfjsResourcesDir = options.pdfjsResourcesDir;
    this.#emitEvent = options.emitEvent;
  }

  dispose(): void {
    for (const controller of this.#activeTurns.values()) {
      controller.abort();
    }
    this.#activeTurns.clear();
  }

  cancelTurn(sessionId: string): KbBuilderCancelResult {
    const controller = this.#activeTurns.get(sessionId);
    if (!controller) {
      return { cancelled: false };
    }
    controller.abort();
    return { cancelled: true };
  }

  async sendTurn(rawInput: KbBuilderSendInput): Promise<KbBuilderSendResult> {
    let parsedInput: KbBuilderSendInput;
    try {
      parsedInput = parseKbBuilderSendInput(rawInput);
    } catch (error) {
      throw new KnowledgeError("INVALID_INPUT", error instanceof Error ? error.message : String(error));
    }

    const sessionId = parsedInput.sessionId ?? createId("kbs");
    if (this.#activeTurns.has(sessionId)) {
      throw new KnowledgeError("CONFLICT", `Builder session ${sessionId} already has an active turn.`);
    }

    const session = this.#getOrCreateSession(sessionId);
    const controller = new AbortController();
    this.#activeTurns.set(sessionId, controller);

    const userMessage = parsedInput.scanRootHint
      ? `${parsedInput.prompt}\n[scanRootHint: ${parsedInput.scanRootHint}]`
      : parsedInput.prompt;
    this.#appendHistory(session, { role: "user", content: userMessage });

    try {
      let finalReply: string | null = null;

      for (let step = 0; step < KB_BUILDER_LIMITS.maxBuilderSteps; step += 1) {
        if (controller.signal.aborted) {
          throw new KnowledgeError("INVALID_INPUT", "Knowledge builder turn was cancelled.");
        }

        const prompt = this.#buildStepPrompt(session);
        const llmRes = await this.#llmDriver.runPrompt({
          prompt,
          signal: controller.signal,
          onTextDelta: (delta) => {
            if (!delta) return;
            this.#safeEmit({
              type: "text_delta",
              sessionId,
              delta: delta.slice(0, KB_BUILDER_LIMITS.maxReplyChars),
            });
          },
        });

        session.modelLabel = llmRes.modelLabel.slice(0, KB_BUILDER_LIMITS.maxModelLabelChars) || "unknown";
        session.lastModelIsLocal = llmRes.isLocalModel;

        if (controller.signal.aborted) {
          throw new KnowledgeError("INVALID_INPUT", "Knowledge builder turn was cancelled.");
        }

        let parsedJson: DynamicRecord | null = null;
        try {
          parsedJson = extractJsonObject(llmRes.text);
        } catch (error) {
          if (error instanceof StructuredOutputError) {
            finalReply = llmRes.text.trim() || "Done.";
            this.#appendHistory(session, { role: "assistant", content: finalReply });
            break;
          }
          throw error;
        }

        const requestedTool = this.#extractToolName(parsedJson);
        if (requestedTool !== null) {
          if (!isAllowedToolName(requestedTool)) {
            const securityMsg = `Security error: tool "${requestedTool}" is outside the 4-tool KB Builder allowlist and is blocked.`;
            this.#safeEmit({ type: "error", sessionId, message: securityMsg });
            throw new KnowledgeError("INVALID_INPUT", securityMsg);
          }

          const rawCallId =
            isString(parsedJson.callId) &&
            parsedJson.callId.length > 0 &&
            parsedJson.callId.length <= INPUT_LIMITS.identifier
              ? parsedJson.callId
              : null;
          const callId = rawCallId ?? createId("call");
          this.#safeEmit({ type: "tool_call", sessionId, toolName: requestedTool, callId });

          const rawArgs = this.#extractToolArgs(parsedJson);
          const { redactedToolOutput, summary } = await this.#executeAllowedTool(session, requestedTool, rawArgs);

          const disclosedFileCount = session.disclosedFileRefs.size;
          const zeroExternalDisclosure = session.lastModelIsLocal || disclosedFileCount === 0;
          this.#safeEmit({
            type: "tool_result",
            sessionId,
            toolName: requestedTool,
            callId,
            summary: summary.slice(0, KB_BUILDER_LIMITS.maxPlanSummaryChars),
            disclosedFileCount,
            zeroExternalDisclosure,
          });

          this.#appendHistory(session, {
            role: "assistant",
            content: JSON.stringify({ type: "tool_call", toolName: requestedTool, arguments: rawArgs }),
          });
          this.#appendHistory(session, {
            role: "tool",
            content: JSON.stringify({ toolName: requestedTool, result: redactedToolOutput }),
          });
          continue;
        }

        if (parsedJson.type === "final" || isString(parsedJson.reply)) {
          const replyText = isString(parsedJson.reply) ? parsedJson.reply.trim() : llmRes.text.trim();
          finalReply = replyText || (session.latestPlan ? session.latestPlan.summary : "Done.");
          this.#appendHistory(session, { role: "assistant", content: finalReply });
          break;
        }

        finalReply = llmRes.text.trim() || "Done.";
        this.#appendHistory(session, { role: "assistant", content: finalReply });
        break;
      }

      if (finalReply === null) {
        if (session.latestPlan !== null) {
          finalReply = session.latestPlan.summary;
        } else {
          const msg = "Knowledge builder reached the maximum step limit without completing a response.";
          this.#safeEmit({ type: "error", sessionId, message: msg });
          throw new KnowledgeError("INVALID_INPUT", msg);
        }
      }

      const disclosedFileCount = session.disclosedFileRefs.size;
      const zeroExternalDisclosure = session.lastModelIsLocal || disclosedFileCount === 0;
      const boundedReply = finalReply.slice(0, KB_BUILDER_LIMITS.maxReplyChars);
      const result: KbBuilderSendResult = {
        sessionId,
        reply: boundedReply,
        plan: session.latestPlan,
        disclosedFileCount,
        zeroExternalDisclosure,
        modelLabel: session.modelLabel,
        totalRedactedCount: session.totalRedactedCount,
      };

      this.#safeEmit({
        type: "done",
        sessionId,
        result,
        disclosedFileCount,
        zeroExternalDisclosure,
      });

      return result;
    } catch (error) {
      if (controller.signal.aborted) {
        const cancelMsg = "Knowledge builder turn was cancelled.";
        this.#safeEmit({ type: "error", sessionId, message: cancelMsg });
        throw new KnowledgeError("INVALID_INPUT", cancelMsg);
      }
      if (error instanceof KnowledgeError) {
        throw error;
      }
      const errMsg = redactTextForLlm(error instanceof Error ? error.message : String(error)).text.slice(
        0,
        KNOWLEDGE_LIMITS.errorMessage,
      );
      this.#safeEmit({ type: "error", sessionId, message: errMsg });
      throw error;
    } finally {
      this.#activeTurns.delete(sessionId);
    }
  }

  #getOrCreateSession(sessionId: string): BuilderSessionState {
    const existing = this.#sessions.get(sessionId);
    if (existing) {
      existing.updatedAt = Date.now();
      return existing;
    }

    if (this.#sessions.size >= MAX_SESSIONS_RETAINED) {
      let oldestId: string | null = null;
      let oldestTime = Number.POSITIVE_INFINITY;
      for (const [id, state] of this.#sessions) {
        if (!this.#activeTurns.has(id) && state.updatedAt < oldestTime) {
          oldestTime = state.updatedAt;
          oldestId = id;
        }
      }
      if (oldestId) {
        this.#sessions.delete(oldestId);
      }
    }

    const created: BuilderSessionState = {
      sessionId,
      scanSessionId: null,
      disclosedFileRefs: new Set<string>(),
      totalRedactedCount: 0,
      latestPlan: null,
      modelLabel: "unknown",
      lastModelIsLocal: false,
      history: [],
      updatedAt: Date.now(),
    };
    this.#sessions.set(sessionId, created);
    return created;
  }

  #appendHistory(session: BuilderSessionState, entry: BuilderHistoryEntry): void {
    session.history.push(entry);
    if (session.history.length > MAX_HISTORY_ENTRIES) {
      session.history.splice(0, session.history.length - MAX_HISTORY_ENTRIES);
    }
    session.updatedAt = Date.now();
  }

  #extractToolName(parsed: DynamicRecord): string | null {
    if (parsed.type === "tool_call") {
      if (isString(parsed.toolName) && parsed.toolName.trim().length > 0) {
        return parsed.toolName.trim();
      }
      if (isString(parsed.tool) && parsed.tool.trim().length > 0) {
        return parsed.tool.trim();
      }
      if (isString(parsed.name) && parsed.name.trim().length > 0) {
        return parsed.name.trim();
      }
      return "(missing_tool_name)";
    }
    if (parsed.type !== "final") {
      if (isString(parsed.toolName) && parsed.toolName.trim().length > 0) {
        return parsed.toolName.trim();
      }
      if (isString(parsed.tool) && parsed.tool.trim().length > 0) {
        return parsed.tool.trim();
      }
    }
    return null;
  }

  #extractToolArgs(parsed: DynamicRecord): DynamicRecord {
    if (isDynamicRecord(parsed.arguments)) return parsed.arguments;
    if (isDynamicRecord(parsed.args)) return parsed.args;
    if (isDynamicRecord(parsed.input)) return parsed.input;
    return {};
  }

  async #executeAllowedTool(
    session: BuilderSessionState,
    toolName: KbBuilderToolName,
    rawArgs: DynamicRecord,
  ): Promise<{ redactedToolOutput: DynamicRecord; summary: string }> {
    switch (toolName) {
      case "kb_inspect_environment": {
        const parsed = kbInspectEnvironmentArgsSchema.safeParse(rawArgs);
        if (!parsed.success) {
          const err = redactStringsForLlm({
            ok: false,
            error: `Invalid arguments for kb_inspect_environment: ${formatZodIssues(parsed.error.issues)}`,
          });
          session.totalRedactedCount += err.redactedCount;
          return { redactedToolOutput: err.value, summary: "Environment inspection failed validation." };
        }
        const report = await inspectKnowledgeEnvironment({
          db: this.#db,
          onnxManager: this.#onnxManager,
          activeModelIsLocal: session.lastModelIsLocal,
          scanSessionId: parsed.data.scanSessionId ?? session.scanSessionId ?? undefined,
          pdfjsResourcesDir: this.#pdfjsResourcesDir,
        });
        const redacted = redactStringsForLlm({ ok: true, report });
        session.totalRedactedCount += redacted.redactedCount;
        return {
          redactedToolOutput: redacted.value,
          summary: `Inspected environment (embedding=${report.recommendedEmbeddingMode}, ocr=${report.recommendedOcrMode}, rerank=${report.recommendedRerankMode}).`,
        };
      }

      case "kb_scan_source": {
        const parsed = kbScanSourceArgsSchema.safeParse(rawArgs);
        if (!parsed.success) {
          const err = redactStringsForLlm({
            ok: false,
            error: `Invalid arguments for kb_scan_source: ${formatZodIssues(parsed.error.issues)}`,
          });
          session.totalRedactedCount += err.redactedCount;
          return { redactedToolOutput: err.value, summary: "Source scan failed validation." };
        }
        try {
          const scanResult = await this.#scanner.scanSource(parsed.data);
          session.scanSessionId = scanResult.scanSessionId;
          const redacted = redactStringsForLlm({ ok: true, scanResult });
          session.totalRedactedCount += redacted.redactedCount;
          return {
            redactedToolOutput: redacted.value,
            summary: `Scanned ${scanResult.rootLabel}: ${scanResult.admittedCount} admitted files (${scanResult.dedupSavedBytes} dedup saved bytes).`,
          };
        } catch (error) {
          const err = redactStringsForLlm({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
          session.totalRedactedCount += err.redactedCount;
          return { redactedToolOutput: err.value, summary: "Source scan failed." };
        }
      }

      case "kb_sample_scanned_files": {
        const parsed = kbSampleScannedFilesArgsSchema.safeParse(rawArgs);
        if (!parsed.success) {
          const err = redactStringsForLlm({
            ok: false,
            error: `Invalid arguments for kb_sample_scanned_files: ${formatZodIssues(parsed.error.issues)}`,
          });
          session.totalRedactedCount += err.redactedCount;
          return { redactedToolOutput: err.value, summary: "File sampling failed validation." };
        }
        try {
          const sampleResult = await this.#scanner.sampleScannedFiles(parsed.data, {
            disclosedFileRefs: session.disclosedFileRefs,
            activeModelIsLocal: session.lastModelIsLocal,
            modelLabel: session.modelLabel,
          });
          const redacted = redactStringsForLlm({ ok: true, sampleResult });
          session.totalRedactedCount += sampleResult.totalRedactedCount + redacted.redactedCount;
          return {
            redactedToolOutput: redacted.value,
            summary: `Sampled ${sampleResult.samples.length} files (${session.disclosedFileRefs.size} total disclosed).`,
          };
        } catch (error) {
          const err = redactStringsForLlm({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
          session.totalRedactedCount += err.redactedCount;
          return { redactedToolOutput: err.value, summary: "File sampling failed." };
        }
      }

      case "kb_propose_build_plan": {
        try {
          const plan = validateProposedBuildPlan(rawArgs, this.#db);
          session.latestPlan = plan;
          this.#safeEmit({ type: "plan_ready", sessionId: session.sessionId, plan });
          const redacted = redactStringsForLlm({
            ok: true,
            planId: plan.planId,
            baseCount: plan.bases.length,
            itemCount: plan.items.length,
            summary: plan.summary,
          });
          session.totalRedactedCount += redacted.redactedCount;
          return {
            redactedToolOutput: redacted.value,
            summary: `Proposed build plan ${plan.planId} (${plan.bases.length} base(s), ${plan.items.length} item(s)).`,
          };
        } catch (error) {
          const errMsg = error instanceof Error ? error.message : String(error);
          const redacted = redactStringsForLlm({
            ok: false,
            error: errMsg,
          });
          session.totalRedactedCount += redacted.redactedCount;
          return {
            redactedToolOutput: redacted.value,
            summary: `Rejected invalid build plan: ${redactTextForLlm(errMsg).text}`,
          };
        }
      }
    }
  }

  #buildStepPrompt(session: BuilderSessionState): string {
    const toolGuide = KB_BUILDER_TOOL_DEFINITIONS.map(
      (tool) => `- ${tool.name}: ${tool.description}\n  arguments: ${tool.argumentGuide}`,
    ).join("\n");

    const existingBases = this.#db.listBases().map((base) => ({
      id: base.id,
      name: base.name,
      embeddingMode: base.embeddingMode,
      docCount: base.docCount,
    }));

    const historyBlock = session.history.map((entry) => `[${entry.role.toUpperCase()}]\n${entry.content}`).join("\n\n");

    return [
      "You are the Knowledge Base Builder planner for crew bot.",
      "You have NO shell, NO file write/delete tools, NO network tools, and NO apply-plan execution tool.",
      "You may ONLY call the exact 4 tools listed below by returning a single JSON object:",
      '  Tool call: { "type": "tool_call", "toolName": "<tool>", "arguments": { ... } }',
      '  Final reply: { "type": "final", "reply": "<concise response to user>" }',
      "",
      "Allowed tools:",
      toolGuide,
      "",
      "Strict security & privacy rules:",
      "1. Never invent or include filesystem path fields (path, absPath, filePath, rootPath, dir, etc.) or external channel fields inside kb_propose_build_plan.",
      "2. Only reference admitted fileRefId values returned by kb_scan_source.",
      "3. Only call kb_sample_scanned_files on ambiguous files when Pass 1 metadata is insufficient.",
      "4. External IM channel bindings are configured separately by the user after plan review, never inside KbBuildPlan.",
      "",
      `Existing knowledge bases: ${JSON.stringify(existingBases)}`,
      ...(session.scanSessionId ? [`Active scanSessionId: ${session.scanSessionId}`] : []),
      "",
      "Conversation & tool history:",
      historyBlock,
    ].join("\n");
  }

  #safeEmit(event: KbBuilderEvent): void {
    try {
      this.#emitEvent(event);
    } catch (error) {
      logger.warn("Failed to emit KB builder session event.", {
        type: event.type,
        sessionId: event.sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
