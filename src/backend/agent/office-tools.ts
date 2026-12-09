import { randomUUID } from "node:crypto";
import { lstat, mkdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { attachmentMimeTypeForName, XLSX_MIME_TYPE } from "@crewbot/contracts/attachment-files";
import { BRAND_NAME } from "@crewbot/contracts/brand";
import { INPUT_LIMITS } from "@crewbot/contracts/input-limits";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  LevelFormat,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from "docx";
import ExcelJS from "exceljs";
import { z } from "zod";
import { isPathInside } from "../path-containment";
import { isWithin, workspacePathFromInput } from "../workspace-paths";
import { libraryFolderArgument } from "./library-folder-tools";

export const DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const DEFAULT_CJK_FONT = "Microsoft YaHei";
const DEFAULT_LATIN_FONT = "Calibri";
const DEFAULT_BODY_SIZE_PT = 11;
const HEX_COLOR_RE = /^#?([0-9a-fA-F]{6})$/u;
const EXCEL_INVALID_SHEET_CHARS_RE = /[:\\/?*[\]]+/gu;
const CONTROL_CHAR_RE = /\p{Cc}/u;

/** Standard number format presets for `crewbot.create_xlsx`. */
export const XLSX_NUMBER_FORMATS = {
  text: "@",
  integer: "#,##0",
  decimal: "#,##0.00",
  currency_cny: "¥#,##0.00",
  currency_usd: "$#,##0.00",
  percent: "0.00%",
  date: "yyyy-mm-dd",
  datetime: "yyyy-mm-dd hh:mm",
} as const;

export type XlsxFormatPreset = keyof typeof XLSX_NUMBER_FORMATS;

const alignmentSchema = z.enum(["left", "center", "right", "justify"]);
const tableAlignmentSchema = z.enum(["left", "center", "right"]);
const hexColorSchema = z
  .string()
  .trim()
  .regex(HEX_COLOR_RE, "Color must be a 6-digit hex code such as #1E293B or 1E293B.");

const docxHeadingBlockSchema = z.strictObject({
  type: z.literal("heading"),
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  text: z.string().trim().min(1).max(500),
});

const docxParagraphBlockSchema = z.strictObject({
  type: z.literal("paragraph"),
  text: z.string().min(1).max(20_000),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  align: alignmentSchema.optional(),
  color: hexColorSchema.optional(),
  indent: z.boolean().optional(),
});

const docxBulletsBlockSchema = z.strictObject({
  type: z.literal("bullets"),
  items: z.array(z.string().trim().min(1).max(4_000)).min(1).max(200),
  ordered: z.boolean().optional(),
});

const docxTableCellValueSchema = z.union([z.string().max(4_000), z.number().finite(), z.boolean(), z.null()]);

const docxTableBlockSchema = z.strictObject({
  type: z.literal("table"),
  headers: z.array(z.string().max(400)).min(1).max(30),
  rows: z.array(z.array(docxTableCellValueSchema).max(30)).max(1_000),
  columnWidthsPct: z.array(z.number().positive().max(100)).min(1).max(30).optional(),
  alignments: z.array(tableAlignmentSchema).min(1).max(30).optional(),
  caption: z.string().trim().max(300).optional(),
  striped: z.boolean().optional(),
});

const docxCalloutBlockSchema = z.strictObject({
  type: z.literal("callout"),
  title: z.string().trim().max(200).optional(),
  text: z.string().min(1).max(10_000),
  tone: z.enum(["info", "note", "warning"]).optional(),
});

const docxPageBreakBlockSchema = z.strictObject({
  type: z.literal("pageBreak"),
});

export const docxBlockSchema = z.union([
  docxHeadingBlockSchema,
  docxParagraphBlockSchema,
  docxBulletsBlockSchema,
  docxTableBlockSchema,
  docxCalloutBlockSchema,
  docxPageBreakBlockSchema,
]);

const docxMetadataSchema = z.strictObject({
  author: z.string().trim().max(120).optional(),
  organization: z.string().trim().max(200).optional(),
  department: z.string().trim().max(200).optional(),
  date: z.string().trim().max(64).optional(),
  version: z.string().trim().max(64).optional(),
  documentNo: z.string().trim().max(120).optional(),
  classification: z.string().trim().max(64).optional(),
  tags: z.array(z.string().trim().min(1).max(48)).max(12).optional(),
});

const docxHeaderSchema = z.union([
  z.string().trim().min(1).max(240),
  z.strictObject({
    text: z.string().trim().min(1).max(240),
    align: tableAlignmentSchema.optional(),
  }),
]);

const docxFooterSchema = z.strictObject({
  text: z.string().trim().max(240).optional(),
  showPageNumbers: z.boolean().optional(),
  pageNumberFormat: z.enum(["page_of_total", "page_only"]).optional(),
  align: tableAlignmentSchema.optional(),
});

const docxFontSchema = z.strictObject({
  cjk: z.string().trim().min(1).max(80).optional(),
  latin: z.string().trim().min(1).max(80).optional(),
  sizePt: z.number().min(8).max(24).optional(),
});

export const createDocxToolSchema = z.strictObject({
  path: z
    .string()
    .trim()
    .min(1)
    .max(INPUT_LIMITS.path)
    .describe('Relative or workspace file path, e.g. "reports/q1-summary.docx". ".docx" is added automatically.'),
  title: z.string().trim().min(1).max(300).describe("Document or report title."),
  subtitle: z.string().trim().max(500).optional().describe("Optional subtitle shown below the title."),
  metadata: docxMetadataSchema
    .optional()
    .describe("Optional report metadata such as author, department, date, version."),
  header: docxHeaderSchema.optional().describe("Optional running page header text."),
  footer: docxFooterSchema
    .optional()
    .describe("Optional running page footer with optional page numbers (default page numbers on when footer is set)."),
  font: docxFontSchema
    .optional()
    .describe("Optional font override. Defaults to Microsoft YaHei for CJK and Calibri for Latin."),
  blocks: z
    .array(docxBlockSchema)
    .min(1)
    .max(500)
    .describe(
      "Ordered document blocks: heading (H1-H3), paragraph, bullets (bulleted/numbered), table, callout, pageBreak.",
    ),
  attachToResponse: z
    .boolean()
    .optional()
    .describe("Attach the generated .docx file directly to the conversation response (default true)."),
  folder: libraryFolderArgument.optional(),
  overwrite: z.boolean().optional().describe("Overwrite an existing file at path (default true)."),
});

export type CreateDocxInput = z.infer<typeof createDocxToolSchema>;

const xlsxFormatPresetSchema = z.enum([
  "text",
  "integer",
  "decimal",
  "currency_cny",
  "currency_usd",
  "percent",
  "date",
  "datetime",
]);

const xlsxColumnSchema = z.strictObject({
  header: z.string().max(200),
  key: z.string().trim().min(1).max(80).optional(),
  width: z.number().min(4).max(120).optional(),
  numFmt: z.string().min(1).max(120).optional(),
  format: xlsxFormatPresetSchema.optional(),
  align: tableAlignmentSchema.optional(),
});

const xlsxPrimitiveCellSchema = z.union([z.string().max(20_000), z.number().finite(), z.boolean(), z.null()]);

const xlsxRichCellSchema = z
  .strictObject({
    value: xlsxPrimitiveCellSchema.optional(),
    formula: z.string().trim().min(1).max(4_000).optional(),
    result: z.union([z.string().max(4_000), z.number().finite(), z.boolean()]).optional(),
    numFmt: z.string().min(1).max(120).optional(),
    format: xlsxFormatPresetSchema.optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    align: tableAlignmentSchema.optional(),
    fill: hexColorSchema.optional(),
    color: hexColorSchema.optional(),
  })
  .refine((cell) => cell.value !== undefined || cell.formula !== undefined, {
    message: "A cell object must specify either value or formula.",
  });

const xlsxCellSchema = z.union([xlsxPrimitiveCellSchema, xlsxRichCellSchema]);

const xlsxSheetSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(64).describe("Worksheet tab name (auto-sanitized to Excel 31-char rules)."),
    title: z.string().trim().max(200).optional().describe("Optional merged banner title above the header row."),
    columns: z.array(xlsxColumnSchema).min(1).max(100).optional().describe("Column definitions with width and numFmt."),
    headers: z
      .array(z.string().max(200))
      .min(1)
      .max(100)
      .optional()
      .describe("Shorthand header labels if columns is omitted."),
    rows: z
      .array(z.array(xlsxCellSchema).max(100))
      .max(25_000)
      .describe(
        'Data rows. Strings starting with "=" (e.g. "=SUM(B2:B10)") or { formula: "SUM(B2:B10)" } become native Excel formulas.',
      ),
    freezeHeader: z.boolean().optional().describe("Freeze the header row (default true)."),
    autoFilter: z
      .boolean()
      .optional()
      .describe("Add Excel AutoFilter to the header row (default true when headers exist)."),
    striped: z.boolean().optional().describe("Alternating subtle row tint (default true)."),
    totalRow: z.boolean().optional().describe("Highlight the final row as a bold summary/total row (default false)."),
  })
  .refine((sheet) => sheet.columns !== undefined || sheet.headers !== undefined || sheet.rows.length > 0, {
    message: "Each sheet must define columns, headers, or at least one row.",
  });

