import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import * as XLSX from "xlsx";
import {
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import PptxGenJS from "pptxgenjs";
import JSZip from "jszip";

const MAX_INPUT_CHARS = 2_000_000;

let cachedFonts: { regular: Buffer; bold: Buffer } | null = null;

function getDejaVuFonts(): { regular: Buffer; bold: Buffer } {
  if (cachedFonts) return cachedFonts;
  const fontsDir = path.join(process.cwd(), "node_modules", "dejavu-fonts-ttf", "ttf");
  cachedFonts = {
    regular: fs.readFileSync(path.join(fontsDir, "DejaVuSans.ttf")),
    bold: fs.readFileSync(path.join(fontsDir, "DejaVuSans-Bold.ttf")),
  };
  return cachedFonts;
}

function sanitizeFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() || "tai-lieu.txt";
  const cleaned = base
    .replace(/[\x00-\x1f\x7f<>:"|?*]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "tai-lieu.txt";
}

function toAsciiFallback(filename: string): string {
  const ascii = filename
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_");
  return ascii || "file";
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function isMarkdownTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  const cells = trimmed
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseMarkdownTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

type DocBlock =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "bullet"; text: string }
  | { type: "numbered"; index: string; text: string }
  | { type: "paragraph"; text: string }
  | { type: "hr" }
  | { type: "table"; rows: string[][] };

function parseMarkdownBlocks(raw: string): DocBlock[] {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const blocks: DocBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    if (/^-{3,}$/.test(trimmed) || /^\*{3,}$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // Markdown table
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      isMarkdownTableSeparator(lines[i + 1])
    ) {
      const rows: string[][] = [parseMarkdownTableRow(trimmed)];
      i += 2;
      while (i < lines.length && lines[i].trim().includes("|")) {
        rows.push(parseMarkdownTableRow(lines[i]));
        i++;
      }
      blocks.push({ type: "table", rows });
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = Math.min(3, headingMatch[1].length) as 1 | 2 | 3;
      blocks.push({ type: "heading", level, text: headingMatch[2].trim() });
      i++;
      continue;
    }

    const bulletMatch = /^[-*•]\s+(.+)$/.exec(trimmed);
    if (bulletMatch) {
      blocks.push({ type: "bullet", text: bulletMatch[1].trim() });
      i++;
      continue;
    }

    const numberedMatch = /^(\d+[.)])\s+(.+)$/.exec(trimmed);
    if (numberedMatch) {
      blocks.push({
        type: "numbered",
        index: numberedMatch[1],
        text: numberedMatch[2].trim(),
      });
      i++;
      continue;
    }

    // Regular paragraph (combine adjacent non-special lines)
    const paraLines: string[] = [trimmed];
    i++;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (
        !next ||
        /^#{1,3}\s+/.test(next) ||
        /^[-*•]\s+/.test(next) ||
        /^\d+[.)]\s+/.test(next) ||
        /^-{3,}$/.test(next) ||
        (next.includes("|") &&
          i + 1 < lines.length &&
          isMarkdownTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(next);
      i++;
    }
    blocks.push({ type: "paragraph", text: paraLines.join(" ") });
  }

  return blocks;
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/\*(.+?)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
}

function safeSheetName(raw: string, index: number): string {
  const cleaned = raw.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31);
  return cleaned || `Sheet${index + 1}`;
}

function normalizeCellValue(val: unknown): string | number | boolean {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "boolean") return val;
  if (val === null || val === undefined) return "";
  if (typeof val === "object") return JSON.stringify(val);
  const str = String(val);
  if (/^-?\d+(\.\d+)?$/.test(str.trim()) && str.trim().length <= 15) {
    const num = Number(str.trim());
    if (Number.isFinite(num)) return num;
  }
  return str;
}

