import { NextResponse } from "next/server";
import { extractText } from "unpdf";
import mammoth from "mammoth";
import * as XLSX from "xlsx";
import JSZip from "jszip";

const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const MAX_EXTRACTED_CHARS = 120_000;

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(parseInt(dec, 10)),
    )
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function finalizeText(raw: string): {
  textContent: string;
  truncated: boolean;
} {
  const cleaned = raw.replace(/\r\n/g, "\n").trim();
  if (cleaned.length <= MAX_EXTRACTED_CHARS) {
    return { textContent: cleaned, truncated: false };
  }
  return {
    textContent: cleaned.slice(0, MAX_EXTRACTED_CHARS),
    truncated: true,
  };
}

async function parsePdf(
  arrayBuffer: ArrayBuffer,
): Promise<{ text: string; summary: string }> {
  const result = await extractText(new Uint8Array(arrayBuffer), {
    mergePages: false,
  });
  const totalPages = result.totalPages || 0;
  const pages = Array.isArray(result.text) ? result.text : [String(result.text || "")];

  const sections: string[] = [];
  pages.forEach((pageText, index) => {
    const trimmed = pageText.trim();
    if (trimmed) {
      sections.push(`--- Trang ${index + 1} ---\n${trimmed}`);
    }
  });

  return {
    text: sections.join("\n\n"),
    summary: totalPages > 0 ? `${totalPages} trang` : "PDF",
  };
}

async function parseDocx(
  buffer: Buffer,
): Promise<{ text: string; summary: string }> {
  const result = await mammoth.extractRawText({ buffer });
  const text = (result.value || "").trim();
  const words = text ? text.split(/\s+/).length : 0;
  return {
    text,
    summary: words > 0 ? `~${words.toLocaleString("vi-VN")} từ` : "Word",
  };
}

function parseSpreadsheet(
  buffer: Buffer,
): { text: string; summary: string } {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const sheetNames = workbook.SheetNames || [];
  const sections: string[] = [];

  for (const sheetName of sheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false }).trim();
    if (csv) {
      sections.push(`### Sheet: ${sheetName}\n${csv}`);
    }
  }

  return {
    text: sections.join("\n\n"),
    summary: `${sheetNames.length} sheet`,
  };
}

async function parsePptx(
  buffer: Buffer,
): Promise<{ text: string; summary: string }> {
  const zip = await JSZip.loadAsync(buffer);
  const slideEntries = Object.keys(zip.files)
    .map((path) => {
      const match = /^ppt\/slides\/slide(\d+)\.xml$/.exec(path);
      return match ? { path, num: parseInt(match[1], 10) } : null;
    })
    .filter((entry): entry is { path: string; num: number } => entry !== null)
    .sort((a, b) => a.num - b.num);

  const sections: string[] = [];

  for (const slide of slideEntries) {
    const xml = await zip.files[slide.path].async("string");
    const paragraphMatches = xml.match(/<a:p\b[^>]*>[\s\S]*?<\/a:p>/g) || [];
    const lines: string[] = [];

    for (const para of paragraphMatches) {
      const runMatches = para.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g);
      const textParts: string[] = [];
      for (const m of runMatches) {
        if (m[1]) textParts.push(decodeXmlEntities(m[1]));
      }
      const line = textParts.join("").trim();
      if (line) lines.push(line);
    }

    if (lines.length > 0) {
      sections.push(`### Slide ${slide.num}\n${lines.join("\n")}`);
    }
  }

  return {
    text: sections.join("\n\n"),
    summary: `${slideEntries.length} slide`,
  };
}

function detectExtension(file: File): string {
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  if (ext) return ext;
  switch (file.type) {
    case "application/pdf":
      return "pdf";
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return "docx";
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
      return "xlsx";
    case "application/vnd.ms-excel":
      return "xls";
    case "application/vnd.oasis.opendocument.spreadsheet":
      return "ods";
    case "application/vnd.openxmlformats-officedocument.presentationml.presentation":
      return "pptx";
    default:
      return "";
  }
}

export async function POST(req: Request) {
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu tải lên không hợp lệ." },
      { status: 400 },
    );
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "Không tìm thấy tệp để xử lý." },
      { status: 400 },
    );
  }

  if (file.size > MAX_DOCUMENT_BYTES) {
    return NextResponse.json(
      { error: `Tệp "${file.name}" vượt quá giới hạn tối đa 20 MB.` },
      { status: 413 },
    );
  }

  const ext = detectExtension(file);
  const supported = ["pdf", "docx", "xlsx", "xls", "ods", "pptx"];
  if (!supported.includes(ext)) {
    return NextResponse.json(
      {
        error: `Định dạng ".${ext || "?"}" chưa được hỗ trợ trích xuất văn bản.`,
      },
      { status: 400 },
    );
  }

  try {
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    let parsed: { text: string; summary: string };
    if (ext === "pdf") {
      parsed = await parsePdf(arrayBuffer);
    } else if (ext === "docx") {
      parsed = await parseDocx(buffer);
    } else if (ext === "pptx") {
      parsed = await parsePptx(buffer);
    } else {
      parsed = parseSpreadsheet(buffer);
    }

    const { textContent, truncated } = finalizeText(parsed.text);
    if (!textContent) {
      return NextResponse.json(
        {
          error:
            ext === "pdf"
              ? `Không trích xuất được văn bản từ "${file.name}". Tệp PDF có thể là bản scan dạng ảnh — bạn hãy chụp ảnh màn hình trang cần hỏi rồi gửi dưới dạng ảnh nhé.`
              : `Tệp "${file.name}" không chứa nội dung văn bản nào để gửi.`,
        },
        { status: 422 },
      );
    }

    return NextResponse.json({
      name: file.name,
      mimeType: file.type || "application/octet-stream",
      size: file.size,
      kind: "document" as const,
      textContent,
      summary: parsed.summary,
      truncated,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      {
        error: `Không thể đọc nội dung tệp "${file.name}". Vui lòng kiểm tra xem tệp có bị lỗi hoặc đặt mật khẩu không.`,
        details: detail,
      },
      { status: 500 },
    );
  }
}