export const createXlsxToolSchema = z.strictObject({
  path: z
    .string()
    .trim()
    .min(1)
    .max(INPUT_LIMITS.path)
    .describe('Relative or workspace file path, e.g. "reports/financials.xlsx". ".xlsx" is added automatically.'),
  author: z.string().trim().max(120).optional().describe("Optional workbook author metadata."),
  sheets: z.array(xlsxSheetSchema).min(1).max(32).describe("One or more worksheets to generate."),
  attachToResponse: z
    .boolean()
    .optional()
    .describe("Attach the generated .xlsx file directly to the conversation response (default true)."),
  folder: libraryFolderArgument.optional(),
  overwrite: z.boolean().optional().describe("Overwrite an existing file at path (default true)."),
});

export type CreateXlsxInput = z.infer<typeof createXlsxToolSchema>;

export const OFFICE_TOOL_NAMES: ReadonlySet<string> = new Set(["create_docx", "create_xlsx"]);

export const OFFICE_TOOL_DEFINITIONS = [
  {
    name: "create_docx",
    description:
      "Generate a styled native Microsoft Word (.docx) document or report inside the agent workspace with title, metadata, headings (H1-H3), paragraphs, bullet/numbered lists, styled tables, callouts, headers/footers with page numbers, and CJK-friendly typography. Attaches the file directly to the conversation response by default.",
    shape: createDocxToolSchema.shape,
  },
  {
    name: "create_xlsx",
    description:
      'Generate a styled native Microsoft Excel (.xlsx) workbook or spreadsheet inside the agent workspace with multiple sheets, styled frozen headers, auto-sized or explicit column widths, number/currency/percent/date numFmt formatting, and real native Excel formulas ({ formula: "SUM(B2:B10)" } or "=SUM(B2:B10)"). Attaches the file directly to the conversation response by default.',
    shape: createXlsxToolSchema.shape,
  },
] as const;