function generateXlsxBuffer(content: string, fallbackTitle?: string): Buffer {
  const wb = XLSX.utils.book_new();
  const sheetsData: Array<{ name: string; rows: Array<Array<string | number | boolean>> }> = [];

  const trimmed = content.trim();
  let parsedJson = false;

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const json = JSON.parse(trimmed) as unknown;
      if (
        json &&
        typeof json === "object" &&
        !Array.isArray(json) &&
        Array.isArray((json as { sheets?: unknown }).sheets)
      ) {
        const rawSheets = (json as { sheets: Array<{ name?: string; rows?: unknown[] }> }).sheets;
        rawSheets.forEach((s, idx) => {
          const rows = Array.isArray(s.rows)
            ? s.rows.map((r) =>
                Array.isArray(r) ? r.map(normalizeCellValue) : [normalizeCellValue(r)],
              )
            : [];
          sheetsData.push({
            name: safeSheetName(s.name || `Sheet${idx + 1}`, idx),
            rows,
          });
        });
        parsedJson = sheetsData.length > 0;
      } else if (
        json &&
        typeof json === "object" &&
        !Array.isArray(json) &&
        Array.isArray((json as { rows?: unknown }).rows)
      ) {
        const rows = (json as { rows: unknown[] }).rows.map((r) =>
          Array.isArray(r) ? r.map(normalizeCellValue) : [normalizeCellValue(r)],
        );
        sheetsData.push({
          name: safeSheetName(fallbackTitle || "Sheet1", 0),
          rows,
        });
        parsedJson = true;
      } else if (Array.isArray(json) && json.length > 0) {
        if (Array.isArray(json[0])) {
          const rows = json.map((r) =>
            Array.isArray(r) ? r.map(normalizeCellValue) : [normalizeCellValue(r)],
          );
          sheetsData.push({
            name: safeSheetName(fallbackTitle || "Sheet1", 0),
            rows,
          });
          parsedJson = true;
        } else if (typeof json[0] === "object" && json[0] !== null) {
          const keys = Array.from(
            new Set(
              json.flatMap((item) =>
                item && typeof item === "object" ? Object.keys(item) : [],
              ),
            ),
          );
          const rows: Array<Array<string | number | boolean>> = [
            keys,
            ...json.map((item) =>
              keys.map((k) =>
                normalizeCellValue((item as Record<string, unknown>)?.[k]),
              ),
            ),
          ];
          sheetsData.push({
            name: safeSheetName(fallbackTitle || "Sheet1", 0),
            rows,
          });
          parsedJson = true;
        }
      }
    } catch {
      parsedJson = false;
    }
  }

  if (!parsedJson) {
    const blocks = parseMarkdownBlocks(trimmed);
    const mdTables = blocks.filter(
      (b): b is Extract<DocBlock, { type: "table" }> => b.type === "table",
    );
    if (mdTables.length > 0) {
      mdTables.forEach((tbl, idx) => {
        sheetsData.push({
          name: safeSheetName(
            mdTables.length === 1
              ? fallbackTitle || "Sheet1"
              : `Bang ${idx + 1}`,
            idx,
          ),
          rows: tbl.rows.map((r) => r.map(normalizeCellValue)),
        });
      });
    } else {
      const csvRows = trimmed
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => parseCsvLine(l).map(normalizeCellValue));
      sheetsData.push({
        name: safeSheetName(fallbackTitle || "Sheet1", 0),
        rows: csvRows.length > 0 ? csvRows : [["(Trống)"]],
      });
    }
  }

  for (const sheetInfo of sheetsData) {
    const ws = XLSX.utils.aoa_to_sheet(sheetInfo.rows);
    const colWidths: number[] = [];
    for (const row of sheetInfo.rows) {
      row.forEach((cell, colIdx) => {
        const len = String(cell ?? "").length;
        colWidths[colIdx] = Math.min(48, Math.max(colWidths[colIdx] || 10, len + 3));
      });
    }
    ws["!cols"] = colWidths.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, sheetInfo.name);
  }

  return Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
}

