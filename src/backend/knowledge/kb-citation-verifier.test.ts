import { afterEach, describe, expect, it } from "vitest";
import {
  formatCitationsForExternalIm,
  renderExternalImFootnotes,
  TurnCitationPool,
  verifyCitations,
} from "./kb-citation-verifier";
import { KbDatabase } from "./kb-db";

describe("kb citation verifier & external IM footnotes", () => {
  const openDbs: KbDatabase[] = [];

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it("verifies valid [cite:<chunk_id>], strips forged/revoked markers with CITE_STRIP logs, and formats external IM footnotes", () => {
    const db = new KbDatabase(":memory:");
    openDbs.push(db);

    const pool = new TurnCitationPool();
    pool.registerSearchHits([
      {
        chunkId: "chk_valid_01",
        kbId: "kb_pub",
        kbName: "公开制度库",
        docId: "doc_pub",
        docTitle: "公开手册.pdf",
        docPath: "公开手册.pdf",
        origin: "user",
        pageStart: 5,
        pageEnd: 6,
        headingPath: "第二章 报销规定",
        score: 4.2,
        ftsScore: 4.2,
        vectorScore: null,
        rrfScore: null,
        rerankScore: null,
        snippet: "员工差旅发票需在30日内报销。",
      },
      {
        chunkId: "chk_revoked_02",
        kbId: "kb_revoked",
        kbName: "机密库",
        docId: "doc_rev",
        docTitle: "已吊销文档.md",
        docPath: "已吊销文档.md",
        origin: "user",
        pageStart: 1,
        pageEnd: 1,
        headingPath: "",
        score: 3.1,
        ftsScore: 3.1,
        vectorScore: null,
        rrfScore: null,
        rerankScore: null,
        snippet: "内部条款内容。",
      },
    ]);

    const rawAnswer =
      "根据规定，差旅发票应在30日内提交 [cite:chk_valid_01] ，重复引用 [cite:chk_valid_01] ，伪造来源 [cite:chk_fake_999] 与越权来源 [cite:chk_revoked_02] 应被拦截。";

    const desktopRes = verifyCitations(rawAnswer, pool, {
      kbDb: db,
      botId: "bot_1",
      channelId: "desktop_channel:ch_1",
      allowedKbIds: new Set(["kb_pub"]),
    });

    expect(desktopRes.citations).toHaveLength(1);
    expect(desktopRes.citations[0]).toMatchObject({
      index: 1,
      chunkId: "chk_valid_01",
      kbId: "kb_pub",
      kbName: "公开制度库",
      docTitle: "公开手册.pdf",
      pageStart: 5,
      pageEnd: 6,
    });
    expect(desktopRes.strippedIds).toEqual(["chk_fake_999", "chk_revoked_02"]);
    expect(desktopRes.text).toContain("[cite:chk_valid_01]");
    expect(desktopRes.text).not.toContain("chk_fake_999");
    expect(desktopRes.text).not.toContain("chk_revoked_02");

    const auditLogs = db.listAuditLogs({ eventType: "CITE_STRIP", botId: "bot_1" });
    expect(auditLogs).toHaveLength(2);

    // External IM output must convert [cite:...] into [1] + plain-text footnote and never leak raw [cite:...]
    const externalRes = formatCitationsForExternalIm(rawAnswer, pool, {
      allowedKbIds: new Set(["kb_pub"]),
    });
    expect(externalRes.externalText).not.toMatch(/\[cite:/);
    expect(externalRes.externalText).toContain("[1]");
    expect(externalRes.externalText).toContain("参考来源：");
    expect(externalRes.externalText).toContain("[1] 公开手册.pdf P.5-6 (第二章 报销规定)");
  });

  it("supports registerChunks from kb_read_section and strips raw [cite:...] when citations list is empty", () => {
    const pool = new TurnCitationPool();
    pool.registerChunks(
      [
        {
          id: "chk_sec_10",
          kbId: "kb_hr",
          docId: "doc_hr",
          chunkIndex: 10,
          headingPath: "第三章 年假",
          pageStart: 12,
          pageEnd: 12,
          bboxJson: null,
          content: "工作满一年不满十年的，年休假5天。",
          tokenCount: 16,
          createdAt: Date.now(),
        },
      ],
      "员工休假条例.docx",
      "人事制度",
    );

    expect(pool.size()).toBe(1);
    expect(pool.has("chk_sec_10")).toBe(true);

    const res = formatCitationsForExternalIm("年假标准为5天 [cite:chk_sec_10] 。", pool, {
      allowedKbIds: new Set(["kb_hr"]),
    });
    expect(res.citations).toHaveLength(1);
    expect(res.citations[0]?.kbName).toBe("人事制度");
    expect(res.externalText).toContain("[1] 员工休假条例.docx P.12 (第三章 年假)");

    // Rendering with empty verified citations still strips any stray raw [cite:...] marker
    const strippedOnly = renderExternalImFootnotes("测试文本 [cite:chk_unverified] 结束。", []);
    expect(strippedOnly).toBe("测试文本 结束。");
    expect(strippedOnly).not.toContain("参考来源：");
  });
});