export interface OfficeDocxSummary {
  title: string;
  blockCount: number;
  headingCount: number;
  paragraphCount: number;
  listCount: number;
  tableCount: number;
  hasHeader: boolean;
  hasFooter: boolean;
}

export interface OfficeXlsxSheetSummary {
  name: string;
  rowCount: number;
  columnCount: number;
  formulaCount: number;
}

export interface OfficeXlsxSummary {
  sheetCount: number;
  totalRows: number;
  totalFormulas: number;
  sheets: OfficeXlsxSheetSummary[];
}

export interface OfficeDocumentResult<TSummary = OfficeDocxSummary | OfficeXlsxSummary> {
  status: "created";
  kind: "docx" | "xlsx";
  path: string;
  relativePath: string;
  filename: string;
  size: number;
  mimeType: string;
  summary: TSummary;
}

export interface OfficePathOptions {
  workspacePath: string;
  agentId?: string;
  allowedRoots?: readonly string[];
  overwrite?: boolean;
}

export interface ResolvedOfficeOutputPath {
  absolutePath: string;
  relativePath: string;
  filename: string;
  containedRoot: string;
}

/**
 * Resolves an output path for `create_docx` / `create_xlsx` strictly within the agent's workspace
 * (or explicit `allowedRoots`), rejecting path traversal, control characters, symlinks escaping
 * containment, and existing directories.
 */
export async function resolveContainedOutputPath(
  inputPath: string,
  extension: ".docx" | ".xlsx",
  options: OfficePathOptions,
): Promise<ResolvedOfficeOutputPath> {
  const trimmed = inputPath.trim();
  if (!trimmed || trimmed.length > INPUT_LIMITS.path) {
    throw new Error("Output path must be a non-empty path within the allowed length.");
  }
  if (trimmed.includes("\0") || CONTROL_CHAR_RE.test(trimmed)) {
    throw new Error("Output path contains invalid control characters.");
  }

  const realWorkspace = await realpath(options.workspacePath);
  const realAllowedRoots: string[] = [realWorkspace];
  for (const extraRoot of options.allowedRoots ?? []) {
    try {
      const resolvedExtra = await realpath(extraRoot);
      if (!realAllowedRoots.includes(resolvedExtra)) realAllowedRoots.push(resolvedExtra);
    } catch {
      // Missing or inaccessible additional folders are skipped.
    }
  }

  const mapped = options.agentId
    ? workspacePathFromInput(options.workspacePath, options.agentId, trimmed)
    : isAbsolute(trimmed)
      ? trimmed
      : join(options.workspacePath, trimmed.replaceAll("\\", "/"));

  const withExtension = mapped.toLowerCase().endsWith(extension) ? mapped : `${mapped}${extension}`;
  const normalizedTarget = resolve(withExtension);

  const fileBase = basename(normalizedTarget);
  if (!fileBase || fileBase === "." || fileBase === ".." || fileBase.toLowerCase() === extension) {
    throw new Error(`Output path must include a valid file name ending with ${extension}.`);
  }

  const { realAncestor, tailSegments } = await resolveNearestExistingAncestor(normalizedTarget);
  const canonicalTarget = tailSegments.length > 0 ? join(realAncestor, ...tailSegments) : realAncestor;

  const containedRoot = realAllowedRoots.find(
    (root) => isPathInside(root, canonicalTarget) && isWithin(root, canonicalTarget),
  );
  if (!containedRoot) {
    throw new Error("Output path must stay inside the agent workspace directory; path traversal is not allowed.");
  }

  try {
    const existing = await lstat(canonicalTarget);
    if (existing.isSymbolicLink()) {
      throw new Error("Refusing to write to a symbolic link.");
    }
    if (existing.isDirectory()) {
      throw new Error("Output path points to an existing directory.");
    }
    if (options.overwrite === false) {
      throw new Error(`File already exists at ${fileBase} and overwrite is disabled.`);
    }
  } catch (error) {
    if (!isEnoent(error)) throw error;
  }

  const relativePath = relative(realWorkspace, canonicalTarget).replaceAll(sep, "/");
  return {
    absolutePath: canonicalTarget,
    relativePath: isPathInside(realWorkspace, canonicalTarget) ? relativePath : canonicalTarget.replaceAll(sep, "/"),
    filename: basename(canonicalTarget),
    containedRoot,
  };
}

