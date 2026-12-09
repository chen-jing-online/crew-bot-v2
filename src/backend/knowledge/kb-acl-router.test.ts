import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AgentSummary,
  type ConversationMessage,
  DEFAULT_AGENT_DEFAULTS,
  defaultProviderModel,
} from "@crewbot/contracts/ipc";
import type { KnowledgeSearchHit } from "@crewbot/contracts/knowledge";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { developerInstructions } from "../agent/developer-instructions";
import { discoverTools, resolveDeferredTool, visibleDynamicTools, visibleToolDefinitions } from "../agent/tool-catalog";
import {
  assertNotKnowledgeStoragePath,
  isPathInKnowledgeStorage,
  knowledgeStorageRoot,
  workspaceExcludedFolders,
} from "../agent/workspace-sandbox";
import { ChannelImages } from "../channel-images";
import { ChannelService } from "../channel-service";
import { claudeCrewBotTools } from "../claude-client";
import {
  claudeAccessInKnowledgeStorage,
  claudeKnowledgeHooks,
  claudeWorkspaceHooks,
} from "../claude-workspace-sandbox";
import { CrewBotDatabase } from "../crewbot-database";
import { MailboxStore } from "../mailbox-store";
import {
  hasAnyKnowledgeAccess,
  KB_HINT_MAX_DESCRIPTION_CHARS,
  KB_PERM_SEARCH,
  mergeRestrictedChannelIds,
  resolveEffectiveKbIds,
  resolveExternalMessagingChannelId,
  resolveMountedKnowledgeBases,
  type TurnKnowledgeScope,
} from "./kb-acl";
import { createKnowledgeAgentBridge } from "./kb-bridge";
import { chunkParsedPages } from "./kb-chunker";
import { KbDatabase } from "./kb-db";
import { buildKnowledgeToolDefinitions, executeKbTool, formatKbSearchDescription } from "./kb-tools";