function buildInlineDocxRuns(
  text: string,
  opts?: { bold?: boolean; size?: number; color?: string },
): TextRun[] {
  const tokenRegex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  const parts = text.split(tokenRegex).filter((p) => p.length > 0);
  return parts.map((part) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return new TextRun({
        text: part.slice(2, -2),
        bold: true,
        font: "Arial",
        size: opts?.size ?? 22,
        color: opts?.color ?? "18181B",
      });
    }
    if (part.startsWith("*") && part.endsWith("*")) {
      return new TextRun({
        text: part.slice(1, -1),
        italics: true,
        bold: opts?.bold,
        font: "Arial",
        size: opts?.size ?? 22,
        color: opts?.color ?? "18181B",
      });
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return new TextRun({
        text: part.slice(1, -1),
        font: "Courier New",
        bold: opts?.bold,
        size: (opts?.size ?? 22) - 2,
        color: opts?.color ?? "18181B",
      });
    }
    return new TextRun({
      text: part,
      bold: opts?.bold,
      font: "Arial",
      size: opts?.size ?? 22,
      color: opts?.color ?? "18181B",
    });
  });
}

async function generateDocxBuffer(content: string): Promise<Buffer> {
  const blocks = parseMarkdownBlocks(content);
  const children: Array<Paragraph | Table> = [];

  for (const block of blocks) {
    if (block.type === "heading") {
      const headingMap = {
        1: HeadingLevel.HEADING_1,
        2: HeadingLevel.HEADING_2,
        3: HeadingLevel.HEADING_3,
      } as const;
      const sizeMap = { 1: 36, 2: 28, 3: 24 } as const;
      children.push(
        new Paragraph({
          heading: headingMap[block.level],
          spacing: { before: block.level === 1 ? 160 : 220, after: 100 },
          children: buildInlineDocxRuns(block.text, {
            bold: true,
            size: sizeMap[block.level],
            color: "111827",
          }),
        }),
      );
    } else if (block.type === "bullet") {
      children.push(
        new Paragraph({
          bullet: { level: 0 },
          spacing: { after: 70 },
          children: buildInlineDocxRuns(block.text),
        }),
      );
    } else if (block.type === "numbered") {
      children.push(
        new Paragraph({
          spacing: { after: 70 },
          indent: { left: 360 },
          children: [
            new TextRun({
              text: `${block.index} `,
              bold: true,
              font: "Arial",
              size: 22,
              color: "18181B",
            }),
            ...buildInlineDocxRuns(block.text),
          ],
        }),
      );
    } else if (block.type === "hr") {
      children.push(
        new Paragraph({
          spacing: { before: 120, after: 120 },
          border: {
            bottom: { color: "D1D5DB", space: 1, style: BorderStyle.SINGLE, size: 6 },
          },
          children: [],
        }),
      );
    } else if (block.type === "table") {
      const colCount = Math.max(...block.rows.map((r) => r.length), 1);
      const cellBorder = {
        style: BorderStyle.SINGLE,
        size: 4,
        color: "D1D5DB",
      };
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: block.rows.map((row, rowIdx) => {
            const isHeader = rowIdx === 0;
            return new TableRow({
              tableHeader: isHeader,
              children: Array.from({ length: colCount }).map((_, cIdx) => {
                const text = row[cIdx] ?? "";
                return new TableCell({
                  borders: {
                    top: cellBorder,
                    bottom: cellBorder,
                    left: cellBorder,
                    right: cellBorder,
                  },
                  shading: isHeader
                    ? { fill: "F3F4F6", type: ShadingType.CLEAR, color: "auto" }
                    : undefined,
                  margins: { top: 80, bottom: 80, left: 120, right: 120 },
                  children: [
                    new Paragraph({
                      children: buildInlineDocxRuns(text, {
                        bold: isHeader,
                        size: 20,
                        color: "111827",
                      }),
                    }),
                  ],
                });
              }),
            });
          }),
        }),
      );
      children.push(new Paragraph({ spacing: { after: 100 }, children: [] }));
    } else {
      children.push(
        new Paragraph({
          spacing: { after: 120, line: 300 },
          children: buildInlineDocxRuns(block.text),
        }),
      );
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {},
        children:
          children.length > 0
            ? children
            : [new Paragraph({ children: [new TextRun("")] })],
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

function wrapText(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];

  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
        current = word;
      } else {
        // Hard-break exceptionally long tokens
        let piece = "";
        for (const ch of word) {
          if (font.widthOfTextAtSize(piece + ch, fontSize) <= maxWidth) {
            piece += ch;
          } else {
            if (piece) lines.push(piece);
            piece = ch;
          }
        }
        current = piece;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

async function generatePdfBuffer(content: string): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const fonts = getDejaVuFonts();
  const regularFont = await pdfDoc.embedFont(fonts.regular, { subset: true });
  const boldFont = await pdfDoc.embedFont(fonts.bold, { subset: true });

  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const marginX = 48;
  const marginTop = 52;
  const marginBottom = 54;
  const contentWidth = pageWidth - marginX * 2;

  const inkPrimary = rgb(0.07, 0.09, 0.12);
  const inkMuted = rgb(0.42, 0.45, 0.5);
  const borderColor = rgb(0.84, 0.86, 0.89);
  const headerFill = rgb(0.95, 0.96, 0.97);

  let page: PDFPage = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - marginTop;

  const ensureSpace = (neededHeight: number) => {
    if (y - neededHeight < marginBottom) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - marginTop;
    }
  };

  const blocks = parseMarkdownBlocks(content);

  for (const block of blocks) {
    if (block.type === "heading") {
      const size = block.level === 1 ? 18 : block.level === 2 ? 14 : 12;
      const lineHeight = size * 1.38;
      const lines = wrapText(
        stripInlineMarkdown(block.text),
        boldFont,
        size,
        contentWidth,
      );
      y -= block.level === 1 ? 4 : 8;
      ensureSpace(lines.length * lineHeight + 6);
      for (const line of lines) {
        page.drawText(line, {
          x: marginX,
          y: y - size,
          size,
          font: boldFont,
          color: inkPrimary,
        });
        y -= lineHeight;
      }
      y -= 6;
    } else if (block.type === "bullet") {
      const size = 10.5;
      const lineHeight = 15.5;
      const lines = wrapText(
        stripInlineMarkdown(block.text),
        regularFont,
        size,
        contentWidth - 16,
      );
      for (let idx = 0; idx < lines.length; idx++) {
        ensureSpace(lineHeight);
        if (idx === 0) {
          page.drawText("•", {
            x: marginX + 2,
            y: y - size,
            size,
            font: boldFont,
            color: inkPrimary,
          });
        }
        page.drawText(lines[idx], {
          x: marginX + 14,
          y: y - size,
          size,
          font: regularFont,
          color: inkPrimary,
        });
        y -= lineHeight;
      }
      y -= 3;
    } else if (block.type === "numbered") {
      const size = 10.5;
      const lineHeight = 15.5;
      const prefix = `${block.index} `;
      const prefixWidth = boldFont.widthOfTextAtSize(prefix, size);
      const lines = wrapText(
        stripInlineMarkdown(block.text),
        regularFont,
        size,
        contentWidth - Math.max(18, prefixWidth + 4),
      );
      for (let idx = 0; idx < lines.length; idx++) {
        ensureSpace(lineHeight);
        if (idx === 0) {
          page.drawText(prefix, {
            x: marginX,
            y: y - size,
            size,
            font: boldFont,
            color: inkPrimary,
          });
        }
        page.drawText(lines[idx], {
          x: marginX + Math.max(18, prefixWidth + 4),
          y: y - size,
          size,
          font: regularFont,
          color: inkPrimary,
        });
        y -= lineHeight;
      }
      y -= 3;
    } else if (block.type === "hr") {
      ensureSpace(14);
      y -= 6;
      page.drawLine({
        start: { x: marginX, y },
        end: { x: pageWidth - marginX, y },
        thickness: 0.75,
        color: borderColor,
      });
      y -= 10;
    } else if (block.type === "table") {
      const colCount = Math.max(...block.rows.map((r) => r.length), 1);
      const colWidth = contentWidth / colCount;
      const padX = 6;
      const padY = 5;
      const fontSize = 9.2;
      const lineHeight = 12.5;

      y -= 4;
      for (let rIdx = 0; rIdx < block.rows.length; rIdx++) {
        const isHeader = rIdx === 0;
        const rowFont = isHeader ? boldFont : regularFont;
        const cellLines = Array.from({ length: colCount }).map((_, cIdx) =>
          wrapText(
            stripInlineMarkdown(block.rows[rIdx][cIdx] ?? ""),
            rowFont,
            fontSize,
            Math.max(20, colWidth - padX * 2),
          ),
        );
        const maxLines = Math.max(...cellLines.map((l) => l.length), 1);
        const rowHeight = maxLines * lineHeight + padY * 2;
        ensureSpace(rowHeight);

        if (isHeader) {
          page.drawRectangle({
            x: marginX,
            y: y - rowHeight,
            width: contentWidth,
            height: rowHeight,
            color: headerFill,
          });
        }

        for (let cIdx = 0; cIdx < colCount; cIdx++) {
          const cellX = marginX + cIdx * colWidth;
          page.drawRectangle({
            x: cellX,
            y: y - rowHeight,
            width: colWidth,
            height: rowHeight,
            borderColor,
            borderWidth: 0.6,
          });
          cellLines[cIdx].forEach((lineText, lIdx) => {
            page.drawText(lineText, {
              x: cellX + padX,
              y: y - padY - fontSize - lIdx * lineHeight + 1,
              size: fontSize,
              font: rowFont,
              color: inkPrimary,
            });
          });
        }
        y -= rowHeight;
      }
      y -= 10;
    } else {
      const size = 10.5;
      const lineHeight = 15.8;
      const lines = wrapText(
        stripInlineMarkdown(block.text),
        regularFont,
        size,
        contentWidth,
      );
      for (const line of lines) {
        ensureSpace(lineHeight);
        page.drawText(line, {
          x: marginX,
          y: y - size,
          size,
          font: regularFont,
          color: inkPrimary,
        });
        y -= lineHeight;
      }
      y -= 7;
    }
  }

  // Add subtle page footer numbers
  const pages = pdfDoc.getPages();
  pages.forEach((p, idx) => {
    const label = `Trang ${idx + 1} / ${pages.length}`;
    const labelW = regularFont.widthOfTextAtSize(label, 8.5);
    p.drawText(label, {
      x: pageWidth - marginX - labelW,
      y: 26,
      size: 8.5,
      font: regularFont,
      color: inkMuted,
    });
  });

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