/** Creates parent directories, re-verifies realpath containment (TOCTOU guard), and writes atomically. */
async function writeContainedBinary(target: ResolvedOfficeOutputPath, bytes: Uint8Array): Promise<number> {
  const parent = dirname(target.absolutePath);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const realParent = await realpath(parent);
  if (!isPathInside(target.containedRoot, realParent)) {
    throw new Error("Output parent directory resolved outside the allowed workspace.");
  }
  const finalPath = join(realParent, target.filename);
  const tempPath = join(realParent, `.${target.filename}.${randomUUID().slice(0, 8)}.tmp`);
  try {
    await writeFile(tempPath, bytes, { mode: 0o600 });
    await rename(tempPath, finalPath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
  const info = await stat(finalPath);
  return info.size;
}

/** Generates a native Word (.docx) document inside the allowed workspace. */
export async function createDocxDocument(
  rawInput: unknown,
  options: OfficePathOptions,
): Promise<OfficeDocumentResult<OfficeDocxSummary>> {
  const input = createDocxToolSchema.parse(rawInput);
  const target = await resolveContainedOutputPath(input.path, ".docx", {
    ...options,
    overwrite: input.overwrite ?? true,
  });

  const cjkFont = input.font?.cjk ?? DEFAULT_CJK_FONT;
  const latinFont = input.font?.latin ?? DEFAULT_LATIN_FONT;
  const bodySizeHalfPt = Math.round((input.font?.sizePt ?? DEFAULT_BODY_SIZE_PT) * 2);
  const fontSpec = { ascii: latinFont, hAnsi: latinFont, eastAsia: cjkFont, cs: cjkFont };

  const children: Array<Paragraph | Table> = [];
  let headingCount = 0;
  let paragraphCount = 0;
  let listCount = 0;
  let tableCount = 0;

  children.push(
    new Paragraph({
      spacing: { before: 0, after: input.subtitle || input.metadata ? 120 : 280 },
      children: [
        new TextRun({
          text: input.title,
          font: fontSpec,
          bold: true,
          size: 40,
          color: "0F172A",
        }),
      ],
    }),
  );

  if (input.subtitle) {
    children.push(
      new Paragraph({
        spacing: { before: 0, after: input.metadata ? 140 : 240 },
        children: [
          new TextRun({
            text: input.subtitle,
            font: fontSpec,
            size: 24,
            color: "475569",
          }),
        ],
      }),
    );
  }

  if (input.metadata) {
    const entries = formatMetadataEntries(input.metadata);
    if (entries.length > 0) {
      children.push(
        new Paragraph({
          spacing: { before: 40, after: 260 },
          border: {
            top: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
          },
          shading: { type: ShadingType.CLEAR, color: "auto", fill: "F8FAFC" },
          children: entries.flatMap((entry, index) => [
            ...(index > 0 ? [new TextRun({ text: "   |   ", font: fontSpec, size: 18, color: "94A3B8" })] : []),
            new TextRun({ text: `${entry.label}: `, font: fontSpec, bold: true, size: 18, color: "334155" }),
            new TextRun({ text: entry.value, font: fontSpec, size: 18, color: "475569" }),
          ]),
        }),
      );
    }
  }

  for (const block of input.blocks) {
    switch (block.type) {
      case "heading": {
        headingCount += 1;
        const levelConfig =
          block.level === 1
            ? { heading: HeadingLevel.HEADING_1, size: 32, before: 300, after: 120, color: "0F172A" }
            : block.level === 2
              ? { heading: HeadingLevel.HEADING_2, size: 26, before: 240, after: 100, color: "1E293B" }
              : { heading: HeadingLevel.HEADING_3, size: 22, before: 180, after: 80, color: "334155" };
        children.push(
          new Paragraph({
            heading: levelConfig.heading,
            spacing: { before: levelConfig.before, after: levelConfig.after },
            children: [
              new TextRun({
                text: block.text,
                font: fontSpec,
                bold: true,
                size: levelConfig.size,
                color: levelConfig.color,
              }),
            ],
          }),
        );
        break;
      }
      case "paragraph": {
        paragraphCount += 1;
        const lines = block.text.split(/\r?\n/u);
        children.push(
          new Paragraph({
            alignment: mapDocxAlignment(block.align),
            spacing: { before: 40, after: 140, line: 300 },
            ...(block.indent ? { indent: { firstLine: 440 } } : {}),
            children: lines.flatMap((line, lineIndex) => [
              new TextRun({
                text: line,
                font: fontSpec,
                size: bodySizeHalfPt,
                ...(block.bold ? { bold: true } : {}),
                ...(block.italic ? { italics: true } : {}),
                color: normalizeHex(block.color) ?? "1E293B",
                ...(lineIndex > 0 ? { break: 1 } : {}),
              }),
            ]),
          }),
        );
        break;
      }
      case "bullets": {
        listCount += 1;
        const reference = block.ordered ? "crewbot-ordered" : "crewbot-bullets";
        for (const item of block.items) {
          children.push(
            new Paragraph({
              numbering: { reference, level: 0 },
              spacing: { before: 20, after: 80, line: 280 },
              children: [
                new TextRun({
                  text: item,
                  font: fontSpec,
                  size: bodySizeHalfPt,
                  color: "1E293B",
                }),
              ],
            }),
          );
        }
        break;
      }
      case "table": {
        tableCount += 1;
        if (block.caption) {
          children.push(
            new Paragraph({
              spacing: { before: 120, after: 60 },
              children: [
                new TextRun({
                  text: block.caption,
                  font: fontSpec,
                  bold: true,
                  size: 20,
                  color: "334155",
                }),
              ],
            }),
          );
        }
        children.push(buildDocxTable(block, fontSpec, bodySizeHalfPt));
        children.push(new Paragraph({ spacing: { before: 0, after: 140 }, children: [] }));
        break;
      }
      case "callout": {
        paragraphCount += 1;
        const palette =
          block.tone === "warning"
            ? { border: "D97706", fill: "FFFBEB", title: "92400E" }
            : block.tone === "note"
              ? { border: "64748B", fill: "F8FAFC", title: "334155" }
              : { border: "3B82F6", fill: "EFF6FF", title: "1D4ED8" };
        children.push(
          new Paragraph({
            spacing: { before: 120, after: 160, line: 280 },
            indent: { left: 200, right: 120 },
            border: {
              left: { style: BorderStyle.SINGLE, size: 18, color: palette.border, space: 12 },
            },
            shading: { type: ShadingType.CLEAR, color: "auto", fill: palette.fill },
            children: [
              ...(block.title
                ? [
                    new TextRun({
                      text: `${block.title}`,
                      font: fontSpec,
                      bold: true,
                      size: bodySizeHalfPt,
                      color: palette.title,
                    }),
                    new TextRun({ text: "", break: 1 }),
                  ]
                : []),
              new TextRun({
                text: block.text,
                font: fontSpec,
                size: bodySizeHalfPt,
                color: "1E293B",
              }),
            ],
          }),
        );
        break;
      }
      case "pageBreak": {
        children.push(new Paragraph({ children: [new PageBreak()] }));
        break;
      }
    }
  }

  const headerSpec =
    input.header === undefined
      ? null
      : typeof input.header === "string"
        ? { text: input.header, align: "right" as const }
        : { text: input.header.text, align: input.header.align ?? ("right" as const) };

  const headers = headerSpec
    ? {
        default: new Header({
          children: [
            new Paragraph({
              alignment: mapDocxAlignment(headerSpec.align),
              border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: "E2E8F0", space: 4 } },
              children: [
                new TextRun({
                  text: headerSpec.text,
                  font: fontSpec,
                  size: 18,
                  color: "64748B",
                }),
              ],
            }),
          ],
        }),
      }
    : undefined;

  const footers = input.footer ? { default: buildDocxFooter(input.footer, fontSpec) } : undefined;

  const document = new Document({
    creator: input.metadata?.author ?? BRAND_NAME,
    title: input.title,
    ...(input.subtitle ? { description: input.subtitle } : {}),
    styles: {
      default: {
        document: {
          run: {
            font: fontSpec,
            size: bodySizeHalfPt,
            color: "1E293B",
          },
        },
      },
    },
    numbering: {
      config: [
        {
          reference: "crewbot-bullets",
          levels: [
            {
              level: 0,
              format: LevelFormat.BULLET,
              text: "•",
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 480, hanging: 240 } } },
            },
          ],
        },
        {
          reference: "crewbot-ordered",
          levels: [
            {
              level: 0,
              format: LevelFormat.DECIMAL,
              text: "%1.",
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 480, hanging: 240 } } },
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
          },
        },
        ...(headers ? { headers } : {}),
        ...(footers ? { footers } : {}),
        children,
      },
    ],
  });

  const buffer = await Packer.toBuffer(document);
  const size = await writeContainedBinary(target, buffer);

  return {
    status: "created",
    kind: "docx",
    path: target.absolutePath,
    relativePath: target.relativePath,
    filename: target.filename,
    size,
    mimeType: attachmentMimeTypeForName(target.filename) || DOCX_MIME_TYPE,
    summary: {
      title: input.title,
      blockCount: input.blocks.length,
      headingCount,
      paragraphCount,
      listCount,
      tableCount,
      hasHeader: headerSpec !== null,
      hasFooter: input.footer !== undefined,
    },
  };
}

