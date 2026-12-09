// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { storeBufferToCas } from "./kb-cas";
import { KbDatabase } from "./kb-db";
import { KbIndexer } from "./kb-indexer";
import { parseDocxBuffer, parsePptxBuffer, parseXlsxBuffer } from "./kb-parser-ooxml";
import { parsePdfBuffer } from "./kb-parser-pdf";
import { decodeTextBufferWithFallback, parsePlainTextBuffer } from "./kb-parser-text";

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

function buildMinimalChinesePdfWithRepeatingMargins(): Uint8Array {
  const chars = [
    [0x01, 0x673a], // 机
    [0x02, 0x5bc6], // 密
    [0x03, 0x9875], // 页
    [0x04, 0x7709], // 眉
    [0x05, 0x5408], // 合
    [0x06, 0x540c], // 同
    [0x07, 0x7f16], // 编
    [0x08, 0x53f7], // 号
    [0x09, 0x62a5], // 报
    [0x0a, 0x9500], // 销
    [0x0b, 0x53d1], // 发
    [0x0c, 0x7968], // 票
    [0x0d, 0x7b2c], // 第
    [0x0e, 0x0031], // 1
    [0x0f, 0x0032], // 2
  ] as const;

  const toUnicode = [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /CrewBotTest def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<01> <0f>",
    "endcodespacerange",
    `${chars.length} beginbfchar`,
    ...chars.map(([code, uni]) => `<${code.toString(16).padStart(2, "0")}> <${uni.toString(16).padStart(4, "0")}>`),
    "endbfchar",
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
  ].join("\n");

  const makePageStream = (pageIndex: number) => {
    const pageCode = pageIndex === 1 ? "0e" : "0f";
    return [
      "BT",
      "/F1 12 Tf",
      "1 0 0 1 50 810 Tm <01020304> Tj",
      "ET",
      "BT",
      "/F1 12 Tf",
      "1 0 0 1 50 500 Tm <05> Tj 5 0 Td <06> Tj 5 0 Td <07> Tj 5 0 Td <08090a0b0c> Tj",
      "ET",
      "BT",
      "/F1 10 Tf",
      `1 0 0 1 260 25 Tm <0d${pageCode}03> Tj`,
      "ET",
    ].join("\n");
  };

  const page1Stream = makePageStream(1);
  const page2Stream = makePageStream(2);
  const widths = Array.from({ length: 16 }, () => 500).join(" ");

  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 7 0 R >> >> /Contents 5 0 R >>\nendobj",
    "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>\nendobj",
    `5 0 obj\n<< /Length ${Buffer.byteLength(page1Stream)} >>\nstream\n${page1Stream}\nendstream\nendobj`,
    `6 0 obj\n<< /Length ${Buffer.byteLength(page2Stream)} >>\nstream\n${page2Stream}\nendstream\nendobj`,
    `7 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /FirstChar 1 /LastChar 15 /Widths [${widths}] /Encoding 8 0 R /ToUnicode 9 0 R >>\nendobj`,
    "8 0 obj\n<< /Type /Encoding /BaseEncoding /WinAnsiEncoding >>\nendobj",
    `9 0 obj\n<< /Length ${Buffer.byteLength(toUnicode)} >>\nstream\n${toUnicode}\nendstream\nendobj`,
  ];

  return assemblePdf(objects);
}