interface SlideSpec {
  title: string;
  subtitle?: string;
  bullets?: string[];
  notes?: string;
}

function parseSlides(content: string, fallbackTitle?: string): SlideSpec[] {
  const trimmed = content.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const json = JSON.parse(trimmed) as unknown;
      const rawSlides = Array.isArray(json)
        ? json
        : json &&
            typeof json === "object" &&
            Array.isArray((json as { slides?: unknown }).slides)
          ? (json as { slides: unknown[] }).slides
          : null;
      if (rawSlides && rawSlides.length > 0) {
        return rawSlides.map((item, idx) => {
          const obj = (item || {}) as Record<string, unknown>;
          return {
            title:
              typeof obj.title === "string" && obj.title.trim()
                ? obj.title.trim()
                : `Slide ${idx + 1}`,
            subtitle:
              typeof obj.subtitle === "string" && obj.subtitle.trim()
                ? obj.subtitle.trim()
                : undefined,
            bullets: Array.isArray(obj.bullets)
              ? obj.bullets.map((b) => String(b).trim()).filter(Boolean)
              : undefined,
            notes:
              typeof obj.notes === "string" && obj.notes.trim()
                ? obj.notes.trim()
                : undefined,
          };
        });
      }
    } catch {
      // Fallback to markdown slide parsing
    }
  }

  const rawChunks = trimmed
    .split(/\n-{3,}\n/)
    .map((c) => c.trim())
    .filter(Boolean);

  if (rawChunks.length === 0) {
    return [{ title: fallbackTitle || "Trình chiếu", bullets: [] }];
  }

  return rawChunks.map((chunk, idx) => {
    const lines = chunk
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    let title = fallbackTitle || `Slide ${idx + 1}`;
    const bullets: string[] = [];

    lines.forEach((line, lIdx) => {
      const heading = /^#{1,3}\s+(.+)$/.exec(line);
      if (heading && lIdx === 0) {
        title = stripInlineMarkdown(heading[1].trim());
      } else {
        const cleaned = stripInlineMarkdown(
          line.replace(/^[-*•]\s+/, "").replace(/^\d+[.)]\s+/, ""),
        ).trim();
        if (cleaned) bullets.push(cleaned);
      }
    });

    return { title, bullets };
  });
}