/** Generates a native Excel (.xlsx) workbook inside the allowed workspace. */
export async function createXlsxWorkbook(
  rawInput: unknown,
  options: OfficePathOptions,
): Promise<OfficeDocumentResult<OfficeXlsxSummary>> {
  const input = createXlsxToolSchema.parse(rawInput);
  const target = await resolveContainedOutputPath(input.path, ".xlsx", {
    ...options,
    overwrite: input.overwrite ?? true,
  });

  const workbook = new ExcelJS.Workbook();
  workbook.creator = input.author ?? BRAND_NAME;
  workbook.created = new Date();
  workbook.modified = workbook.created;

  const usedSheetNames = new Set<string>();
  const sheetSummaries: OfficeXlsxSheetSummary[] = [];
  let totalRows = 0;
  let totalFormulas = 0;

  for (const sheetInput of input.sheets) {
    const safeName = uniqueExcelSheetName(sheetInput.name, usedSheetNames);
    const worksheet = workbook.addWorksheet(safeName, {
      properties: { defaultRowHeight: 22 },
    });

    const columnDefs = resolveSheetColumns(sheetInput);
    const colCount = Math.max(
      columnDefs.length,
      sheetInput.rows.reduce((max, row) => Math.max(max, row.length), 0),
    );
    const maxDisplayWidths = Array.from({ length: colCount }, () => 10);

    let currentRowIndex = 1;
    if (sheetInput.title) {
      const titleRow = worksheet.getRow(currentRowIndex);
      titleRow.getCell(1).value = sheetInput.title;
      titleRow.getCell(1).font = { name: DEFAULT_CJK_FONT, size: 13, bold: true, color: { argb: "FF0F172A" } };
      titleRow.getCell(1).alignment = { vertical: "middle", horizontal: "left" };
      titleRow.height = 28;
      if (colCount > 1) worksheet.mergeCells(currentRowIndex, 1, currentRowIndex, colCount);
      currentRowIndex += 1;
    }

    let headerRowIndex: number | null = null;
    if (columnDefs.length > 0) {
      headerRowIndex = currentRowIndex;
      const headerRow = worksheet.getRow(headerRowIndex);
      headerRow.height = 26;
      for (let colIndex = 0; colIndex < colCount; colIndex += 1) {
        const colSpec = columnDefs[colIndex];
        const headerText = colSpec?.header ?? "";
        const cell = headerRow.getCell(colIndex + 1);
        cell.value = headerText;
        cell.font = { name: DEFAULT_CJK_FONT, size: 10.5, bold: true, color: { argb: "FF0F172A" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEBF3FA" } };
        cell.alignment = {
          vertical: "middle",
          horizontal: colSpec?.align ?? "left",
          wrapText: true,
        };
        cell.border = {
          top: { style: "thin", color: { argb: "FFCBD5E1" } },
          left: { style: "thin", color: { argb: "FFCBD5E1" } },
          right: { style: "thin", color: { argb: "FFCBD5E1" } },
          bottom: { style: "medium", color: { argb: "FF93C5FD" } },
        };
        maxDisplayWidths[colIndex] = Math.max(maxDisplayWidths[colIndex] ?? 10, displayWidth(headerText));
      }
      currentRowIndex += 1;
    }

    let formulaCount = 0;
    const striped = sheetInput.striped ?? true;
    const hasTotalRow = sheetInput.totalRow === true && sheetInput.rows.length > 0;

    for (let rowOffset = 0; rowOffset < sheetInput.rows.length; rowOffset += 1) {
      const rowValues = sheetInput.rows[rowOffset] ?? [];
      const row = worksheet.getRow(currentRowIndex);
      const isTotal = hasTotalRow && rowOffset === sheetInput.rows.length - 1;
      const isZebra = striped && !isTotal && rowOffset % 2 === 1;
      let maxLines = 1;

      for (let colIndex = 0; colIndex < colCount; colIndex += 1) {
        const rawCell = rowValues[colIndex];
        const colSpec = columnDefs[colIndex];
        const cell = row.getCell(colIndex + 1);
        const parsed = normalizeXlsxCell(rawCell);

        if (parsed.formula !== undefined) {
          formulaCount += 1;
          cell.value =
            parsed.result !== undefined
              ? { formula: parsed.formula, result: parsed.result }
              : { formula: parsed.formula };
        } else if (parsed.value !== undefined) {
          cell.value = parsed.value;
        }

        const resolvedNumFmt =
          parsed.numFmt ??
          (parsed.format ? XLSX_NUMBER_FORMATS[parsed.format] : undefined) ??
          colSpec?.numFmt ??
          (colSpec?.format ? XLSX_NUMBER_FORMATS[colSpec.format] : undefined);
        if (resolvedNumFmt) cell.numFmt = resolvedNumFmt;

        const isNumeric = typeof parsed.value === "number" || parsed.formula !== undefined;
        cell.font = {
          name: DEFAULT_CJK_FONT,
          size: 10,
          bold: parsed.bold ?? isTotal,
          italic: parsed.italic ?? false,
          color: { argb: toArgb(parsed.color) ?? "FF1E293B" },
        };
        cell.alignment = {
          vertical: "middle",
          horizontal: parsed.align ?? colSpec?.align ?? (isNumeric ? "right" : "left"),
          wrapText: typeof parsed.value === "string" && parsed.value.includes("\n"),
        };

        const fillArgb = toArgb(parsed.fill) ?? (isTotal ? "FFEBF3FA" : isZebra ? "FFF8FAFC" : undefined);
        if (fillArgb) {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fillArgb } };
        }
        cell.border = isTotal
          ? {
              top: { style: "thin", color: { argb: "FF64748B" } },
              bottom: { style: "double", color: { argb: "FF64748B" } },
              left: { style: "thin", color: { argb: "FFE2E8F0" } },
              right: { style: "thin", color: { argb: "FFE2E8F0" } },
            }
          : {
              top: { style: "thin", color: { argb: "FFE2E8F0" } },
              bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
              left: { style: "thin", color: { argb: "FFE2E8F0" } },
              right: { style: "thin", color: { argb: "FFE2E8F0" } },
            };

        const sample = cellDisplaySample(parsed);
        if (sample) {
          maxDisplayWidths[colIndex] = Math.max(maxDisplayWidths[colIndex] ?? 10, displayWidth(sample));
          const lines = sample.split(/\r?\n/u).length;
          if (lines > maxLines) maxLines = lines;
        }
      }

      row.height = Math.min(120, Math.max(isTotal ? 25 : 21, maxLines * 18));
      currentRowIndex += 1;
    }

    for (let colIndex = 0; colIndex < colCount; colIndex += 1) {
      const explicitWidth = columnDefs[colIndex]?.width;
      const autoWidth = Math.min(48, Math.max(10, (maxDisplayWidths[colIndex] ?? 10) + 4));
      worksheet.getColumn(colIndex + 1).width = explicitWidth ?? autoWidth;
    }

    if ((sheetInput.freezeHeader ?? true) && headerRowIndex !== null) {
      worksheet.views = [{ state: "frozen", ySplit: headerRowIndex }];
    }

    if ((sheetInput.autoFilter ?? true) && headerRowIndex !== null && colCount > 0) {
      worksheet.autoFilter = {
        from: { row: headerRowIndex, column: 1 },
        to: { row: headerRowIndex, column: colCount },
      };
    }

    totalRows += sheetInput.rows.length;
    totalFormulas += formulaCount;
    sheetSummaries.push({
      name: safeName,
      rowCount: sheetInput.rows.length,
      columnCount: colCount,
      formulaCount,
    });
  }

  const outputBuffer = await workbook.xlsx.writeBuffer();
  const bytes = outputBuffer instanceof Uint8Array ? outputBuffer : new Uint8Array(outputBuffer);
  const size = await writeContainedBinary(target, bytes);

  return {
    status: "created",
    kind: "xlsx",
    path: target.absolutePath,
    relativePath: target.relativePath,
    filename: target.filename,
    size,
    mimeType: attachmentMimeTypeForName(target.filename) || XLSX_MIME_TYPE,
    summary: {
      sheetCount: sheetSummaries.length,
      totalRows,
      totalFormulas,
      sheets: sheetSummaries,
    },
  };
}