function buildScannedImageOnlyPdf(): Uint8Array {
  const stream = "q 100 0 0 100 100 500 cm BI /W 1 /H 1 /CS /G /BPC 8 ID \x80 EI Q";
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >>\nendobj",
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream\nendobj`,
  ];
  return assemblePdf(objects);
}

describe("kb parsers (PDF, deep XML DOCX, PPTX, XLSX, HTML/CSV/GB18030)", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("parses multi-page Chinese PDF, strips repeating 8% margins, and cleans CJK spacing", async () => {
    const pdfBytes = buildMinimalChinesePdfWithRepeatingMargins();
    const res = await parsePdfBuffer(pdfBytes);

    expect(res.totalPages).toBe(2);
    expect(res.isNoTextLayer).toBe(false);
    expect(res.pages.length).toBe(2);
    expect(res.pages[0]?.text).not.toContain("机密页眉");
    expect(res.pages[0]?.text).not.toContain("第1页");
    expect(res.pages[1]?.text).not.toContain("第2页");
    expect(res.pages[0]?.text).toContain("合同编号");
    expect(res.pages[0]?.text).toContain("报销发票");
  });

  it("flags scanned image-only PDFs as no_text_layer with page numbers", async () => {
    const dir = mkdtempSync(join(tmpdir(), "crewbot-kb-scan-"));
    tempDirs.push(dir);
    const blobsDir = join(dir, "blobs");
    const db = new KbDatabase(join(dir, "kb.db"));

    try {
      const kb = db.createBase({ name: "扫描件库" });
      const pdfBytes = buildScannedImageOnlyPdf();
      const parsed = await parsePdfBuffer(pdfBytes);
      expect(parsed.isNoTextLayer).toBe(true);
      expect(parsed.noTextPageNumbers).toEqual([1]);

      const stored = await storeBufferToCas(blobsDir, pdfBytes, "scan.pdf");
      const doc = db.createDocumentRecord({
        kbId: kb.id,
        path: "scan.pdf",
        sourceKind: "upload",
        blobRelPath: stored.blobRelPath,
        mimeType: "application/pdf",
        byteSize: stored.byteSize,
        contentHash: stored.contentHash,
      });

      const indexer = new KbIndexer({ db, blobsDir });
      const finished = await indexer.enqueueDocument(doc.id);
      expect(finished.status).toBe("no_text_layer");
      expect(finished.noTextPages).toBe(1);
      expect(finished.chunkCount).toBe(0);
    } finally {
      db.close();
    }
  });

  it("traverses deep DOCX XML (headings, tables, w:sdt, w:ins, text boxes, w:altChunk) and skips mc:Fallback & w:del", () => {
    const enc = new TextEncoder();
    const docxZip = zipSync({
      "word/styles.xml": enc.encode(
        `<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="H1"><w:name w:val="Heading 1"/></w:style></w:styles>`,
      ),
      "word/_rels/document.xml.rels": enc.encode(
        `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rAlt1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/aFChunk" Target="embedded.html"/></Relationships>`,
      ),
      "word/embedded.html": enc.encode(
        "<html><body><script>ignoreMe()</script><h2>内嵌附件条款</h2><p>外包验收标准</p></body></html>",
      ),
      "word/document.xml": enc.encode(
        `<?xml version="1.0" encoding="UTF-8"?>
        <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
                    xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
                    xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
                    xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">
          <w:body>
            <w:p><w:pPr><w:pStyle w:val="H1"/></w:pPr><w:r><w:t>采购制度总纲</w:t></w:r></w:p>
            <w:sdt><w:sdtContent>
              <w:p><w:r><w:t>内容控件正文：年度框架协议须法务复核。</w:t></w:r></w:p>
            </w:sdtContent></w:sdt>
            <w:p>
              <w:ins><w:r><w:t>新增修订条款：电子签名同等有效。</w:t></w:r></w:ins>
              <w:del><w:r><w:delText>已废弃旧条款文本</w:delText></w:r></w:del>
            </w:p>
            <w:p>
              <mc:AlternateContent>
                <mc:Choice Requires="wps">
                  <w:r><wps:txbx><w:txbxContent><w:p><w:r><w:t>文本框唯一注意事项</w:t></w:r></w:p></w:txbxContent></wps:txbx></w:r>
                </mc:Choice>
                <mc:Fallback>
                  <w:r><w:txbxContent><w:p><w:r><w:t>文本框唯一注意事项</w:t></w:r></w:p></w:txbxContent></w:r>
                </mc:Fallback>
              </mc:AlternateContent>
            </w:p>
            <w:tbl>
              <w:tr><w:tc><w:p><w:r><w:t>级别</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>审批人</w:t></w:r></w:p></w:tc></w:tr>
              <w:tr><w:tc><w:p><w:r><w:t>五万元内</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>部门主管</w:t></w:r></w:p></w:tc></w:tr>
            </w:tbl>
            <w:altChunk r:id="rAlt1"/>
          </w:body>
        </w:document>`,
      ),
    });

    const docx = parseDocxBuffer(docxZip);
    const text = docx.pages[0]?.text ?? "";
    expect(text).toContain("# 采购制度总纲");
    expect(text).toContain("内容控件正文：年度框架协议须法务复核。");
    expect(text).toContain("新增修订条款：电子签名同等有效。");
    expect(text).not.toContain("已废弃旧条款文本");
    // Text box text must appear exactly ONCE (mc:Fallback skipped)
    expect(text.split("文本框唯一注意事项").length - 1).toBe(1);
    expect(text).toContain("| 级别 | 审批人 |");
    expect(text).toContain("| 五万元内 | 部门主管 |");
    expect(text).toContain("内嵌附件条款");
    expect(text).toContain("外包验收标准");
    expect(text).not.toContain("ignoreMe");
  });

  it("parses PPTX slides + speaker notes, XLSX row/col caps, and GB18030/HTML/CSV text", () => {
    const enc = new TextEncoder();

    const pptxZip = zipSync({
      "ppt/slides/slide1.xml": enc.encode(
        `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>第一页产品路线图</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
      ),
      "ppt/slides/slide2.xml": enc.encode(
        `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>第二页营收目标</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
      ),
      "ppt/notesSlides/notesSlide2.xml": enc.encode(
        `<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>重点强调Q4增长率</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`,
      ),
    });
    const pptx = parsePptxBuffer(pptxZip);
    expect(pptx.totalPages).toBe(2);
    expect(pptx.pages[1]?.text).toContain("第二页营收目标");
    expect(pptx.pages[1]?.text).toContain("[演讲者备注] 重点强调Q4增长率");

    const xlsxZip = zipSync({
      "xl/sharedStrings.xml": enc.encode(`<sst><si><t>项目</t></si><si><t>预算</t></si><si><t>云服务</t></si></sst>`),
      "xl/workbook.xml": enc.encode(
        `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="预算表" r:id="rId1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": enc.encode(
        `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      ),
      "xl/worksheets/sheet1.xml": enc.encode(
        `<worksheet><sheetData>
          <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
          <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>50000</v></c></row>
          <row r="3"><c r="A3"><v>Line3</v></c></row>
          <row r="50000"><c r="A50000"><v>OverflowRow</v></c></row>
        </sheetData></worksheet>`,
      ),
    });
    const xlsx = parseXlsxBuffer(xlsxZip, { maxRowsPerSheet: 3 });
    expect(xlsx.pages[0]?.text).toContain("## 工作表：预算表");
    expect(xlsx.pages[0]?.text).toContain("| 项目 | 预算 |");
    expect(xlsx.pages[0]?.text).toContain("已截断");
    expect(xlsx.pages[0]?.text).not.toContain("OverflowRow");

    // GB18030/GBK fallback bytes for "中文报销规定"
    const gbkBytes = Uint8Array.from([0xd6, 0xd0, 0xce, 0xc4, 0xb1, 0xa8, 0xcf, 0xfa, 0xb9, 0xe6, 0xb6, 0xa8]);
    expect(decodeTextBufferWithFallback(gbkBytes)).toBe("中文报销规定");

    // HTML strips scripts/styles and preserves headings
    const htmlParsed = parsePlainTextBuffer(
      enc.encode("<html><head><style>body{}</style></head><body><h1>公告</h1><p>正式生效</p></body></html>"),
      "notice.html",
    );
    expect(htmlParsed.pages[0]?.text).toContain("# 公告");
    expect(htmlParsed.pages[0]?.text).toContain("正式生效");
    expect(htmlParsed.pages[0]?.text).not.toContain("body{}");

    // CSV formatted as Markdown table
    const csvParsed = parsePlainTextBuffer(enc.encode("部门,额度\n研发,8000\n市场,5000\n"), "budget.csv");
    expect(csvParsed.pages[0]?.text).toContain("| 部门 | 额度 |");
    expect(csvParsed.pages[0]?.text).toContain("| 研发 | 8000 |");
  });
});