async function generatePptxBuffer(
  content: string,
  fallbackTitle?: string,
): Promise<Buffer> {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "P.aiChat";
  pptx.title = fallbackTitle || "Trình chiếu";

  const slides = parseSlides(content, fallbackTitle);

  slides.forEach((spec, idx) => {
    const slide = pptx.addSlide();
    slide.background = { color: "FFFFFF" };

    // Subtle monochrome top bar
    slide.addShape(pptx.ShapeType.rect, {
      x: 0.65,
      y: 0.55,
      w: 0.55,
      h: 0.06,
      fill: { color: "111827" },
    });

    slide.addText(spec.title, {
      x: 0.65,
      y: 0.72,
      w: 12.0,
      h: 0.85,
      fontFace: "Arial",
      fontSize: 28,
      bold: true,
      color: "111827",
      valign: "middle",
    });

    if (spec.subtitle) {
      slide.addText(spec.subtitle, {
        x: 0.65,
        y: 1.55,
        w: 12.0,
        h: 0.5,
        fontFace: "Arial",
        fontSize: 16,
        color: "52525B",
      });
    }

    if (spec.bullets && spec.bullets.length > 0) {
      const startY = spec.subtitle ? 2.2 : 1.75;
      slide.addText(
        spec.bullets.map((b) => ({
          text: stripInlineMarkdown(b),
          options: {
            bullet: true,
            paraSpaceAfter: 10,
            breakLine: true,
          },
        })),
        {
          x: 0.75,
          y: startY,
          w: 11.7,
          h: 4.5,
          fontFace: "Arial",
          fontSize: 17,
          color: "27272A",
          valign: "top",
        },
      );
    }

    if (spec.notes) {
      slide.addNotes(spec.notes);
    }

    slide.addText(`${idx + 1} / ${slides.length}`, {
      x: 11.6,
      y: 6.95,
      w: 1.1,
      h: 0.35,
      fontFace: "Arial",
      fontSize: 10,
      color: "71717A",
      align: "right",
    });
  });

  const arrayBuffer = (await pptx.write({
    outputType: "nodebuffer",
  })) as Buffer;
  return Buffer.from(arrayBuffer);
}

