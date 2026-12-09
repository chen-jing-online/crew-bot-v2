import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  KB_BUILDER_LIMITS,
  type KbBuilderEvent,
  type KbBuildProgressEvent,
} from "@crewbot/contracts/knowledge-builder";
import { KbBuildRunner } from "../src/backend/knowledge/kb-build-runner";
import { type KbBuilderLlmDriver, KbBuilderSessionManager } from "../src/backend/knowledge/kb-builder-session";
import { resolveBlobAbsPath, sha256Hex } from "../src/backend/knowledge/kb-cas";
import { KbDatabase } from "../src/backend/knowledge/kb-db";
import { KbIndexer } from "../src/backend/knowledge/kb-indexer";
import { KbScanner } from "../src/backend/knowledge/kb-scanner";
import { searchKnowledgeHybrid } from "../src/backend/knowledge/kb-search";

interface E2eCheckRecord {
  name: string;
  passed: boolean;
  detail: string;
}

const OUT_DIR = join(process.cwd(), ".crewbot-build");
const REPORT_PATH = join(OUT_DIR, "kb-builder-e2e.json");

const checks: E2eCheckRecord[] = [];
function recordCheck(name: string, passed: boolean, detail: string): void {
  checks.push({ name, passed, detail });
}

const tempRoot = mkdtempSync(join(tmpdir(), "crewbot-kb-builder-e2e-"));
const sourceDir = join(tempRoot, "source-corpus");
const blobsDir = join(tempRoot, "blobs");
const dataDir = join(tempRoot, "data");
const dbPath = join(tempRoot, "kb.db");

let db: KbDatabase | null = null;