describe("kb multi-dimensional ACL, 3-layer mount priority, dynamic tool middleware & taint propagation", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  function setupFixture() {
    const dir = mkdtempSync(join(tmpdir(), "crewbot-kb-acl-"));
    tempDirs.push(dir);
    const db = new KbDatabase(join(dir, "kb.db"));

    const kbPublic = db.createBase({
      name: "公开制度手册",
      description: "包含公司差旅报销、考勤休假与办公规范等全体员工可查制度。",
    });
    const kbSecret = db.createBase({
      name: "薪酬机密库",
      description: "高管薪酬方案与期权授予机密档案，仅限授权人事助手查阅。",
    });
    const kbDefaultOpen = db.createBase({
      name: "个人常用笔记",
      description: "个人工作方法论与日常项目复盘笔记，".repeat(20),
      defaultOpen: true,
    });

    db.ensureFolder(kbPublic.id, "财务制度");
    const pubDoc = db.createDocumentRecord({
      kbId: kbPublic.id,
      path: "财务制度/公开报销手册.pdf",
      title: "公开报销手册.pdf",
      sourceKind: "upload",
      blobRelPath: `cas/p1/p1.pdf`,
      mimeType: "application/pdf",
      byteSize: 100,
      contentHash: "p1",
    });
    const pubChunked = chunkParsedPages([{ pageNumber: 5, text: "公开规则：差旅发票须在30日内上传。" }], {
      docId: pubDoc.id,
    });
    db.replaceDocumentIndex(pubDoc.id, {
      status: "ready",
      totalPages: 10,
      noTextPages: 0,
      errorMessage: null,
      tocNodes: pubChunked.tocNodes,
      chunks: pubChunked.chunks,
    });

    const secDoc = db.createDocumentRecord({
      kbId: kbSecret.id,
      path: "高管薪资绝密.md",
      title: "高管薪资绝密.md",
      sourceKind: "note",
      blobRelPath: `cas/s1/s1.md`,
      mimeType: "text/markdown",
      byteSize: 100,
      contentHash: "s1",
    });
    const secChunked = chunkParsedPages([{ pageNumber: 1, text: "机密条款：高管薪酬方案保密等级为绝密。" }], {
      docId: secDoc.id,
    });
    db.replaceDocumentIndex(secDoc.id, {
      status: "ready",
      totalPages: 1,
      noTextPages: 0,
      errorMessage: null,
      tocNodes: secChunked.tocNodes,
      chunks: secChunked.chunks,
    });

    const personalDoc = db.createDocumentRecord({
      kbId: kbDefaultOpen.id,
      path: "复盘模板.md",
      title: "复盘模板.md",
      sourceKind: "note",
      blobRelPath: `cas/d1/d1.md`,
      mimeType: "text/markdown",
      byteSize: 80,
      contentHash: "d1",
    });
    const personalChunked = chunkParsedPages([{ pageNumber: 1, text: "每周五下午梳理本周交付项与阻塞原因。" }], {
      docId: personalDoc.id,
    });
    db.replaceDocumentIndex(personalDoc.id, {
      status: "ready",
      totalPages: 1,
      noTextPages: 0,
      errorMessage: null,
      tocNodes: personalChunked.tocNodes,
      chunks: personalChunked.chunks,
    });

    return { dir, db, kbPublic, kbSecret, kbDefaultOpen, pubDoc, secDoc, personalDoc };
  }

  it("enforces Fail-Closed defaults across bots, external IM groups, desktop channels, and 3-layer mount priority", () => {
    const { db, kbPublic, kbSecret, kbDefaultOpen } = setupFixture();
    try {
      db.setBotKbs({ botId: "bot_b", kbIds: [kbPublic.id, kbSecret.id] });

      // Untainted 1:1 personal chat: (default_open ∪ botBound) applies when turnSelectedKbIds is omitted
      const botADefaultScope: TurnKnowledgeScope = {
        botId: "bot_a",
        channelId: null,
        channelType: null,
        restrictedChannelIds: [],
        turnSelectedKbIds: undefined,
      };
      expect(resolveEffectiveKbIds(db, botADefaultScope)).toEqual([kbDefaultOpen.id]);

      const botBDefaultScope: TurnKnowledgeScope = {
        botId: "bot_b",
        channelId: null,
        channelType: null,
        restrictedChannelIds: [],
        turnSelectedKbIds: undefined,
      };
      const botBEffective = resolveEffectiveKbIds(db, botBDefaultScope);
      expect(botBEffective).toHaveLength(3);
      expect(new Set(botBEffective)).toEqual(new Set([kbPublic.id, kbSecret.id, kbDefaultOpen.id]));

      // Explicit `selectedKbIds: []` cancels BOTH default_open and bot-bound KBs for that turn
      const cancelledScope: TurnKnowledgeScope = {
        botId: "bot_b",
        channelId: null,
        channelType: null,
        restrictedChannelIds: [],
        turnSelectedKbIds: [],
      };
      expect(resolveEffectiveKbIds(db, cancelledScope)).toEqual([]);
      expect(hasAnyKnowledgeAccess(db, cancelledScope)).toBe(false);
      expect(resolveMountedKnowledgeBases(db, cancelledScope)).toEqual([]);

      // Explicit `selectedKbIds` intersects with aclCeiling and never elevates an unauthorized KB
      expect(
        resolveEffectiveKbIds(db, {
          botId: "bot_a",
          channelId: null,
          channelType: null,
          restrictedChannelIds: [],
          turnSelectedKbIds: [kbSecret.id, kbDefaultOpen.id],
        }),
      ).toEqual([kbDefaultOpen.id]);

      // External IM groups default to DENY_ALL (even for default_open KBs!) and reject INHERIT_BOT
      for (const [cid, ctype] of [
        ["feishu:oc_100", "feishu_group"],
        ["feishu_p2p:ou_dm", "feishu_p2p"],
        ["dingtalk:cid_1", "dingtalk_group"],
        ["wecom:wc_1", "wecom_group"],
        ["qq:qg_1", "qq_group"],
      ] as const) {
        expect(
          resolveEffectiveKbIds(db, {
            botId: "bot_b",
            channelId: cid,
            channelType: ctype,
            restrictedChannelIds: [],
            turnSelectedKbIds: undefined,
          }),
        ).toEqual([]);

        expect(() =>
          db.setChannelPolicy({
            channelId: cid,
            channelType: ctype,
            policyMode: "INHERIT_BOT",
          }),
        ).toThrow();
      }

      // Desktop channel with RESTRICT_ALLOWLIST intersects channel allowlist with bot bindings (no default_open leak)
      db.setChannelPolicy({
        channelId: "desktop_channel:ch_finance",
        channelType: "desktop_channel",
        policyMode: "RESTRICT_ALLOWLIST",
        kbIds: [kbPublic.id],
      });
      expect(
        resolveEffectiveKbIds(db, {
          botId: "bot_b",
          channelId: "desktop_channel:ch_finance",
          channelType: "desktop_channel",
          restrictedChannelIds: [],
          turnSelectedKbIds: undefined,
        }),
      ).toEqual([kbPublic.id]);

      // Selecting an out-of-policy KB inside the channel yields []
      expect(
        resolveEffectiveKbIds(db, {
          botId: "bot_b",
          channelId: "desktop_channel:ch_finance",
          channelType: "desktop_channel",
          restrictedChannelIds: [],
          turnSelectedKbIds: [kbSecret.id],
        }),
      ).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("hides all kb_* tools when effectiveKbIds is empty and injects KB name + <=240-char description when mounted", () => {
    const { db, kbPublic, kbDefaultOpen } = setupFixture();
    try {
      db.setBotKbs({ botId: "bot_hint", kbIds: [kbPublic.id] });

      // Empty mounted set (e.g. explicit [] cancel) hides ALL kb_* tools
      expect(buildKnowledgeToolDefinitions([])).toEqual([]);
      const cancelledHints = resolveMountedKnowledgeBases(db, {
        botId: "bot_hint",
        channelId: null,
        channelType: null,
        restrictedChannelIds: [],
        turnSelectedKbIds: [],
      });
      expect(cancelledHints).toEqual([]);
      expect(buildKnowledgeToolDefinitions(cancelledHints)).toEqual([]);

      // Non-empty mounted set exposes all 3 read-only tools with zero permission override fields
      const hints = resolveMountedKnowledgeBases(db, {
        botId: "bot_hint",
        channelId: null,
        channelType: null,
        restrictedChannelIds: [],
        turnSelectedKbIds: undefined,
      });
      expect(hints).toHaveLength(2);
      const personalHint = hints.find((h) => h.id === kbDefaultOpen.id);
      expect(personalHint).toBeDefined();
      expect((personalHint?.description ?? "").length).toBeLessThanOrEqual(KB_HINT_MAX_DESCRIPTION_CHARS);
      expect(personalHint?.description.endsWith("...")).toBe(true);

      const tools = buildKnowledgeToolDefinitions(hints);
      expect(tools.map((t) => t.name)).toEqual(["kb_list", "kb_search", "kb_read_section"]);
      for (const tool of tools) {
        const propKeys = Object.keys(tool.inputSchema.properties);
        expect(propKeys).not.toContain("bot_id");
        expect(propKeys).not.toContain("channel_id");
        expect(propKeys).not.toContain("allow_all");
      }

      const searchTool = tools.find((t) => t.name === "kb_search");
      expect(searchTool?.description).toBe(formatKbSearchDescription(hints));
      expect(searchTool?.description).toContain("公开制度手册");
      expect(searchTool?.description).toContain("个人常用笔记");
      expect(searchTool?.description).toContain("差旅报销");
    } finally {
      db.close();
    }
  });

  it("blocks access immediately upon mid-session ACL revocation and logs DENY_HIT with zero physical paths", async () => {
    const { dir, db, kbPublic, kbSecret, secDoc } = setupFixture();
    try {
      db.setBotKbs({ botId: "bot_b", kbIds: [kbPublic.id, kbSecret.id] });
      const scope: TurnKnowledgeScope = {
        botId: "bot_b",
        channelId: null,
        channelType: null,
        restrictedChannelIds: [],
        turnSelectedKbIds: undefined,
      };

      const hitBefore = await executeKbTool("kb_search", { query: "薪酬" }, { kbDb: db, scope });
      expect("hits" in hitBefore && hitBefore.hits.length).toBe(1);
      if ("hits" in hitBefore) {
        expect(hitBefore.hits[0]?.doc_id).toBe(secDoc.id);
      }

      db.revokeKbBinding({ kbId: kbSecret.id, targetKind: "bot", targetId: "bot_b" });

      const blockedSearch = await executeKbTool(
        "kb_search",
        { query: "薪酬", kb_ids: [kbSecret.id] },
        { kbDb: db, scope },
      );
      expect("hits" in blockedSearch && blockedSearch.hits).toEqual([]);
      expect("error" in blockedSearch && blockedSearch.error).toMatch(/denied/i);

      const blockedRead = await executeKbTool("kb_read_section", { doc_id: secDoc.id }, { kbDb: db, scope });
      expect("error" in blockedRead && blockedRead.error).toMatch(/denied/i);

      // Directory rows (`is_dir = 1`) must not be exposed as readable documents
      const folderRow = db.getDocumentByPath(kbPublic.id, "财务制度");
      expect(folderRow?.isDir).toBe(true);
      if (folderRow) {
        const readDirRes = await executeKbTool("kb_read_section", { doc_id: folderRow.id }, { kbDb: db, scope });
        expect("error" in readDirRes && readDirRes.error).toMatch(/not found/i);
      }

      const logs = db.listAuditLogs({ eventType: "DENY_HIT", botId: "bot_b" });
      expect(logs.length).toBeGreaterThanOrEqual(2);

      const allowedList = await executeKbTool("kb_list", { include_toc: true }, { kbDb: db, scope });
      expect(JSON.stringify(allowedList)).not.toContain(dir);
      if ("knowledgeBases" in allowedList) {
        const pubBase = allowedList.knowledgeBases.find((b) => b.kb_id === kbPublic.id);
        expect(pubBase?.documents?.every((d) => d.doc_id !== folderRow?.id)).toBe(true);
      }
    } finally {
      db.close();
    }
  });

  it("prevents multi-hop delegation taint bypass (external group -> Bot A -> Bot B -> desktop channel -> Bot C)", async () => {
    const { db, kbPublic, kbSecret, secDoc } = setupFixture();
    try {
      db.setBotKbs({ botId: "bot_a", kbIds: [kbPublic.id] });
      db.setBotKbs({ botId: "bot_b", kbIds: [kbPublic.id, kbSecret.id] });
      db.setBotKbs({ botId: "bot_c", kbIds: [kbPublic.id, kbSecret.id] });

      db.setChannelPolicy({
        channelId: "feishu:oc_group_ext",
        channelType: "feishu_group",
        policyMode: "RESTRICT_ALLOWLIST",
        kbIds: [kbPublic.id],
      });

      const hop1Restricted = mergeRestrictedChannelIds(undefined, "feishu:oc_group_ext");
      const hop2Restricted = mergeRestrictedChannelIds(hop1Restricted);
      const hop3Restricted = mergeRestrictedChannelIds(hop2Restricted, "desktop_channel:ch_internal");
      db.setChannelPolicy({
        channelId: "desktop_channel:ch_internal",
        channelType: "desktop_channel",
        policyMode: "INHERIT_BOT",
      });

      const downstreamScope: TurnKnowledgeScope = {
        botId: "bot_c",
        channelId: null,
        channelType: null,
        restrictedChannelIds: hop3Restricted,
        turnSelectedKbIds: undefined,
      };

      // Neither kbSecret nor default_open personal KB may leak across the tainted chain
      expect(resolveEffectiveKbIds(db, downstreamScope)).toEqual([kbPublic.id]);

      const searchSecret = await executeKbTool(
        "kb_search",
        { query: "高管薪酬", kb_ids: [kbSecret.id] },
        { kbDb: db, scope: downstreamScope },
      );
      expect("hits" in searchSecret && searchSecret.hits).toEqual([]);
      expect("error" in searchSecret && searchSecret.error).toMatch(/denied/i);

      const readSecret = await executeKbTool(
        "kb_read_section",
        { doc_id: secDoc.id },
        { kbDb: db, scope: downstreamScope },
      );
      expect("error" in readSecret && readSecret.error).toMatch(/denied/i);
    } finally {
      db.close();
    }
  });

  it("supports async hybrid searchFn injection, belt-and-suspenders hit filtering, and TurnCitationPool verification via bridge", async () => {
    const { db, kbPublic, kbSecret, pubDoc } = setupFixture();
    try {
      db.setBotKbs({ botId: "bot_bridge", kbIds: [kbPublic.id] });
      const pubChunks = db.listDocumentChunks(pubDoc.id);
      const validChunk = pubChunks[0];
      expect(validChunk).toBeDefined();

      // Inject an async searchFn that simulates hybrid search AND intentionally returns an unauthorized KB hit
      const fakeHybridSearch = async (): Promise<KnowledgeSearchHit[]> => [
        {
          chunkId: validChunk?.id ?? "chk_pub",
          kbId: kbPublic.id,
          kbName: kbPublic.name,
          docId: pubDoc.id,
          docTitle: pubDoc.title,
          docPath: pubDoc.path,
          origin: "user",
          headingPath: validChunk?.headingPath ?? "",
          pageStart: 5,
          pageEnd: 5,
          score: 0.91,
          ftsScore: 3.2,
          vectorScore: 0.88,
          rrfScore: 0.032,
          rerankScore: 0.91,
          snippet: "公开规则：差旅发票须在30日内上传。",
        },
        {
          chunkId: "chk_leaked_from_secret",
          kbId: kbSecret.id,
          kbName: kbSecret.name,
          docId: "doc_sec_leak",
          docTitle: "绝密.md",
          docPath: "绝密.md",
          origin: "user",
          headingPath: "",
          pageStart: 1,
          pageEnd: 1,
          score: 0.99,
          ftsScore: 5.0,
          vectorScore: 0.99,
          rrfScore: 0.033,
          rerankScore: 0.99,
          snippet: "未授权内容绝不能返回。",
        },
      ];

      const bridge = createKnowledgeAgentBridge(db, { searchFn: fakeHybridSearch });
      const scope: TurnKnowledgeScope = {
        botId: "bot_bridge",
        channelId: null,
        channelType: null,
        restrictedChannelIds: [],
        turnSelectedKbIds: [kbPublic.id],
      };

      expect(bridge.hasKnowledgeAccess(scope)).toBe(true);
      expect(bridge.getMountedKnowledgeBases(scope).map((b) => b.id)).toEqual([kbPublic.id]);

      const res = await bridge.executeTool("kb_search", { query: "差旅发票" }, scope, "bot_bridge:turn1");
      expect("hits" in res).toBe(true);
      if ("hits" in res) {
        // Unauthorized kbSecret hit must be filtered out even if searchFn returned it
        expect(res.hits).toHaveLength(1);
        expect(res.hits[0]?.kb_id).toBe(kbPublic.id);
      }

      const validChunkId = validChunk?.id ?? "chk_pub";
      const messages: ConversationMessage[] = [
        {
          id: "msg_1",
          turnId: "turn1",
          author: "assistant",
          status: "completed",
          createdAt: new Date().toISOString(),
          text: `报销规则见 [cite:${validChunkId}] ，未授权 [cite:chk_leaked_from_secret] 与伪造 [cite:chk_fake_abc]`,
        },
      ];
      const changed = bridge.verifyTurnMessages(scope, "bot_bridge:turn1", messages);
      expect(changed.has("msg_1")).toBe(true);
      expect(messages[0]?.text).toContain(`[cite:${validChunkId}]`);
      expect(messages[0]?.text).not.toContain("chk_leaked_from_secret");
      expect(messages[0]?.text).not.toContain("chk_fake_abc");
      expect(messages[0]?.citations).toHaveLength(1);
      expect(messages[0]?.citations?.[0]?.kbName).toBe(kbPublic.name);

      bridge.clearTurnPool("bot_bridge:turn1");
      // After clearTurnPool, subsequent verification has an empty pool and strips the tag
      const secondMessages: ConversationMessage[] = [
        {
          id: "msg_2",
          turnId: "turn1",
          author: "assistant",
          status: "completed",
          createdAt: new Date().toISOString(),
          text: `再次引用 [cite:${validChunkId}]`,
        },
      ];
      const secondChanged = bridge.verifyTurnMessages(scope, "bot_bridge:turn1", secondMessages);
      expect(secondChanged.has("msg_2")).toBe(true);
      expect(secondMessages[0]?.text).not.toContain(validChunkId);
      expect(secondMessages[0]?.citations).toBeUndefined();
    } finally {
      db.close();
    }
  });

  it("resolves canonical external messaging channel IDs and stays Fail-Closed for unknown platforms", () => {
    const { db, kbPublic } = setupFixture();
    try {
      db.setBotKbs({ botId: "bot_ext", kbIds: [kbPublic.id] });
      db.setChannelPolicy({
        channelId: "feishu:oc_allow",
        channelType: "feishu_group",
        policyMode: "RESTRICT_ALLOWLIST",
        kbIds: [kbPublic.id],
      });

      const allowedChannelId = resolveExternalMessagingChannelId({
        platform: "feishu",
        isDirect: false,
        connectionId: "conn_feishu_1",
        platformChannelId: "oc_allow",
      });
      expect(allowedChannelId).toBe("feishu:oc_allow");
      expect(
        resolveEffectiveKbIds(db, {
          botId: "bot_ext",
          channelId: allowedChannelId,
          channelType: "feishu_group",
          restrictedChannelIds: [allowedChannelId],
          turnSelectedKbIds: undefined,
        }),
      ).toEqual([kbPublic.id]);

      expect(
        resolveExternalMessagingChannelId({
          platform: "feishu",
          isDirect: true,
          connectionId: "conn_feishu_1",
          platformChannelId: "ou_dm_1",
        }),
      ).toBe("feishu_p2p:ou_dm_1");

      const unknownPlatformChannelId = resolveExternalMessagingChannelId({
        platform: "slack",
        isDirect: false,
        connectionId: "conn_slack_1",
        platformChannelId: "C12345",
      });
      expect(unknownPlatformChannelId).toBe("messaging:conn_slack_1:C12345");
      expect(
        resolveEffectiveKbIds(
          db,
          {
            botId: "bot_ext",
            channelId: unknownPlatformChannelId,
            channelType: null,
            restrictedChannelIds: [unknownPlatformChannelId],
            turnSelectedKbIds: undefined,
          },
          KB_PERM_SEARCH,
        ),
      ).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("hides kb_* in tool-catalog & Claude MCP when unmounted and injects <=240-char hints across providers when mounted", () => {
    const longDesc = "公司财务与出差制度说明。".repeat(30);
    const hints = [{ id: "kb-fin", name: "财务规范库", description: longDesc }];

    for (const provider of ["codex", "claude", "kimi", "pi"] as const) {
      const hiddenDynamic = visibleDynamicTools(provider, { mountedKnowledgeBases: [] });
      const hiddenNames = hiddenDynamic[0]?.tools.map((tool) => tool.name) ?? [];
      expect(hiddenNames).not.toContain("kb_list");
      expect(hiddenNames).not.toContain("kb_search");
      expect(hiddenNames).not.toContain("kb_read_section");
      const hiddenToolSearch = hiddenDynamic[0]?.tools.find((tool) => tool.name === "tool_search");
      expect(hiddenToolSearch?.description).not.toContain("kb_search");

      const blockedDeferred = resolveDeferredTool(
        {
          threadId: "t1",
          turnId: "turn1",
          callId: "c1",
          namespace: "crewbot",
          tool: "tool_call",
          arguments: { name: "crewbot.kb_search", arguments: { query: "报销" } },
        },
        provider,
        { mountedKnowledgeBases: [] },
      );
      expect(blockedDeferred).toBeNull();

      const mountedDynamic = visibleDynamicTools(provider, { mountedKnowledgeBases: hints });
      const mountedTools = mountedDynamic[0]?.tools ?? [];
      const mountedNames = mountedTools.map((tool) => tool.name);
      expect(mountedNames).toContain("kb_list");
      expect(mountedNames).toContain("kb_search");
      expect(mountedNames).toContain("kb_read_section");
      const kbSearch = mountedTools.find((tool) => tool.name === "kb_search");
      expect(kbSearch?.description).toContain("财务规范库 (kb-fin):");
      const hintLine = kbSearch?.description.split("\n").find((line) => line.includes("财务规范库")) ?? "";
      expect(hintLine.length).toBeLessThanOrEqual(270);

      const discovered = discoverTools(
        {
          threadId: "t1",
          turnId: "turn1",
          callId: "c2",
          namespace: "crewbot",
          tool: "tool_describe",
          arguments: { name: "crewbot.kb_search" },
        },
        provider,
        { mountedKnowledgeBases: hints },
      );
      expect(discovered.tools[0]?.description).toContain("财务规范库 (kb-fin):");
      expect(discovered.guidance?.join("\n")).toContain("crewbot.kb_search");
      const legacyBrandPattern = new RegExp(["open", "bot|maus", "bot"].join(""), "i");
      expect(discovered.guidance?.join("\n")).not.toMatch(legacyBrandPattern);
    }

    const claudeHidden = claudeCrewBotTools(async () => ({ content: [] }), false, false, []);
    expect(claudeHidden.map((t) => t.name)).not.toContain("kb_search");
    const claudeMounted = claudeCrewBotTools(async () => ({ content: [] }), false, true, hints);
    const claudeSearch = claudeMounted.find((t) => t.name === "kb_search");
    expect(claudeSearch?.description).toContain("财务规范库 (kb-fin):");
    expect(visibleToolDefinitions("claude", { mountedKnowledgeBases: [] }).map((t) => t.name)).not.toContain("kb_list");
  });

  it("enforces physical sandbox barriers against managed knowledge storage across workspace, Claude hooks, and prompt", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crewbot-kb-sandbox-"));
    tempDirs.push(dir);
    const kbRoot = knowledgeStorageRoot(dir);
    const workspacePath = join(dir, "workspaces", "agent-sandbox");
    mkdirSync(kbRoot, { recursive: true });
    mkdirSync(workspacePath, { recursive: true });
    writeFileSync(join(kbRoot, "kb.db"), "sqlite-header", "utf8");
    const kbJunction = join(workspacePath, "kb-link");
    symlinkSync(kbRoot, kbJunction, "junction");

    const agent: AgentSummary = {
      id: "agent-sandbox",
      name: "SandboxBot",
      title: "Tester",
      description: "Verifies barriers",
      notifications: true,
      provider: "claude",
      model: "claude-sonnet-4-6",
      reasoningEffort: "medium",
      workspacePath,
      access: "workspace",
      excludedFolders: [join(workspacePath, "secrets")],
      threadId: null,
      preview: "",
      updatedAt: "2026-01-01T00:00:00.000Z",
      avatarSeed: "seed",
      avatarHue: 185,
      avatarUrl: null,
    };

    const excluded = workspaceExcludedFolders(agent, dir);
    expect(excluded).toContain(kbRoot);
    expect(isPathInKnowledgeStorage(join(kbRoot, "kb.db"), dir)).toBe(true);
    expect(isPathInKnowledgeStorage(join(kbJunction, "kb.db"), dir)).toBe(true);
    expect(isPathInKnowledgeStorage(join(workspacePath, "report.md"), dir)).toBe(false);
    expect(() => assertNotKnowledgeStoragePath(join(kbRoot, "blobs", "ab", "cd.pdf"), dir)).toThrow();
    expect(() => assertNotKnowledgeStoragePath(join(kbJunction, "kb.db"), dir)).toThrow();
    expect(() => assertNotKnowledgeStoragePath(join(workspacePath, "report.md"), dir)).not.toThrow();

    // Direct knowledge checks cover Read, Write, Grep, Glob, Bash (sibling relative paths & symlinks)
    expect(
      claudeAccessInKnowledgeStorage("Read", { file_path: join(kbRoot, "kb.db") }, workspacePath, [kbRoot]),
    ).not.toBeNull();
    expect(
      claudeAccessInKnowledgeStorage("Read", { file_path: join(kbJunction, "kb.db") }, workspacePath, [kbRoot]),
    ).not.toBeNull();
    expect(
      claudeAccessInKnowledgeStorage("Write", { file_path: join(kbJunction, "new.txt") }, workspacePath, [kbRoot]),
    ).not.toBeNull();
    expect(
      claudeAccessInKnowledgeStorage("Grep", { path: kbRoot, pattern: "secret" }, workspacePath, [kbRoot]),
    ).not.toBeNull();
    expect(
      claudeAccessInKnowledgeStorage("Grep", { path: kbJunction, pattern: "secret" }, workspacePath, [kbRoot]),
    ).not.toBeNull();
    expect(
      claudeAccessInKnowledgeStorage("Glob", { path: kbRoot, pattern: "*.pdf" }, workspacePath, [kbRoot]),
    ).not.toBeNull();
    expect(
      claudeAccessInKnowledgeStorage("Bash", { command: `cat "${join(kbRoot, "kb.db")}"` }, workspacePath, [kbRoot]),
    ).not.toBeNull();
    expect(
      claudeAccessInKnowledgeStorage("Bash", { command: "cat ../../knowledge/kb.db" }, workspacePath, [kbRoot]),
    ).not.toBeNull();
    expect(
      claudeAccessInKnowledgeStorage("Bash", { command: "sqlite3 ../../knowledge/kb.db .tables" }, workspacePath, [
        kbRoot,
      ]),
    ).not.toBeNull();
    expect(
      claudeAccessInKnowledgeStorage("Bash", { command: "cd ../.. && cat knowledge/kb.db" }, workspacePath, [kbRoot]),
    ).not.toBeNull();
    expect(
      claudeAccessInKnowledgeStorage("Bash", { command: "cat ./kb-link/kb.db" }, workspacePath, [kbRoot]),
    ).not.toBeNull();
    expect(
      claudeAccessInKnowledgeStorage("Bash", { command: "sqlite3 knowledge/kb.db .tables" }, dir, [kbRoot]),
    ).not.toBeNull();
    expect(claudeAccessInKnowledgeStorage("Bash", { command: "cat ./notes.md" }, workspacePath, [kbRoot])).toBeNull();
    expect(
      claudeAccessInKnowledgeStorage("Read", { file_path: join(workspacePath, "notes.md") }, workspacePath, [kbRoot]),
    ).toBeNull();

    // Full-access mode Claude hooks still deny direct Read/Bash into managed knowledge storage
    const fullModeHooks = claudeKnowledgeHooks(workspacePath, kbRoot);
    const fullPreToolUse = fullModeHooks.PreToolUse?.[0]?.hooks[0];
    expect(fullPreToolUse).toBeDefined();
    if (fullPreToolUse) {
      const denied = await fullPreToolUse(
        {
          hook_event_name: "PreToolUse",
          session_id: "s1",
          transcript_path: "",
          cwd: workspacePath,
          tool_name: "Read",
          tool_input: { file_path: join(kbRoot, "kb.db") },
          tool_use_id: "u1",
        },
        "u1",
        { signal: new AbortController().signal },
      );
      expect(
        "hookSpecificOutput" in denied &&
          denied.hookSpecificOutput?.hookEventName === "PreToolUse" &&
          denied.hookSpecificOutput.permissionDecision,
      ).toBe("deny");
    }

    // Workspace-only Claude hooks also deny direct Read into kbRoot while allowing Read in user-excluded folder
    const wsHooks = claudeWorkspaceHooks(workspacePath, [workspacePath], agent.excludedFolders ?? [], kbRoot);
    const readHook = wsHooks.PreToolUse?.[1]?.hooks[0];
    expect(readHook).toBeDefined();
    if (readHook) {
      const deniedKb = await readHook(
        {
          hook_event_name: "PreToolUse",
          session_id: "s1",
          transcript_path: "",
          cwd: workspacePath,
          tool_name: "Read",
          tool_input: { file_path: join(kbRoot, "kb.db") },
          tool_use_id: "u2",
        },
        "u2",
        { signal: new AbortController().signal },
      );
      expect(
        "hookSpecificOutput" in deniedKb &&
          deniedKb.hookSpecificOutput?.hookEventName === "PreToolUse" &&
          deniedKb.hookSpecificOutput.permissionDecision,
      ).toBe("deny");

      const allowedUserExcluded = await readHook(
        {
          hook_event_name: "PreToolUse",
          session_id: "s1",
          transcript_path: "",
          cwd: workspacePath,
          tool_name: "Read",
          tool_input: { file_path: join(workspacePath, "secrets", "readme.txt") },
          tool_use_id: "u3",
        },
        "u3",
        { signal: new AbortController().signal },
      );
      expect(allowedUserExcluded).toEqual({});
    }

    // Prompt must NEVER tell the agent it can read kbRoot, and must prohibit managed knowledge storage access
    const prompt = developerInstructions(
      agent,
      join(dir, "shared"),
      [],
      join(dir, "automation"),
      DEFAULT_AGENT_DEFAULTS,
      {
        userDataPath: dir,
      },
    );
    expect(prompt).not.toContain(kbRoot);
    expect(prompt).toContain("managed knowledge storage");
    expect(prompt).toContain("crewbot.kb_*");
  });

  it("preserves explicit selectedKbIds: [] vs undefined and propagates monotonic restrictedChannelIds in MailboxStore", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crewbot-kb-mailbox-"));
    tempDirs.push(dir);
    const db = new CrewBotDatabase(dir);
    const mailbox = new MailboxStore(dir, join(dir, "shared"), db);
    try {
      await Effect.runPromise(mailbox.initialize());

      // Explicit empty array [] must be preserved (turn-level cancel), NOT collapsed to null/undefined
      const cancelReceipt = await Effect.runPromise(
        mailbox.enqueue({
          sender: { kind: "user" },
          recipientAgentIds: ["bot_1"],
          text: "Do not use KB this turn",
          selectedKbIds: [],
        }),
      );
      const cancelDeliveryId = cancelReceipt.deliveries[0]?.id;
      expect(cancelDeliveryId).toBeDefined();
      if (cancelDeliveryId) {
        await Effect.runPromise(mailbox.markStarting(cancelDeliveryId));
        const preTurn = mailbox.turnKnowledgeContext("bot_1");
        expect(preTurn.selectedKbIds).toEqual([]);
        await Effect.runPromise(mailbox.markRunning(cancelDeliveryId, "turn-cancel"));
        expect(mailbox.turnKnowledgeContext("bot_1", "turn-cancel").selectedKbIds).toEqual([]);
        await Effect.runPromise(mailbox.markTerminal(cancelDeliveryId, "completed", null));
        expect(mailbox.turnKnowledgeContext("bot_1", "turn-cancel", true).selectedKbIds).toEqual([]);
      }

      // Omitted selectedKbIds yields null (default mount behavior)
      const defaultReceipt = await Effect.runPromise(
        mailbox.enqueue({
          sender: { kind: "user" },
          recipientAgentIds: ["bot_2"],
          text: "Normal question",
        }),
      );
      const defaultDeliveryId = defaultReceipt.deliveries[0]?.id;
      if (defaultDeliveryId) {
        await Effect.runPromise(mailbox.markStarting(defaultDeliveryId));
        expect(mailbox.turnKnowledgeContext("bot_2").selectedKbIds).toBeNull();
      }

      // Monotonic taint propagation via replyToMessageId chain
      const taintedParent = await Effect.runPromise(
        mailbox.enqueue({
          sender: { kind: "user" },
          recipientAgentIds: ["bot_a"],
          text: "Question from Feishu group",
          restrictedChannelIds: ["feishu:oc_group_1"],
        }),
      );
      const childHop = await Effect.runPromise(
        mailbox.enqueue({
          sender: { kind: "agent", agentId: "bot_a" },
          recipientAgentIds: ["bot_b"],
          text: "Delegated question without explicit taint field",
          replyToMessageId: taintedParent.messageId,
        }),
      );
      const childDeliveryId = childHop.deliveries[0]?.id;
      if (childDeliveryId) {
        await Effect.runPromise(mailbox.markStarting(childDeliveryId));
        await Effect.runPromise(mailbox.markRunning(childDeliveryId, "turn-hop"));
        const hopContext = mailbox.turnKnowledgeContext("bot_b", "turn-hop");
        expect(hopContext.restrictedChannelIds).toContain("feishu:oc_group_1");
      }
    } finally {
      db.close();
    }
  });

  it("preserves monotonic restrictedChannelIds across ChannelService router sibling fan-out and channel_reply", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crewbot-kb-channel-taint-"));
    tempDirs.push(dir);
    const db = new CrewBotDatabase(dir);
    const mailbox = new MailboxStore(dir, join(dir, "shared"), db);
    const images = new ChannelImages(join(dir, "channel-images"));

    const makeAgent = (id: string, name: string): AgentSummary => ({
      id,
      name,
      title: name,
      description: name,
      notifications: true,
      provider: "codex",
      model: defaultProviderModel("codex"),
      reasoningEffort: "medium",
      workspacePath: join(dir, "workspaces", id),
      threadId: `thread-${id}`,
      preview: "",
      updatedAt: "2026-01-01T00:00:00.000Z",
      avatarSeed: id,
      avatarHue: 185,
      avatarUrl: null,
    });
    const leadAgent = makeAgent("agent-lead", "Lead");
    const peerAgent = makeAgent("agent-peer", "Peer");
    const agents = [leadAgent, peerAgent];

    const changeListeners = new Set<() => void>();
    const waitForCondition = (predicate: () => boolean): Promise<void> => {
      if (predicate()) return Promise.resolve();
      return new Promise((resolveDone, rejectDone) => {
        const timer = setTimeout(() => {
          changeListeners.delete(check);
          rejectDone(new Error("Timed out waiting for ChannelService state."));
        }, 5_000);
        const check = () => {
          if (!predicate()) return;
          clearTimeout(timer);
          changeListeners.delete(check);
          resolveDone();
        };
        changeListeners.add(check);
      });
    };

    const channels = new ChannelService(db, mailbox, images, {
      agents: () => agents,
      generate: () => Effect.succeed(JSON.stringify({ agentIds: ["agent-lead", "agent-peer"] })),
      schedule: () => undefined,
      interrupt: () => Effect.void,
      busy: () => false,
      changed: () => {
        for (const listener of [...changeListeners]) listener();
      },
      error: (err) => {
        throw err instanceof Error ? err : new Error(String(err));
      },
    });

    try {
      await Effect.runPromise(mailbox.initialize());
      const channelId = "chan-taint-1";
      await Effect.runPromise(
        channels.command(
          {
            type: "save",
            operationId: "op-create-chan",
            channelId,
            draft: {
              name: "ops",
              title: "Ops",
              instructions: "",
              leadAgentId: leadAgent.id,
              members: [{ agentId: leadAgent.id }, { agentId: peerAgent.id }],
            },
          },
          { id: "owner", name: "Owner" },
        ),
      );

      // Handoff with no explicit recipient -> lead routes to BOTH agent-lead and sibling agent-peer
      await Effect.runPromise(
        channels.handoff({
          operationId: "op-handoff-1",
          channelId,
          senderAgentId: leadAgent.id,
          text: "外部飞书群同步问题，请大家协作核查",
          recipientAgentIds: [],
          sourcePaths: [],
          restrictedChannelIds: ["feishu:oc_ext_group"],
        }),
      );

      await waitForCondition(() => {
        const allTasks = channels.store.tasks(channelId);
        const assignments = channels.store.assignments(channelId);
        return (
          allTasks.some((t) => t.ownerAgentId === leadAgent.id) &&
          allTasks.some((t) => t.ownerAgentId === peerAgent.id) &&
          assignments.length >= 2
        );
      });

      const tasksAfterFanout = channels.store.tasks(channelId);
      const leadTask = tasksAfterFanout.find((t) => t.ownerAgentId === leadAgent.id);
      const siblingTask = tasksAfterFanout.find((t) => t.ownerAgentId === peerAgent.id);
      expect(leadTask?.restrictedChannelIds).toEqual(["feishu:oc_ext_group", `desktop_channel:${channelId}`]);
      expect(siblingTask?.restrictedChannelIds).toEqual(["feishu:oc_ext_group", `desktop_channel:${channelId}`]);

      // Verify sibling delivery inside MailboxStore inherits the external channel taint
      const assignments = channels.store.assignments(channelId);
      const leadAssignment = assignments.find((a) => a.agentId === leadAgent.id);
      const peerAssignment = assignments.find((a) => a.agentId === peerAgent.id);
      const leadDeliveryId = leadAssignment?.deliveryId;
      const peerDeliveryId = peerAssignment?.deliveryId;
      expect(leadDeliveryId).toBeTruthy();
      expect(peerDeliveryId).toBeTruthy();
      if (!leadDeliveryId || !peerDeliveryId) return;

      await Effect.runPromise(mailbox.markStarting(peerDeliveryId));
      await Effect.runPromise(mailbox.markRunning(peerDeliveryId, "turn-peer-1"));
      expect(mailbox.turnKnowledgeContext(peerAgent.id, "turn-peer-1").restrictedChannelIds).toContain(
        "feishu:oc_ext_group",
      );

      // Peer posts a channel_result so Lead has a peer message to reply to via channel_reply
      await Effect.runPromise(channels.accepted(peerDeliveryId, "session-peer", "turn-peer-1"));
      await Effect.runPromise(
        channels.tool(channelId, peerAgent.id, "turn-peer-1", "call-peer-result", "channel_result", {
          text: "我已核查第一部分",
        }),
      );
      const peerMsg = channels.store
        .messages(channelId)
        .find((entry) => entry.author.kind === "agent" && entry.author.id === peerAgent.id);
      expect(peerMsg).toBeDefined();
      if (!peerMsg) return;

      // Lead calls channel_reply -> spawned `answer` task MUST retain both external and desktop channel taint
      await Effect.runPromise(mailbox.markStarting(leadDeliveryId));
      await Effect.runPromise(mailbox.markRunning(leadDeliveryId, "turn-lead-1"));
      await Effect.runPromise(channels.accepted(leadDeliveryId, "session-lead", "turn-lead-1"));
      const replyRes = await Effect.runPromise(
        channels.tool(channelId, leadAgent.id, "turn-lead-1", "call-lead-reply", "channel_reply", {
          messageId: peerMsg.id,
          text: "请再补充第二部分的数据",
        }),
      );
      expect(replyRes).toMatchObject({ accepted: true });

      const tasksAfterReply = channels.store.tasks(channelId);
      const answerTask = tasksAfterReply.find(
        (t) => t.parentTaskId === leadTask?.id && t.ownerAgentId === peerAgent.id,
      );
      expect(answerTask).toBeDefined();
      expect(answerTask?.restrictedChannelIds).toEqual(["feishu:oc_ext_group", `desktop_channel:${channelId}`]);
    } finally {
      await Effect.runPromise(channels.stop());
      db.close();
    }
  });
});