interface ZipEntryInput {
  path: string;
  content: string;
  title?: string;
}

function sanitizeArchivePath(rawPath: string): string {
  const cleaned = rawPath
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .split("/")
    .map((segment) => segment.replace(/[\u0000-\u001f<>:"|?*]/g, "_").trim())
    .filter((segment) => segment.length > 0 && segment !== "." && segment !== "..")
    .join("/");
  return cleaned || "file.txt";
}

function stripOuterCodeFenceForZip(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```[a-zA-Z0-9_+-]*\r?\n([\s\S]*?)\r?\n```$/.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

function parseZipEntries(rawContent: string): ZipEntryInput[] {
  const cleaned = stripOuterCodeFenceForZip(rawContent);

  try {
    const parsed = JSON.parse(cleaned) as unknown;
    const rawList = Array.isArray(parsed)
      ? parsed
      : parsed &&
          typeof parsed === "object" &&
          Array.isArray((parsed as { files?: unknown }).files)
        ? (parsed as { files: unknown[] }).files
        : null;

    if (rawList && rawList.length > 0) {
      const entries: ZipEntryInput[] = [];
      for (const item of rawList) {
        if (!item || typeof item !== "object") continue;
        const obj = item as {
          path?: unknown;
          name?: unknown;
          content?: unknown;
          title?: unknown;
        };
        const rawPath =
          typeof obj.path === "string" && obj.path.trim()
            ? obj.path.trim()
            : typeof obj.name === "string" && obj.name.trim()
              ? obj.name.trim()
              : "";
        if (!rawPath) continue;
        const content =
          typeof obj.content === "string"
            ? obj.content
            : obj.content === undefined || obj.content === null
              ? ""
              : JSON.stringify(obj.content, null, 2);
        const title =
          typeof obj.title === "string" && obj.title.trim()
            ? obj.title.trim()
            : undefined;
        entries.push({ path: rawPath, content, title });
      }
      if (entries.length > 0) return entries;
    }
  } catch {
    // Fall through to delimiter-based parser
  }

  // Fallback: sections delimited by `=== path/to/file.ext ===`
  const delimiterRegex = /^===\s+([^\r\n]+?)\s+===\s*$/gm;
  const matches = Array.from(cleaned.matchAll(delimiterRegex));
  if (matches.length > 0) {
    const entries: ZipEntryInput[] = [];
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const filePath = (m[1] || "").trim();
      const startIdx = (m.index ?? 0) + m[0].length;
      const endIdx =
        i + 1 < matches.length ? (matches[i + 1].index ?? cleaned.length) : cleaned.length;
      if (!filePath) continue;
      entries.push({
        path: filePath,
        content: cleaned.slice(startIdx, endIdx).replace(/^\r?\n/, "").replace(/\r?\n$/, ""),
      });
    }
    if (entries.length > 0) return entries;
  }

  return [{ path: "README.txt", content: rawContent }];
}

function deduplicateArchivePaths(entries: ZipEntryInput[]): ZipEntryInput[] {
  const used = new Map<string, number>();
  return entries.map((entry) => {
    const safePath = sanitizeArchivePath(entry.path);
    const count = used.get(safePath) ?? 0;
    used.set(safePath, count + 1);
    if (count === 0) return { ...entry, path: safePath };

    const lastSlash = safePath.lastIndexOf("/");
    const dir = lastSlash >= 0 ? safePath.slice(0, lastSlash + 1) : "";
    const base = lastSlash >= 0 ? safePath.slice(lastSlash + 1) : safePath;
    const dot = base.lastIndexOf(".");
    const nextBase =
      dot > 0
        ? `${base.slice(0, dot)}-${count + 1}${base.slice(dot)}`
        : `${base}-${count + 1}`;
    return { ...entry, path: `${dir}${nextBase}` };
  });
}

async function buildSingleBinaryOrTextEntry(
  entry: ZipEntryInput,
): Promise<{ path: string; data: Buffer | string }> {
  const ext = entry.path.split(".").pop()?.toLowerCase() || "";
  if (ext === "xlsx" || ext === "docx" || ext === "pdf" || ext === "pptx") {
    try {
      let buffer: Buffer;
      if (ext === "xlsx") {
        buffer = generateXlsxBuffer(entry.content, entry.title);
      } else if (ext === "docx") {
        buffer = await generateDocxBuffer(entry.content);
      } else if (ext === "pdf") {
        buffer = await generatePdfBuffer(entry.content);
      } else {
        buffer = await generatePptxBuffer(entry.content, entry.title);
      }
      return { path: entry.path, data: buffer };
    } catch {
      // Fallback to raw text content if nested binary generation fails
    }
  }
  const data = ext === "csv" ? `\uFEFF${entry.content}` : entry.content;
  return { path: entry.path, data };
}

async function generateZipBufferFromEntries(
  rawEntries: ZipEntryInput[],
): Promise<Buffer> {
  const entries = deduplicateArchivePaths(rawEntries);
  const resolved = await Promise.all(
    entries.map((entry) => buildSingleBinaryOrTextEntry(entry)),
  );
  const zip = new JSZip();
  for (const item of resolved) {
    zip.file(item.path, item.data);
  }
  const nodeBuf = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  return Buffer.from(nodeBuf);
}

const MIME_BY_EXT: Record<string, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  zip: "application/zip",
};

interface BundleFilePayload {
  name?: string;
  path?: string;
  title?: string;
  content?: string;
}

export async function POST(req: Request) {
  let body: {
    name?: string;
    title?: string;
    content?: string;
    files?: BundleFilePayload[];
  };
  try {
    body = (await req.json()) as {
      name?: string;
      title?: string;
      content?: string;
      files?: BundleFilePayload[];
    };
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu không hợp lệ." },
      { status: 400 },
    );
  }

  const rawName = typeof body.name === "string" ? body.name.trim() : "";
  const content = typeof body.content === "string" ? body.content : "";
  const title = typeof body.title === "string" ? body.title.trim() : undefined;
  const incomingFiles = Array.isArray(body.files) ? body.files : null;

  if (!rawName) {
    return NextResponse.json({ error: "Thiếu tên tệp." }, { status: 400 });
  }

  const filename = sanitizeFilename(rawName);
  const ext = filename.split(".").pop()?.toLowerCase() || "";

  if (!MIME_BY_EXT[ext]) {
    return NextResponse.json(
      { error: `Định dạng ".${ext}" không hỗ trợ tạo tệp nhị phân phía server.` },
      { status: 400 },
    );
  }

  if (ext === "zip" && incomingFiles && incomingFiles.length > 0) {
    let totalChars = 0;
    const entries: ZipEntryInput[] = [];
    for (const file of incomingFiles) {
      if (!file || typeof file !== "object") continue;
      const entryPath =
        typeof file.path === "string" && file.path.trim()
          ? file.path.trim()
          : typeof file.name === "string" && file.name.trim()
            ? file.name.trim()
            : "";
      if (!entryPath) continue;
      const entryContent = typeof file.content === "string" ? file.content : "";
      totalChars += entryContent.length;
      entries.push({
        path: entryPath,
        content: entryContent,
        title:
          typeof file.title === "string" && file.title.trim()
            ? file.title.trim()
            : undefined,
      });
    }
    if (totalChars > MAX_INPUT_CHARS * 4) {
      return NextResponse.json(
        { error: "Tổng nội dung các tệp quá lớn để đóng gói ZIP." },
        { status: 413 },
      );
    }
    if (entries.length === 0) {
      return NextResponse.json(
        { error: "Không có tệp hợp lệ để đóng gói ZIP." },
        { status: 400 },
      );
    }
    try {
      const buffer = await generateZipBufferFromEntries(entries);
      const asciiFallback = toAsciiFallback(filename);
      const encodedUtf8 = encodeURIComponent(filename);
      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: {
          "Content-Type": MIME_BY_EXT.zip,
          "Content-Disposition": `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`,
          "Cache-Control": "no-store",
        },
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return NextResponse.json(
        { error: `Không thể tạo tệp ZIP: ${detail}` },
        { status: 500 },
      );
    }
  }

  if (content.length > MAX_INPUT_CHARS) {
    return NextResponse.json(
      { error: "Nội dung tệp quá lớn (tối đa 2 MB văn bản nguồn)." },
      { status: 413 },
    );
  }

  try {
    let buffer: Buffer;
    if (ext === "xlsx") {
      buffer = generateXlsxBuffer(content, title);
    } else if (ext === "docx") {
      buffer = await generateDocxBuffer(content);
    } else if (ext === "pdf") {
      buffer = await generatePdfBuffer(content);
    } else if (ext === "zip") {
      buffer = await generateZipBufferFromEntries(parseZipEntries(content));
    } else {
      buffer = await generatePptxBuffer(content, title);
    }

    const asciiFallback = toAsciiFallback(filename);
    const encodedUtf8 = encodeURIComponent(filename);

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": MIME_BY_EXT[ext],
        "Content-Disposition": `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      {
        error: `Không thể tạo tệp "${filename}".`,
        details: detail,
      },
      { status: 500 },
    );
  }
}