try {
  mkdirSync(join(sourceDir, "hr"), { recursive: true });
  mkdirSync(join(sourceDir, "finance"), { recursive: true });
  mkdirSync(join(sourceDir, "engineering"), { recursive: true });
  mkdirSync(blobsDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });

  const idCard = "11010519900307881X";
  const mobile = "13800138000";
  const secretKey = "sk-e2esecret1234567890";

  const fileSpecs = [
    {
      relPath: "hr/onboarding.md",
      folderPath: "hr",
      title: "onboarding.md",
      content: `# 员工入职指南\n入职流程包括工卡领取、门禁开通与保密承诺签署。\n联系人身份证：${idCard}，手机：${mobile}\n`,
    },
    {
      relPath: "finance/expense.md",
      folderPath: "finance",
      title: "expense.md",
      content: `# 差旅报销制度\n差旅报销须在返回后十五个工作日内提交电子发票与行程单。\n测试密钥：${secretKey}\n`,
    },
    {
      relPath: "engineering/deploy.md",
      folderPath: "engineering",
      title: "deploy.md",
      content: "# 生产发布规范\n生产环境发布必须经过灰度验证、回滚预案评审与值班确认。\n",
    },
  ] as const;

  const initialHashes = new Map<string, string>();
  for (const spec of fileSpecs) {
    const absPath = join(sourceDir, spec.relPath);
    writeFileSync(absPath, spec.content, "utf8");
    initialHashes.set(absPath, sha256Hex(readFileSync(absPath)));
  }

  db = new KbDatabase(dbPath);
  const scanner = new KbScanner({
    db,
    blobsDir,
    dataDir,
    statfsFn: async () => ({ bavail: 2_000_000, bsize: 4096 }),
  });

  // 1. Direct Pass 1 scan check
  const directScan = await scanner.scanSource({ rootPath: sourceDir });
  const directScanJson = JSON.stringify(directScan);
  const pass1Ok =
    directScan.admittedCount === 3 &&
    !directScanJson.includes("absPath") &&
    !directScanJson.includes(idCard) &&
    !directScanJson.includes(mobile) &&
    !directScanJson.includes(secretKey) &&
    !directScanJson.includes("保密承诺签署");
  recordCheck("pass1_scan_privacy", pass1Ok, `admitted=${directScan.admittedCount}`);

  // 2. Direct Pass 2 sampling & PII redaction check
  const directSample = await scanner.sampleScannedFiles(
    {
      scanSessionId: directScan.scanSessionId,
      fileRefIds: directScan.items.map((item) => item.fileRefId),
    },
    { activeModelIsLocal: false, modelLabel: "e2e-remote-model" },
  );
  const directSampleJson = JSON.stringify(directSample);
  const sampleOk =
    directSample.disclosedFileCount === 3 &&
    directSample.zeroExternalDisclosure === false &&
    directSample.totalRedactedCount >= 3 &&
    directSampleJson.includes("[REDACTED_ID_CARD]") &&
    directSampleJson.includes("[REDACTED_PHONE]") &&
    !directSampleJson.includes(idCard) &&
    !directSampleJson.includes(mobile) &&
    !directSampleJson.includes(secretKey);
  recordCheck(
    "pass2_sample_redaction",
    sampleOk,
    `disclosed=${directSample.disclosedFileCount}, redacted=${directSample.totalRedactedCount}`,
  );

  // 3. Restricted 4-tool builder session
  const promptsToLlm: string[] = [];
  const builderEvents: KbBuilderEvent[] = [];
  let step = 0;
  let sessionScanId = "";
  let sessionFrefs: string[] = [];

  const llmDriver: KbBuilderLlmDriver = {
    runPrompt: async (input) => {
      promptsToLlm.push(input.prompt);
      step += 1;

      if (step === 1) {
        return {
          text: JSON.stringify({
            type: "tool_call",
            toolName: "kb_inspect_environment",
            arguments: {},
          }),
          modelLabel: "e2e-planner",
          isLocalModel: false,
        };
      }
      if (step === 2) {
        return {
          text: JSON.stringify({
            type: "tool_call",
            toolName: "kb_scan_source",
            arguments: { rootPath: sourceDir },
          }),
          modelLabel: "e2e-planner",
          isLocalModel: false,
        };
      }
      if (step === 3) {
        const scanMatch = /"scanSessionId":"([^"]+)"/.exec(input.prompt);
        sessionScanId = scanMatch?.[1] ?? "";
        const frefMatches = [...input.prompt.matchAll(/"(fref_[A-Za-z0-9_-]+)"/g)].map((m) => m[1] ?? "");
        sessionFrefs = [...new Set(frefMatches)];
        return {
          text: JSON.stringify({
            type: "tool_call",
            toolName: "kb_sample_scanned_files",
            arguments: { scanSessionId: sessionScanId, fileRefIds: sessionFrefs },
          }),
          modelLabel: "e2e-planner",
          isLocalModel: false,
        };
      }
      if (step === 4) {
        const itemsByScan = db?.getScanItemsByFrefs(sessionScanId, sessionFrefs) ?? [];
        return {
          text: JSON.stringify({
            type: "tool_call",
            toolName: "kb_propose_build_plan",
            arguments: {
              planId: "plan_e2e_001",
              scanSessionId: sessionScanId,
              summary: "Organize HR, finance, and engineering docs into one KB.",
              bases: [{ refId: "base_main", target: { mode: "create", name: "Company Knowledge E2E" } }],
              items: itemsByScan.map((it) => ({
                fileRefId: it.fileRefId,
                targetBaseRef: "base_main",
                folderPath: it.suggestedFolder,
                title: it.filename,
              })),
              recommendedVerifyQueries: ["入职流程 保密承诺", "差旅报销 电子发票", "生产环境 灰度验证"],
            },
          }),
          modelLabel: "e2e-planner",
          isLocalModel: false,
        };
      }
      return {
        text: JSON.stringify({ type: "final", reply: "Build plan proposed cleanly." }),
        modelLabel: "e2e-planner",
        isLocalModel: false,
      };
    },
  };

  const sessionManager = new KbBuilderSessionManager({
    db,
    scanner,
    llmDriver,
    emitEvent: (ev) => builderEvents.push(ev),
  });
  const turnResult = await sessionManager.sendTurn({
    sessionId: "kbs_e2e_1",
    prompt: "Analyze folder and propose a KB build plan.",
    scanRootHint: sourceDir,
  });

  const noRawPiiInLlmPrompts = promptsToLlm.every(
    (p) => !p.includes(idCard) && !p.includes(mobile) && !p.includes(secretKey),
  );
  const sessionOk =
    noRawPiiInLlmPrompts &&
    turnResult.plan !== null &&
    turnResult.plan.items.length === 3 &&
    turnResult.disclosedFileCount === 3 &&
    builderEvents.some((ev) => ev.type === "plan_ready");
  recordCheck(
    "builder_session_plan",
    sessionOk,
    `items=${turnResult.plan?.items.length ?? 0}, disclosed=${turnResult.disclosedFileCount}`,
  );
  assert.ok(turnResult.plan, "Expected non-null build plan from builder session");

  // 4. Apply build plan with real KbIndexer + searchKnowledgeHybrid
  const indexer = new KbIndexer({ db, blobsDir });
  const buildProgress: KbBuildProgressEvent[] = [];
  const activeDb = db;
  const runner = new KbBuildRunner({
    db: activeDb,
    blobsDir,
    dataDir,
    scanner,
    indexDocument: (docId) => indexer.enqueueDocument(docId),
    searchTest: (input) => searchKnowledgeHybrid(activeDb, input),
    emitProgress: (ev) => buildProgress.push(ev),
    statfsFn: async () => ({ bavail: 2_000_000, bsize: 4096 }),
  });

  const started = await runner.applyBuildPlan({ plan: turnResult.plan });
  const finished = await runner.awaitRun(started.run.buildId);
  const createdKbId = finished?.run.createdNewKbIds[0] ?? "";
  const createdBlobRelPaths = (finished?.items ?? [])
    .map((item) => item.blobRelPath)
    .filter((rel): rel is string => typeof rel === "string" && rel.length > 0);

  const buildOk =
    finished?.run.status === "completed" &&
    finished.run.completedItems === 3 &&
    createdKbId.length > 0 &&
    createdBlobRelPaths.length === 3 &&
    createdBlobRelPaths.every((rel) => existsSync(resolveBlobAbsPath(blobsDir, rel))) &&
    buildProgress.some((ev) => ev.status === "completed");
  recordCheck("build_runner_apply", buildOk, `status=${finished?.run.status ?? "null"}, kbId=${createdKbId}`);

  // 5. Smoke verification (3 core queries + 1 fixed out-of-KB unanswerable query)
  const verifyRes = await runner.verifyKnowledgeBuild(createdKbId, turnResult.plan.recommendedVerifyQueries);
  const coreResults = verifyRes.results.filter((r) => !r.isOutOfKb);
  const outResult = verifyRes.results.find((r) => r.isOutOfKb);
  const verifyOk =
    verifyRes.status === "verified" &&
    coreResults.length === 3 &&
    coreResults.every((r) => !r.notFound && r.hitCount >= 1) &&
    outResult !== undefined &&
    outResult.query === KB_BUILDER_LIMITS.fixedOutOfKbQuery &&
    outResult.notFound === true;
  recordCheck(
    "smoke_verify",
    verifyOk,
    `status=${verifyRes.status}, coreHits=${coreResults.filter((r) => !r.notFound).length}/3, outNotFound=${String(outResult?.notFound)}`,
  );

  // 6. Undo build run -> verify DB cleanup, CAS GC, and byte-identical original disk files
  const undoRes = await runner.undoBuildRun(started.run.buildId);
  const casAllRemoved = createdBlobRelPaths.every((rel) => !existsSync(resolveBlobAbsPath(blobsDir, rel)));
  const sourceFilesByteIdentical = [...initialHashes.entries()].every(
    ([absPath, hash]) => existsSync(absPath) && sha256Hex(readFileSync(absPath)) === hash,
  );
  const undoOk =
    undoRes.status === "undone" &&
    undoRes.deletedDocCount === 3 &&
    undoRes.deletedBaseCount === 1 &&
    undoRes.deletedCasCount === 3 &&
    db.getBase(createdKbId) === null &&
    casAllRemoved &&
    sourceFilesByteIdentical;
  recordCheck(
    "undo_and_zero_source_mutation",
    undoOk,
    `deletedDocs=${undoRes.deletedDocCount}, deletedCas=${undoRes.deletedCasCount}, sourceIntact=${sourceFilesByteIdentical}`,
  );
} finally {
  if (db) {
    try {
      db.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // Ignore checkpoint errors during teardown.
    }
    db.close();
  }
  try {
    rmSync(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  } catch {
    // Best-effort cleanup if Windows delays releasing WAL handles under Bun.
  }
}

mkdirSync(OUT_DIR, { recursive: true });
const failed = checks.filter((c) => !c.passed);
writeFileSync(
  REPORT_PATH,
  `${JSON.stringify({ passed: failed.length === 0, checks, generatedAt: new Date().toISOString() }, null, 2)}\n`,
  "utf8",
);

for (const check of checks) {
  process.stdout.write(`${check.passed ? "ok" : "FAILED"} ${check.name} (${check.detail})\n`);
}

assert.equal(failed.length, 0, `${failed.length} KB builder E2E checks failed; see ${REPORT_PATH}`);
