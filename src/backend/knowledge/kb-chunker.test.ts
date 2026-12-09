// @vitest-environment node

import { describe, expect, it } from "vitest";
import { buildIndexedChunkText, chunkParsedPages } from "./kb-chunker";

describe("kb-chunker (4-level CN structured chunking, table header repeat, TOC)", () => {
  it("builds hierarchical TOC for Markdown headings and Chinese statutory clauses", () => {
    const pages = [
      {
        pageNumber: 1,
        text: [
          "# 公司合规手册",
          "总则说明：所有员工须遵守本手册。",
          "## 财务纪律",
          "第一章 差旅与招待",
          "第一条 差旅交通优先选择高铁二等座或经济舱。",
          "第二条 住宿发票须开具公司抬头并附行程单。",
        ].join("\n"),
      },
      {
        pageNumber: 2,
        text: ["## 信息安全", "1.1 保密分级", "核心机密资料严禁转发至外部聊天群。"].join("\n"),
      },
    ];

    const result = chunkParsedPages(pages, { docId: "doc_law", chunkSize: 300, chunkOverlap: 40 });
    expect(result.chunks.length).toBeGreaterThanOrEqual(4);
    expect(result.tocNodes.length).toBeGreaterThanOrEqual(5);

    const root = result.tocNodes.find((n) => n.title === "公司合规手册");
    const finance = result.tocNodes.find((n) => n.title === "财务纪律");
    const clause1 = result.tocNodes.find((n) => n.title.startsWith("第一条"));
    const secInfo = result.tocNodes.find((n) => n.title === "信息安全");

    expect(root?.parentId).toBeNull();
    expect(finance?.parentId).toBe(root?.id);
    expect(clause1?.headingPath).toContain("第一章 差旅与招待");
    expect(secInfo?.startPage).toBe(2);

    const secChunk = result.chunks.find((c) => c.content.includes("严禁转发至外部聊天群"));
    expect(secChunk?.headingPath).toContain("信息安全");
    expect(secChunk?.pageStart).toBe(2);
  });

  it("repeats the Markdown table header and separator row on every split chunk", () => {
    const header = "| 城市级别 | 住宿上限 | 餐补标准 | 备注说明 |";
    const sep = "| --- | --- | --- | --- |";
    const rows = Array.from(
      { length: 20 },
      (_, idx) => `| 城市档位${idx + 1} | ${500 + idx * 10}元/晚 | ${100 + idx}元/天 | 须提供合规增值税普通发票 |`,
    );
    const md = ["# 差旅标准表", "", header, sep, ...rows].join("\n");

    const result = chunkParsedPages([{ pageNumber: 1, text: md }], {
      docId: "doc_tbl",
      chunkSize: 240,
      chunkOverlap: 40,
    });

    const tableChunks = result.chunks.filter((c) => c.content.includes("城市档位"));
    expect(tableChunks.length).toBeGreaterThan(2);
    for (const chunk of tableChunks) {
      const lines = chunk.content.split("\n");
      expect(lines[0]).toBe(header);
      expect(lines[1]).toBe(sep);
    }
  });

  it("prepends free contextual header for indexing without mutating display content", () => {
    const rawContent = "第一条 差旅报销须在返程后十五日内提交。";
    const indexed = buildIndexedChunkText("员工手册.pdf", "财务制度 > 差旅报销", rawContent);
    expect(indexed).toBe("[员工手册.pdf > 财务制度 > 差旅报销]\n第一条 差旅报销须在返程后十五日内提交。");

    const withContextPrefix = buildIndexedChunkText(
      "员工手册.pdf",
      "财务制度 > 差旅报销",
      rawContent,
      "背景：适用于2026年全员国内出差。",
    );
    expect(withContextPrefix).toContain("背景：适用于2026年全员国内出差。");
    expect(withContextPrefix.endsWith(rawContent)).toBe(true);
  });
});
