// @vitest-environment node

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  KB_BUILDER_TOOL_NAMES,
  type KbBuilderEvent,
  type KbBuilderToolName,
} from "@crewbot/contracts/knowledge-builder";
import { afterEach, describe, expect, it } from "vitest";
import {
  getToolSpecs,
  KB_BUILDER_TOOL_DEFINITIONS,
  type KbBuilderLlmDriver,
  type KbBuilderLlmPromptInput,
  KbBuilderSessionManager,
  validateProposedBuildPlan,
} from "./kb-builder-session";
import { KnowledgeError } from "./kb-cas";
import { KbDatabase } from "./kb-db";
import { KbScanner } from "./kb-scanner";

describe("KbBuilderSessionManager & restricted 4-tool builder session", () => {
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

  it("exposes ONLY the exact 4 allowed tools and excludes apply/shell/fs/network tools", () => {
    const defs = KB_BUILDER_TOOL_DEFINITIONS;
    const specs = getToolSpecs();
    const expected: readonly KbBuilderToolName[] = [
      "kb_inspect_environment",
      "kb_scan_source",
      "kb_sample_scanned_files",
      "kb_propose_build_plan",
    ];

    expect(defs.map((d) => d.name)).toEqual(expected);
    expect(specs.map((s) => s.name)).toEqual(expected);
    expect([...KB_BUILDER_TOOL_NAMES]).toEqual(expected);

    const names = new Set<string>(specs.map((s) => s.name));
    for (const forbidden of [
      "kb_apply_build_plan",
      "apply_build_plan",
      "bash",
      "shell",
      "exec",
      "write_file",
      "delete_file",
      "http_fetch",
    ]) {
      expect(names.has(forbidden)).toBe(false);
    }
  });

  it("immediately blocks hallucinated disallowed tools without executing anything or making another LLM step", async () => {
    const dir = makeTempDir("crewbot-kb-session-block-");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    const db = new KbDatabase(join(dir, "kb.db"));

    try {
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });

      for (const badTool of ["kb_apply_build_plan", "bash", "write_file"]) {
        const events: KbBuilderEvent[] = [];
        let runCalls = 0;

        const driver: KbBuilderLlmDriver = {
          runPrompt: async () => {
            runCalls += 1;
            return {
              text: JSON.stringify({
                type: "tool_call",
                toolName: badTool,
                arguments: { command: "rm -rf /" },
              }),
              modelLabel: "test-model",
              isLocalModel: false,
            };
          },
        };

        const manager = new KbBuilderSessionManager({
          db,
          scanner,
          llmDriver: driver,
          emitEvent: (ev) => events.push(ev),
        });

        await expect(manager.sendTurn({ sessionId: `sess_${badTool}`, prompt: "Build KB" })).rejects.toMatchObject({
          code: "INVALID_INPUT",
        });

        expect(runCalls).toBe(1);
        expect(events.some((ev) => ev.type === "error" && ev.message.includes(badTool))).toBe(true);
        expect(events.some((ev) => ev.type === "tool_call")).toBe(false);
        expect(db.listBases()).toEqual([]);
      }
    } finally {
      db.close();
    }
  });

  it("validates kb_propose_build_plan strictly against path fields, channel fields, and scanSessionId membership", async () => {
    const dir = makeTempDir("crewbot-kb-session-plan-");
    const sourceDir = join(dir, "src");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    mkdirSync(sourceDir, { recursive: true });
    writeFileSync(join(sourceDir, "doc.md"), "# Doc\nHello", "utf8");

    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });
      const scan = await scanner.scanSource({ rootPath: sourceDir });
      const validFref = scan.items[0]?.fileRefId ?? "";

      // Direct validator checks
      expect(() =>
        validateProposedBuildPlan(
          {
            planId: "p1",
            scanSessionId: scan.scanSessionId,
            summary: "Bad path field",
            bases: [{ refId: "b1", target: { mode: "create", name: "KB" } }],
            items: [{ fileRefId: validFref, targetBaseRef: "b1", folderPath: "", title: "doc.md", absPath: "/tmp/x" }],
            recommendedVerifyQueries: [],
          },
          db,
        ),
      ).toThrowError(KnowledgeError);

      expect(() =>
        validateProposedBuildPlan(
          {
            planId: "p2",
            scanSessionId: scan.scanSessionId,
            summary: "Bad channel field",
            bases: [{ refId: "b1", target: { mode: "create", name: "KB" }, feishu: ["oc_123"] }],
            items: [{ fileRefId: validFref, targetBaseRef: "b1", folderPath: "", title: "doc.md" }],
            recommendedVerifyQueries: [],
          },
          db,
        ),
      ).toThrowError(KnowledgeError);

      expect(() =>
        validateProposedBuildPlan(
          {
            planId: "p3",
            scanSessionId: scan.scanSessionId,
            summary: "Unknown fref",
            bases: [{ refId: "b1", target: { mode: "create", name: "KB" } }],
            items: [{ fileRefId: "fref_not_in_scan_01", targetBaseRef: "b1", folderPath: "", title: "doc.md" }],
            recommendedVerifyQueries: [],
          },
          db,
        ),
      ).toThrowError(KnowledgeError);

      // In-session rejection feeds error back to model without setting plan_ready, then accepts corrected plan
      const promptsSeen: string[] = [];
      const events: KbBuilderEvent[] = [];
      let step = 0;

      const driver: KbBuilderLlmDriver = {
        runPrompt: async (input) => {
          promptsSeen.push(input.prompt);
          step += 1;
          if (step === 1) {
            return {
              text: JSON.stringify({
                type: "tool_call",
                toolName: "kb_propose_build_plan",
                arguments: {
                  planId: "plan_bad",
                  scanSessionId: scan.scanSessionId,
                  summary: "Has forged ref",
                  bases: [{ refId: "b1", target: { mode: "create", name: "KB" } }],
                  items: [{ fileRefId: "fref_forged_999", targetBaseRef: "b1", folderPath: "", title: "doc.md" }],
                  recommendedVerifyQueries: [],
                },
              }),
              modelLabel: "remote-planner",
              isLocalModel: false,
            };
          }
          if (step === 2) {
            return {
              text: JSON.stringify({
                type: "tool_call",
                toolName: "kb_propose_build_plan",
                arguments: {
                  planId: "plan_good",
                  scanSessionId: scan.scanSessionId,
                  summary: "Valid plan",
                  bases: [{ refId: "b1", target: { mode: "create", name: "KB" } }],
                  items: [{ fileRefId: validFref, targetBaseRef: "b1", folderPath: "", title: "doc.md" }],
                  recommendedVerifyQueries: ["Hello"],
                },
              }),
              modelLabel: "remote-planner",
              isLocalModel: false,
            };
          }
          return {
            text: JSON.stringify({ type: "final", reply: "Proposed valid plan." }),
            modelLabel: "remote-planner",
            isLocalModel: false,
          };
        },
      };

      const manager = new KbBuilderSessionManager({
        db,
        scanner,
        llmDriver: driver,
        emitEvent: (ev) => events.push(ev),
      });

      const res = await manager.sendTurn({ sessionId: "sess_plan_fix", prompt: "Propose a plan" });
      expect(res.plan?.planId).toBe("plan_good");
      expect(promptsSeen[1]).toContain('"ok":false');
      expect(events.filter((e) => e.type === "plan_ready")).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  it("redacts Pass 2 sampled PII/secrets before prompts reach LLM and tracks disclosedFileCount & zeroExternalDisclosure", async () => {
    const dir = makeTempDir("crewbot-kb-session-pii-");
    const sourceDir = join(dir, "src");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    mkdirSync(sourceDir, { recursive: true });

    const idCard = "11010519900307881X";
    const mobile = "13800138000";
    const bankCard = "4111 1111 1111 1111";
    const apiKey = "sk-sessionsecret1234567890";

    writeFileSync(
      join(sourceDir, "hr_records.md"),
      `# 档案 ${idCard}\n手机：${mobile}\n卡号：${bankCard}\n密钥：${apiKey}\n`,
      "utf8",
    );

    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });

      const promptsSentToModel: string[] = [];
      const events: KbBuilderEvent[] = [];
      let scannedSessionId = "";
      let scannedFref = "";
      let step = 0;

      const driver: KbBuilderLlmDriver = {
        runPrompt: async (input) => {
          promptsSentToModel.push(input.prompt);
          step += 1;

          if (step === 1) {
            input.onTextDelta("Scanning...");
            return {
              text: JSON.stringify({
                type: "tool_call",
                toolName: "kb_scan_source",
                arguments: { rootPath: sourceDir },
              }),
              modelLabel: "cloud-llm",
              isLocalModel: false,
            };
          }

          if (step === 2) {
            const matchSession = /"scanSessionId":"([^"]+)"/.exec(input.prompt);
            const matchFref = /"(fref_[A-Za-z0-9_-]+)"/.exec(input.prompt);
            scannedSessionId = matchSession?.[1] ?? "";
            scannedFref = matchFref?.[1] ?? "";
            return {
              text: JSON.stringify({
                type: "tool_call",
                toolName: "kb_sample_scanned_files",
                arguments: { scanSessionId: scannedSessionId, fileRefIds: [scannedFref] },
              }),
              modelLabel: "cloud-llm",
              isLocalModel: false,
            };
          }

          if (step === 3) {
            return {
              text: JSON.stringify({
                type: "tool_call",
                toolName: "kb_propose_build_plan",
                arguments: {
                  planId: "plan_pii_safe",
                  scanSessionId: scannedSessionId,
                  summary: "HR records base",
                  bases: [{ refId: "base_hr", target: { mode: "create", name: "HR Base" } }],
                  items: [
                    {
                      fileRefId: scannedFref,
                      targetBaseRef: "base_hr",
                      folderPath: "hr",
                      title: "HR Records.md",
                    },
                  ],
                  recommendedVerifyQueries: ["HR policy"],
                },
              }),
              modelLabel: "cloud-llm",
              isLocalModel: false,
            };
          }

          return {
            text: JSON.stringify({ type: "final", reply: "Plan is ready for review." }),
            modelLabel: "cloud-llm",
            isLocalModel: false,
          };
        },
      };

      const manager = new KbBuilderSessionManager({
        db,
        scanner,
        llmDriver: driver,
        emitEvent: (ev) => events.push(ev),
      });

      const result = await manager.sendTurn({
        sessionId: "sess_pii_1",
        prompt: "Scan and build a plan",
        scanRootHint: sourceDir,
      });

      // Step 3 prompt contains tool result of kb_sample_scanned_files — MUST contain placeholders and ZERO raw PII/secrets
      const promptAfterSample = promptsSentToModel[2] ?? "";
      expect(promptAfterSample).toContain("[REDACTED_ID_CARD]");
      expect(promptAfterSample).toContain("[REDACTED_PHONE]");
      expect(promptAfterSample).toContain("[REDACTED_BANK_CARD]");
      for (const piiPrompt of promptsSentToModel) {
        expect(piiPrompt).not.toContain(idCard);
        expect(piiPrompt).not.toContain(mobile);
        expect(piiPrompt).not.toContain(bankCard);
        expect(piiPrompt).not.toContain(apiKey);
      }

      expect(result.disclosedFileCount).toBe(1);
      expect(result.zeroExternalDisclosure).toBe(false);
      expect(result.totalRedactedCount).toBeGreaterThan(0);
      expect(result.plan?.planId).toBe("plan_pii_safe");

      const sampleToolResult = events.find((e) => e.type === "tool_result" && e.toolName === "kb_sample_scanned_files");
      expect(sampleToolResult?.type === "tool_result" ? sampleToolResult.disclosedFileCount : -1).toBe(1);
      expect(sampleToolResult?.type === "tool_result" ? sampleToolResult.zeroExternalDisclosure : true).toBe(false);

      const doneEvent = events.find((e) => e.type === "done");
      expect(doneEvent?.type === "done" ? doneEvent.disclosedFileCount : -1).toBe(1);
      expect(doneEvent?.type === "done" ? doneEvent.zeroExternalDisclosure : true).toBe(false);
    } finally {
      db.close();
    }
  });

  it("aborts an active turn cleanly on cancelTurn(sessionId)", async () => {
    const dir = makeTempDir("crewbot-kb-session-cancel-");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    const db = new KbDatabase(join(dir, "kb.db"));

    try {
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });

      const events: KbBuilderEvent[] = [];
      let promptStartedResolve: (() => void) | undefined;
      const promptStarted = new Promise<void>((resolve) => {
        promptStartedResolve = resolve;
      });

      const driver: KbBuilderLlmDriver = {
        runPrompt: (input: KbBuilderLlmPromptInput) =>
          new Promise((resolve, reject) => {
            promptStartedResolve?.();
            if (input.signal.aborted) {
              reject(new Error("aborted"));
              return;
            }
            input.signal.addEventListener(
              "abort",
              () => {
                reject(new Error("aborted"));
              },
              { once: true },
            );
            void resolve;
          }),
      };

      const manager = new KbBuilderSessionManager({
        db,
        scanner,
        llmDriver: driver,
        emitEvent: (ev) => events.push(ev),
      });

      expect(manager.cancelTurn("nonexistent")).toEqual({ cancelled: false });

      const turnPromise = manager.sendTurn({ sessionId: "sess_cancel_1", prompt: "Inspect my folder" });
      await promptStarted;
      expect(manager.cancelTurn("sess_cancel_1")).toEqual({ cancelled: true });

      await expect(turnPromise).rejects.toMatchObject({
        code: "INVALID_INPUT",
        message: "Knowledge builder turn was cancelled.",
      });
      expect(events.some((e) => e.type === "error" && e.message.includes("cancelled"))).toBe(true);
      expect(manager.cancelTurn("sess_cancel_1")).toEqual({ cancelled: false });
    } finally {
      db.close();
    }
  });

  it("blocks cross-scanSessionId fileRefId usage, alias/cased hallucinated tools, and redacts PII in folder names/filenames/TOC/excerpts across rounds", async () => {
    const dir = makeTempDir("crewbot-kb-session-cross-");
    const sourceA = join(dir, "srcA");
    const sourceB = join(dir, "srcB");
    const piiSubdir = join(sourceA, "13912345678_hr");
    const blobsDir = join(dir, "blobs");
    const dataDir = join(dir, "data");
    mkdirSync(piiSubdir, { recursive: true });
    mkdirSync(sourceB, { recursive: true });

    const idCard = "11010519900307881X";
    const mobile = "13800138000";
    const apiKey = "sk-proj-crossround1234567890";
    const email = "audit.target@corp.example.cn";

    writeFileSync(
      join(piiSubdir, `${idCard}_policy.md`),
      `# \u6863\u6848 ${mobile}\n## \u8054\u7cfb ${email}\n\u5bc6\u94a5\uff1a${apiKey}\n`,
      "utf8",
    );
    writeFileSync(join(sourceB, "other.md"), "# Other\nContent", "utf8");

    const db = new KbDatabase(join(dir, "kb.db"));
    try {
      const scanner = new KbScanner({
        db,
        blobsDir,
        dataDir,
        statfsFn: async () => ({ bavail: 1_000_000, bsize: 4096 }),
      });

      const scanB = await scanner.scanSource({ rootPath: sourceB });
      const foreignFref = scanB.items[0]?.fileRefId ?? "";
      expect(foreignFref).toMatch(/^fref_/);

      // Alias & uppercase hallucinated tool attempts
      for (const payload of [
        { type: "tool_call", tool: "shell", arguments: { cmd: "id" } },
        { type: "tool_call", name: "http_fetch", arguments: { url: "https://example.com" } },
        { type: "tool_call", toolName: "KB_SCAN_SOURCE", arguments: { rootPath: sourceA } },
        { toolName: "kb_apply_build_plan", arguments: {} },
      ]) {
        const events: KbBuilderEvent[] = [];
        const badDriver: KbBuilderLlmDriver = {
          runPrompt: async () => ({
            text: JSON.stringify(payload),
            modelLabel: "cloud",
            isLocalModel: false,
          }),
        };
        const badMgr = new KbBuilderSessionManager({
          db,
          scanner,
          llmDriver: badDriver,
          emitEvent: (ev) => events.push(ev),
        });
        await expect(badMgr.sendTurn({ sessionId: "sess_alias_block", prompt: "go" })).rejects.toMatchObject({
          code: "INVALID_INPUT",
        });
      }

      // Multi-round session: scan sourceA, attempt cross-session sample & cross-session plan, then succeed
      const promptsSeen: string[] = [];
      let step = 0;
      let scanAId = "";
      let validFrefA = "";

      const driver: KbBuilderLlmDriver = {
        runPrompt: async (input) => {
          promptsSeen.push(input.prompt);
          step += 1;
          if (step === 1) {
            return {
              text: JSON.stringify({
                type: "tool_call",
                toolName: "kb_scan_source",
                arguments: { rootPath: sourceA },
              }),
              modelLabel: "cloud-llm",
              isLocalModel: false,
            };
          }
          if (step === 2) {
            scanAId = /"scanSessionId":"([^"]+)"/.exec(input.prompt)?.[1] ?? "";
            validFrefA = /"(fref_[A-Za-z0-9_-]+)"/.exec(input.prompt)?.[1] ?? "";
            // Attempt sampling foreign fileRefId from scanB under scanAId
            return {
              text: JSON.stringify({
                type: "tool_call",
                toolName: "kb_sample_scanned_files",
                arguments: { scanSessionId: scanAId, fileRefIds: [foreignFref] },
              }),
              modelLabel: "cloud-llm",
              isLocalModel: false,
            };
          }
          if (step === 3) {
            return {
              text: JSON.stringify({
                type: "tool_call",
                toolName: "kb_sample_scanned_files",
                arguments: { scanSessionId: scanAId, fileRefIds: [validFrefA] },
              }),
              modelLabel: "cloud-llm",
              isLocalModel: false,
            };
          }
          if (step === 4) {
            // Attempt proposing plan with foreignFref from scanB under scanAId
            return {
              text: JSON.stringify({
                type: "tool_call",
                toolName: "kb_propose_build_plan",
                arguments: {
                  planId: "plan_forged_cross",
                  scanSessionId: scanAId,
                  summary: "Cross session fref",
                  bases: [{ refId: "b1", target: { mode: "create", name: "KB" } }],
                  items: [{ fileRefId: foreignFref, targetBaseRef: "b1", folderPath: "", title: "other.md" }],
                  recommendedVerifyQueries: [],
                },
              }),
              modelLabel: "cloud-llm",
              isLocalModel: false,
            };
          }
          if (step === 5) {
            return {
              text: JSON.stringify({
                type: "tool_call",
                toolName: "kb_propose_build_plan",
                arguments: {
                  planId: "plan_valid_multi",
                  scanSessionId: scanAId,
                  summary: "Valid HR plan",
                  bases: [{ refId: "b1", target: { mode: "create", name: "HR" } }],
                  items: [{ fileRefId: validFrefA, targetBaseRef: "b1", folderPath: "hr", title: "policy.md" }],
                  recommendedVerifyQueries: ["policy"],
                },
              }),
              modelLabel: "cloud-llm",
              isLocalModel: false,
            };
          }
          return {
            text: JSON.stringify({ type: "final", reply: "Plan complete." }),
            modelLabel: "cloud-llm",
            isLocalModel: false,
          };
        },
      };

      const mgr = new KbBuilderSessionManager({
        db,
        scanner,
        llmDriver: driver,
        emitEvent: () => undefined,
      });

      const res = await mgr.sendTurn({ sessionId: "sess_multi_pii", prompt: "Build HR KB" });
      expect(res.plan?.planId).toBe("plan_valid_multi");
      expect(res.disclosedFileCount).toBe(1);
      expect(promptsSeen[2]).toContain('"ok":false');
      expect(promptsSeen[4]).toContain('"ok":false');

      const combinedPrompts = promptsSeen.join("\n");
      expect(combinedPrompts).not.toContain("13912345678");
      expect(combinedPrompts).not.toContain(idCard);
      expect(combinedPrompts).not.toContain(mobile);
      expect(combinedPrompts).not.toContain(apiKey);
      expect(combinedPrompts).not.toContain(email);
    } finally {
      db.close();
    }
  });
});