function buildDocxTable(
  block: z.infer<typeof docxTableBlockSchema>,
  fontSpec: { ascii: string; hAnsi: string; eastAsia: string; cs: string },
  bodySizeHalfPt: number,
): Table {
  const columnCount = block.headers.length;
  const totalWidthDxa = 9360;
  const colWidths = computeTableWidthsDxa(columnCount, block.columnWidthsPct, totalWidthDxa);
  const striped = block.striped ?? true;

  const cellBorders = {
    top: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
    bottom: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
    left: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
    right: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
  };

  const cellMargins = { top: 90, bottom: 90, left: 130, right: 130 };

  const headerRow = new TableRow({
    tableHeader: true,
    children: block.headers.map((header, colIndex) => {
      const align = mapDocxAlignment(block.alignments?.[colIndex]);
      return new TableCell({
        width: { size: colWidths[colIndex] ?? Math.floor(totalWidthDxa / columnCount), type: WidthType.DXA },
        shading: { type: ShadingType.CLEAR, color: "auto", fill: "EBF3FA" },
        verticalAlign: VerticalAlign.CENTER,
        margins: cellMargins,
        borders: cellBorders,
        children: [
          new Paragraph({
            alignment: align,
            spacing: { before: 0, after: 0 },
            children: [
              new TextRun({
                text: header,
                font: fontSpec,
                bold: true,
                size: Math.max(18, bodySizeHalfPt - 1),
                color: "0F172A",
              }),
            ],
          }),
        ],
      });
    }),
  });

  const dataRows = block.rows.map(
    (row, rowIndex) =>
      new TableRow({
        children: Array.from({ length: columnCount }, (_, colIndex) => {
          const raw = row[colIndex];
          const text = raw === null || raw === undefined ? "" : String(raw);
          const defaultAlign = typeof raw === "number" ? "right" : "left";
          const align = mapDocxAlignment(block.alignments?.[colIndex] ?? defaultAlign);
          return new TableCell({
            width: { size: colWidths[colIndex] ?? Math.floor(totalWidthDxa / columnCount), type: WidthType.DXA },
            ...(striped && rowIndex % 2 === 1
              ? { shading: { type: ShadingType.CLEAR, color: "auto", fill: "F8FAFC" } }
              : {}),
            verticalAlign: VerticalAlign.CENTER,
            margins: cellMargins,
            borders: cellBorders,
            children: [
              new Paragraph({
                alignment: align,
                spacing: { before: 0, after: 0 },
                children: [
                  new TextRun({
                    text,
                    font: fontSpec,
                    size: Math.max(18, bodySizeHalfPt - 2),
                    color: "1E293B",
                  }),
                ],
              }),
            ],
          });
        }),
      }),
  );

  return new Table({
    width: { size: totalWidthDxa, type: WidthType.DXA },
    columnWidths: colWidths,
    rows: [headerRow, ...dataRows],
  });
}

