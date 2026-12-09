// @vitest-environment node

import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { XLSX_MIME_TYPE } from "@crewbot/contracts/attachment-files";
import ExcelJS from "exceljs";
import { strFromU8, unzipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { CREWBOT_DYNAMIC_TOOLS } from "../crewbot-tools";
import { createDocxDocument, createXlsxWorkbook, DOCX_MIME_TYPE, resolveContainedOutputPath } from "./office-tools";
import { stepLabel } from "./step-labels";
import { BUILTIN_TOOL_CATALOG, discoverTools } from "./tool-catalog";
import { toolGuidance } from "./tool-guidance";

const tempDirs: string[] = [];

async function makeWorkspace(): Promise<{ root: string; workspace: string; outside: string }> {
  const root = await mkdtemp(join(tmpdir(), "crewbot-office-tools-"));
  tempDirs.push(root);
  const workspace = join(root, "workspace");
  const outside = join(root, "outside");
  await mkdir(workspace, { recursive: true });
  await mkdir(outside, { recursive: true });
  return { root, workspace, outside };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("crewbot.create_docx", () => {
  it("generates a real .docx OOXML archive with headings, styled tables, callout, header, footer page numbers, and CJK fonts", async () => {
    const { workspace } = await makeWorkspace();
    const result = await createDocxDocument(
      {
        path: "reports/2026/q1-financial-report",
        title: "2026年第一季度财务分析报告",
        subtitle: "核心业务营收、成本结构与风险提示",
        metadata: {
          author: "财务分析助手",
          department: "战略财务部",
          date: "2026-04-01",
          version: "v1.0",
          tags: ["季度财务报表", "经营分析"],
        },
        header: { text: "内部机密 · 2026 Q1 财务报告", align: "right" },
        footer: {
          text: "crew bot 财务简报",
          showPageNumbers: true,
          pageNumberFormat: "page_of_total",
          align: "center",
        },
        blocks: [
          { type: "heading", level: 1, text: "一、经营概况" },
          { type: "paragraph", text: "本季度总营收达到 1,280 万元，同比增长 24.5%，现金流保持健康。", indent: true },
          { type: "heading", level: 2, text: "1.1 关键亮点" },
          {
            type: "bullets",
            items: ["订阅收入占比提升至 72%", "华东大区续约率达到 94.2%", "研发费用率稳定在 18%"],
          },
          { type: "heading", level: 3, text: "核心指标明细" },
          {
            type: "table",
            caption: "表 1：各业务线 Q1 业绩概览",
            headers: ["业务线", "营收(万元)", "同比增速", "毛利率"],
            rows: [
              ["企业级订阅", 920, "28.4%", "81.2%"],
              ["私有化部署", 240, "15.0%", "64.5%"],
              ["专业咨询", 120, "12.8%", "52.0%"],
            ],
            columnWidthsPct: [35, 25, 20, 20],
            alignments: ["left", "right", "right", "right"],
          },
          {
            type: "callout",
            title: "风险提示",
            text: "需持续关注大客户回款周期与合同违约条款履约进度。",
            tone: "warning",
          },
        ],
      },
      { workspacePath: workspace, agentId: "agent-fin" },
    );

    expect(result.status).toBe("created");
    expect(result.kind).toBe("docx");
    expect(result.filename).toBe("q1-financial-report.docx");
    expect(result.relativePath).toBe("reports/2026/q1-financial-report.docx");
    expect(result.mimeType).toBe(DOCX_MIME_TYPE);
    expect(result.size).toBeGreaterThan(2_000);
    expect(result.summary).toEqual({
      title: "2026年第一季度财务分析报告",
      blockCount: 7,
      headingCount: 3,
      paragraphCount: 2,
      listCount: 1,
      tableCount: 1,
      hasHeader: true,
      hasFooter: true,
    });

    const bytes = await readFile(result.path);
    expect(bytes[0]).toBe(0x50); // 'P'
    expect(bytes[1]).toBe(0x4b); // 'K' (valid ZIP archive)

    const entries = unzipSync(new Uint8Array(bytes));
    const entryNames = Object.keys(entries);
    expect(entryNames).toContain("[Content_Types].xml");
    expect(entryNames).toContain("word/document.xml");

    const documentXml = strFromU8(entries["word/document.xml"] ?? new Uint8Array());
    expect(documentXml).toContain("2026年第一季度财务分析报告");
    expect(documentXml).toContain("核心业务营收、成本结构与风险提示");
    expect(documentXml).toContain("一、经营概况");
    expect(documentXml).toContain("Heading1");
    expect(documentXml).toContain("Heading2");
    expect(documentXml).toContain("Heading3");
    expect(documentXml).toContain("企业级订阅");
    expect(documentXml).toContain("EBF3FA");
    expect(documentXml).toContain("w:tblHeader");
    expect(documentXml).toContain("Microsoft YaHei");
    expect(documentXml).toContain("风险提示");

    const headerKey = entryNames.find((name) => /^word\/header\d+\.xml$/u.test(name));
    const footerKey = entryNames.find((name) => /^word\/footer\d+\.xml$/u.test(name));
    expect(headerKey).toBeDefined();
    expect(footerKey).toBeDefined();

    const headerXml = strFromU8(entries[headerKey ?? ""] ?? new Uint8Array());
    expect(headerXml).toContain("内部机密 · 2026 Q1 财务报告");

    const footerXml = strFromU8(entries[footerKey ?? ""] ?? new Uint8Array());
    expect(footerXml).toContain("crew bot 财务简报");
    expect(footerXml).toContain("PAGE");
    expect(footerXml).toContain("NUMPAGES");
  });
});

describe("crewbot.create_xlsx", () => {
  it("generates a real multi-sheet .xlsx workbook with styled frozen headers, widths, numFmt, and real Excel formulas", async () => {
    const { workspace } = await makeWorkspace();
    const result = await createXlsxWorkbook(
      {
        path: "exports/q1-budget",
        author: "财务助手",
        sheets: [
          {
            name: "Q1 收入明细 / 汇总",
            title: "2026年Q1各部门预算与执行表",
            columns: [
              { header: "部门名称", width: 22, align: "left" },
              { header: "预算金额", format: "currency_cny" },
              { header: "实际支出", format: "currency_cny" },
              { header: "执行率", format: "percent" },
              { header: "结余", numFmt: "¥#,##0.00" },
            ],
            rows: [
              ["研发中心", 500000, 465000, "=C3/B3", { formula: "B3-C3" }],
              ["市场增长部", 320000, 298000, "=C4/B4", { formula: "B4-C4" }],
              ["客户成功部", 180000, 171000, "=C5/B5", { formula: "B5-C5" }],
              ["合计", "=SUM(B3:B5)", { formula: "SUM(C3:C5)", result: 934000 }, "=C6/B6", "=SUM(E3:E5)"],
            ],
            freezeHeader: true,
            autoFilter: true,
            totalRow: true,
          },
          {
            name: "参数配置",
            headers: ["参数项", "日期", "税率"],
            rows: [["适用期间", "2026-03-31", { value: 0.06, format: "percent" }]],
          },
        ],
      },
      { workspacePath: workspace, agentId: "agent-fin" },
    );

    expect(result.status).toBe("created");
    expect(result.kind).toBe("xlsx");
    expect(result.filename).toBe("q1-budget.xlsx");
    expect(result.relativePath).toBe("exports/q1-budget.xlsx");
    expect(result.mimeType).toBe(XLSX_MIME_TYPE);
    expect(result.size).toBeGreaterThan(2_000);
    expect(result.summary.sheetCount).toBe(2);
    expect(result.summary.totalRows).toBe(5);
    expect(result.summary.totalFormulas).toBe(10);

    const reopened = new ExcelJS.Workbook();
    await reopened.xlsx.readFile(result.path);
    expect(reopened.worksheets).toHaveLength(2);

    const mainSheet = reopened.worksheets[0];
    expect(mainSheet).toBeDefined();
    expect(mainSheet?.name).toBe("Q1 收入明细 汇总");
    expect(mainSheet?.views).toEqual([expect.objectContaining({ state: "frozen", ySplit: 2 })]);

    const headerCell = mainSheet?.getRow(2).getCell(1);
    expect(headerCell?.value).toBe("部门名称");
    expect(headerCell?.font?.bold).toBe(true);
    expect(headerCell?.fill).toMatchObject({ type: "pattern", pattern: "solid", fgColor: { argb: "FFEBF3FA" } });

    expect(mainSheet?.getColumn(1).width).toBe(22);
    expect((mainSheet?.getColumn(2).width ?? 0) >= 12).toBe(true);

    expect(mainSheet?.getRow(3).getCell(2).numFmt).toBe("¥#,##0.00");
    expect(mainSheet?.getRow(3).getCell(4).numFmt).toBe("0.00%");
    expect(mainSheet?.getRow(3).getCell(4).value).toMatchObject({ formula: "C3/B3" });
    expect(mainSheet?.getRow(3).getCell(5).value).toMatchObject({ formula: "B3-C3" });

    const totalRow = mainSheet?.getRow(6);
    expect(totalRow?.getCell(1).font?.bold).toBe(true);
    expect(totalRow?.getCell(2).value).toMatchObject({ formula: "SUM(B3:B5)" });
    expect(totalRow?.getCell(3).value).toMatchObject({ formula: "SUM(C3:C5)", result: 934000 });
    expect(totalRow?.getCell(5).value).toMatchObject({ formula: "SUM(E3:E5)" });

    const configSheet = reopened.worksheets[1];
    expect(configSheet?.name).toBe("参数配置");
    expect(configSheet?.getRow(2).getCell(3).numFmt).toBe("0.00%");
  });
});

describe("office tools path containment & security", () => {
  it("rejects relative traversal, absolute outside paths, control characters, directories, and overwrite=false", async () => {
    const { workspace, outside } = await makeWorkspace();

    await expect(resolveContainedOutputPath("../escape.docx", ".docx", { workspacePath: workspace })).rejects.toThrow(
      /path traversal|inside the agent workspace/iu,
    );
    await expect(
      resolveContainedOutputPath("reports/../../escape.xlsx", ".xlsx", { workspacePath: workspace }),
    ).rejects.toThrow(/path traversal|inside the agent workspace/iu);
    await expect(
      resolveContainedOutputPath(join(outside, "stolen.docx"), ".docx", { workspacePath: workspace }),
    ).rejects.toThrow(/path traversal|inside the agent workspace/iu);
    await expect(resolveContainedOutputPath("bad\0name.docx", ".docx", { workspacePath: workspace })).rejects.toThrow(
      /control characters/iu,
    );

    const existingDir = join(workspace, "folder.docx");
    await mkdir(existingDir, { recursive: true });
    await expect(resolveContainedOutputPath("folder.docx", ".docx", { workspacePath: workspace })).rejects.toThrow(
      /directory/iu,
    );

    const existingFile = join(workspace, "locked.docx");
    await writeFile(existingFile, "existing", "utf8");
    await expect(
      resolveContainedOutputPath("locked.docx", ".docx", { workspacePath: workspace, overwrite: false }),
    ).rejects.toThrow(/overwrite is disabled/iu);
  });

  it("rejects writing through a symlink that points outside the workspace", async () => {
    const { workspace, outside } = await makeWorkspace();
    const linkDir = join(workspace, "linked-outside");
    let linked = false;
    try {
      await symlink(outside, linkDir, process.platform === "win32" ? "junction" : "dir");
      linked = true;
    } catch {
      // Symlink/junction creation can be restricted on locked-down hosts.
    }
    if (!linked) return;

    await expect(
      resolveContainedOutputPath("linked-outside/leak.xlsx", ".xlsx", { workspacePath: workspace }),
    ).rejects.toThrow(/inside the agent workspace/iu);
    expect(resolve(linkDir)).not.toBe(resolve(outside));
  });
});

describe("office tools registration, discovery, guidance, and step labels", () => {
  it("registers crewbot.create_docx and crewbot.create_xlsx in catalog, guidance, and step labels", () => {
    const toolNames = CREWBOT_DYNAMIC_TOOLS.tools.map((tool) => tool.name);
    expect(toolNames).toContain("create_docx");
    expect(toolNames).toContain("create_xlsx");

    const catalogNames = BUILTIN_TOOL_CATALOG.map((entry) => entry.name);
    expect(catalogNames).toContain("crewbot.create_docx");
    expect(catalogNames).toContain("crewbot.create_xlsx");

    const docxSearch = discoverTools(
      {
        callId: "c1",
        threadId: "t1",
        turnId: "u1",
        namespace: "crewbot",
        tool: "tool_search",
        arguments: { query: "word docx report" },
      },
      "codex",
    );
    const docxEntry = docxSearch.tools.find((tool) => tool.name === "crewbot.create_docx");
    expect(docxEntry).toBeDefined();
    expect(docxEntry && "inputSchema" in docxEntry).toBe(true);
    expect("note" in docxSearch).toBe(false);

    const xlsxSearch = discoverTools(
      {
        callId: "c2",
        threadId: "t1",
        turnId: "u1",
        namespace: "crewbot",
        tool: "tool_search",
        arguments: { query: "excel xlsx spreadsheet" },
      },
      "codex",
    );
    const xlsxEntry = xlsxSearch.tools.find((tool) => tool.name === "crewbot.create_xlsx");
    expect(xlsxEntry).toBeDefined();
    expect(xlsxEntry && "inputSchema" in xlsxEntry).toBe(true);

    expect(toolGuidance("crewbot", "create_docx").join("\n")).toContain("crewbot.create_docx");
    expect(toolGuidance("crewbot", "create_xlsx").join("\n")).toContain("crewbot.create_xlsx");

    expect(
      stepLabel({
        id: "item-1",
        type: "dynamicToolCall",
        tool: "tool_call",
        arguments: { name: "crewbot.create_docx", arguments: { path: "reports/q1" } },
      }),
    ).toBe("Creating Word document q1.docx…");
    expect(
      stepLabel({
        id: "item-2",
        type: "dynamicToolCall",
        tool: "create_xlsx",
        arguments: { path: "budget.xlsx" },
      }),
    ).toBe("Creating Excel workbook budget.xlsx…");
  });
});