function buildDocxFooter(
  footer: z.infer<typeof docxFooterSchema>,
  fontSpec: { ascii: string; hAnsi: string; eastAsia: string; cs: string },
): Footer {
  const showPageNumbers = footer.showPageNumbers ?? true;
  const pageNumberFormat = footer.pageNumberFormat ?? "page_of_total";
  const runs: TextRun[] = [];
  if (footer.text) {
    runs.push(new TextRun({ text: footer.text, font: fontSpec, size: 18, color: "64748B" }));
  }
  if (showPageNumbers) {
    if (footer.text) {
      runs.push(new TextRun({ text: "   |   ", font: fontSpec, size: 18, color: "94A3B8" }));
    }
    if (pageNumberFormat === "page_only") {
      runs.push(
        new TextRun({
          children: [PageNumber.CURRENT],
          font: fontSpec,
          size: 18,
          color: "64748B",
        }),
      );
    } else {
      runs.push(
        new TextRun({
          children: [PageNumber.CURRENT, " / ", PageNumber.TOTAL_PAGES],
          font: fontSpec,
          size: 18,
          color: "64748B",
        }),
      );
    }
  }
  return new Footer({
    children: [
      new Paragraph({
        alignment: mapDocxAlignment(footer.align ?? "center"),
        border: { top: { style: BorderStyle.SINGLE, size: 4, color: "E2E8F0", space: 4 } },
        children: runs,
      }),
    ],
  });
}

function computeTableWidthsDxa(
  columnCount: number,
  widthsPct: readonly number[] | undefined,
  totalWidthDxa: number,
): number[] {
  if (widthsPct && widthsPct.length === columnCount) {
    const sum = widthsPct.reduce((acc, value) => acc + value, 0);
    if (sum > 0) {
      const scaled = widthsPct.map((value) => Math.max(400, Math.round((value / sum) * totalWidthDxa)));
      const diff = totalWidthDxa - scaled.reduce((acc, value) => acc + value, 0);
      if (scaled.length > 0) scaled[scaled.length - 1] = Math.max(400, (scaled[scaled.length - 1] ?? 0) + diff);
      return scaled;
    }
  }
  const base = Math.floor(totalWidthDxa / columnCount);
  const widths = Array.from({ length: columnCount }, () => base);
  const remainder = totalWidthDxa - base * columnCount;
  if (widths.length > 0) widths[widths.length - 1] = (widths[widths.length - 1] ?? 0) + remainder;
  return widths;
}

function formatMetadataEntries(meta: z.infer<typeof docxMetadataSchema>): Array<{ label: string; value: string }> {
  const entries: Array<{ label: string; value: string }> = [];
  if (meta.author) entries.push({ label: "Author", value: meta.author });
  if (meta.organization) entries.push({ label: "Organization", value: meta.organization });
  if (meta.department) entries.push({ label: "Department", value: meta.department });
  if (meta.date) entries.push({ label: "Date", value: meta.date });
  if (meta.version) entries.push({ label: "Version", value: meta.version });
  if (meta.documentNo) entries.push({ label: "Doc No", value: meta.documentNo });
  if (meta.classification) entries.push({ label: "Classification", value: meta.classification });
  if (meta.tags?.length) entries.push({ label: "Tags", value: meta.tags.join(", ") });
  return entries;
}

function mapDocxAlignment(align: "left" | "center" | "right" | "justify" | undefined) {
  switch (align) {
    case "center":
      return AlignmentType.CENTER;
    case "right":
      return AlignmentType.RIGHT;
    case "justify":
      return AlignmentType.JUSTIFIED;
    default:
      return AlignmentType.LEFT;
  }
}

function normalizeHex(color: string | undefined): string | undefined {
  if (!color) return undefined;
  const match = HEX_COLOR_RE.exec(color);
  return match?.[1]?.toUpperCase();
}

function toArgb(color: string | undefined): string | undefined {
  const hex = normalizeHex(color);
  return hex ? `FF${hex}` : undefined;
}

function resolveSheetColumns(sheet: z.infer<typeof xlsxSheetSchema>): Array<z.infer<typeof xlsxColumnSchema>> {
  if (sheet.columns) return sheet.columns;
  if (sheet.headers) return sheet.headers.map((header) => ({ header }));
  return [];
}

interface NormalizedXlsxCell {
  value?: string | number | boolean | null;
  formula?: string;
  result?: string | number | boolean;
  numFmt?: string;
  format?: XlsxFormatPreset;
  bold?: boolean;
  italic?: boolean;
  align?: "left" | "center" | "right";
  fill?: string;
  color?: string;
}

function normalizeXlsxCell(raw: z.infer<typeof xlsxCellSchema> | undefined): NormalizedXlsxCell {
  if (raw === undefined) return {};
  if (raw === null || typeof raw === "number" || typeof raw === "boolean") return { value: raw };
  if (typeof raw === "string") {
    const formula = extractFormulaExpression(raw);
    if (formula !== null) return { formula };
    return { value: raw.startsWith("'=") ? raw.slice(1) : raw };
  }
  const explicitFormula =
    raw.formula !== undefined
      ? stripLeadingEquals(raw.formula)
      : typeof raw.value === "string"
        ? extractFormulaExpression(raw.value)
        : null;
  if (explicitFormula !== null) {
    return {
      formula: explicitFormula,
      ...(raw.result !== undefined ? { result: raw.result } : {}),
      ...(raw.numFmt !== undefined ? { numFmt: raw.numFmt } : {}),
      ...(raw.format !== undefined ? { format: raw.format } : {}),
      ...(raw.bold !== undefined ? { bold: raw.bold } : {}),
      ...(raw.italic !== undefined ? { italic: raw.italic } : {}),
      ...(raw.align !== undefined ? { align: raw.align } : {}),
      ...(raw.fill !== undefined ? { fill: raw.fill } : {}),
      ...(raw.color !== undefined ? { color: raw.color } : {}),
    };
  }
  return {
    ...(raw.value !== undefined ? { value: raw.value } : {}),
    ...(raw.numFmt !== undefined ? { numFmt: raw.numFmt } : {}),
    ...(raw.format !== undefined ? { format: raw.format } : {}),
    ...(raw.bold !== undefined ? { bold: raw.bold } : {}),
    ...(raw.italic !== undefined ? { italic: raw.italic } : {}),
    ...(raw.align !== undefined ? { align: raw.align } : {}),
    ...(raw.fill !== undefined ? { fill: raw.fill } : {}),
    ...(raw.color !== undefined ? { color: raw.color } : {}),
  };
}

function extractFormulaExpression(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("=") || trimmed.length < 2) return null;
  const expression = trimmed.slice(1).trim();
  return expression.length > 0 ? expression : null;
}

function stripLeadingEquals(formula: string): string {
  const trimmed = formula.trim();
  return trimmed.startsWith("=") ? trimmed.slice(1).trim() : trimmed;
}

function cellDisplaySample(cell: NormalizedXlsxCell): string {
  if (cell.formula !== undefined) {
    if (cell.result !== undefined) return String(cell.result);
    return String(cell.formula).length > 12 ? "00,000,000.00" : cell.formula;
  }
  if (cell.value === undefined || cell.value === null) return "";
  return String(cell.value);
}

/** Visual column width counting East Asian wide characters as 2 columns. */
function displayWidth(text: string): number {
  let widest = 0;
  for (const line of text.split(/\r?\n/u)) {
    let width = 0;
    for (const char of line) {
      const code = char.codePointAt(0) ?? 0;
      width += isWideCharacter(code) ? 2 : 1;
    }
    if (width > widest) widest = width;
  }
  return widest;
}

function isWideCharacter(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0x303e) ||
    (code >= 0x3040 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff01 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x20000 && code <= 0x2fffd)
  );
}

/** Sanitizes a worksheet name to Excel's 31-char limit and ensures uniqueness within a workbook. */
function uniqueExcelSheetName(raw: string, used: Set<string>): string {
  const cleaned =
    raw
      .replace(EXCEL_INVALID_SHEET_CHARS_RE, " ")
      .replace(/^'+|'+$/gu, "")
      .replace(/\s+/gu, " ")
      .trim()
      .slice(0, 31) || "Sheet";
  let candidate = cleaned;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    const tag = ` (${suffix})`;
    candidate = `${cleaned.slice(0, 31 - tag.length)}${tag}`;
    suffix += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

async function resolveNearestExistingAncestor(
  targetPath: string,
): Promise<{ realAncestor: string; tailSegments: string[] }> {
  const tailSegments: string[] = [];
  let cursor = targetPath;
  for (;;) {
    try {
      const realAncestor = await realpath(cursor);
      return { realAncestor, tailSegments: tailSegments.reverse() };
    } catch (error) {
      if (!isEnoent(error)) throw error;
      const parent = dirname(cursor);
      if (parent === cursor) {
        throw new Error("Output path has no accessible parent directory.");
      }
      tailSegments.push(basename(cursor));
      cursor = parent;
    }
  }
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}
