import { NextResponse } from "next/server";
import { extractText } from "unpdf";
import mammoth from "mammoth";
import * as XLSX from "xlsx";
import JSZip from "jszip";

const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const MAX_EXTRACTED_CHARS = 120_000;
const MAX_ZIP_EXTRACTED_CHARS = 200_000;
const MAX_ZIP_FILES_EXTRACTED = 80;
const MAX_ZIP_INNER_FILE_BYTES = 2 * 1024 * 1024;

const IGNORED_ZIP_PATH_RE =
  /(^|\/)(node_modules|\.git|\.next|\.nuxt|dist|build|out|__pycache__|\.venv|venv|__MACOSX|target|bin|obj|\.idea|\.vscode)(\/|$)/i;

const IGNORED_ZIP_BASENAME_RE =
  /^(\.DS_Store|Thumbs\.db|package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/i;

const TEXT_CODE_EXT_RE =
  /\.(txt|md|mdx|rst|tex|json|jsonl|ndjson|csv|tsv|js|mjs|cjs|ts|mts|cts|tsx|jsx|py|html|htm|css|scss|sass|less|xml|svg|yaml|yml|toml|ini|cfg|conf|properties|sql|log|sh|zsh|bash|fish|bat|cmd|ps1|env|go|rs|java|kt|kts|scala|swift|dart|rb|php|cs|cshtml|razor|vb|c|cc|cpp|cxx|h|hpp|hh|lua|pl|r|vue|svelte|astro|graphql|gql|prisma|proto|tf|hcl|srt|vtt|diff|patch|csproj|sln|gradle|cmake)$/i;

const TEXT_SPECIAL_BASENAME_RE =
  /^(Dockerfile|Makefile|Procfile|Jenkinsfile|Vagrantfile|\.gitignore|\.dockerignore|\.editorconfig|\.npmrc|\.prettierrc|\.eslintrc|\.env(\.[a-z0-9_-]+)?)$/i;

function isAllowedBlobUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    return (
      host.endsWith(".public.blob.vercel-storage.com") ||
      host.endsWith(".blob.vercel-storage.com")
    );
  } catch {
    return false;
  }
}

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
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function finalizeText(
  raw: string,
  maxChars = MAX_EXTRACTED_CHARS,
): {
  textContent: string;
  truncated: boolean;
} {
  const cleaned = raw.replace(/\r\n/g, "\n").trim();
  if (cleaned.length <= maxChars) {
    return { textContent: cleaned, truncated: false };
  }
  return {
    textContent: cleaned.slice(0, maxChars),
    truncated: true,
  };
}

function formatBytesShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isLikelyTextBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  if (sampleLen === 0) return false;
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i++) {
    const byte = buf[i];
    if (byte === 0) return false;
    if (byte < 0x09 || (byte > 0x0d && byte < 0x20)) {
      suspicious++;
    }
  }
  return suspicious / sampleLen < 0.05;
}

function stripHtmlToText(html: string): string {
  return decodeXmlEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|section|article)>/gi, "\n\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function parsePdf(
  arrayBuffer: ArrayBuffer,
): Promise<{ text: string; summary: string }> {
  const result = await extractText(new Uint8Array(arrayBuffer), {
    mergePages: false,
  });
  const totalPages = result.totalPages || 0;
  const pages = Array.isArray(result.text)
    ? result.text
    : [String(result.text || "")];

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

function parseSpreadsheet(buffer: Buffer): { text: string; summary: string } {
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

async function parseOdt(
  buffer: Buffer,
): Promise<{ text: string; summary: string }> {
  const zip = await JSZip.loadAsync(buffer);
  const contentFile = zip.file("content.xml");
  if (!contentFile) {
    return { text: "", summary: "ODT" };
  }
  const xml = await contentFile.async("string");
  const text = decodeXmlEntities(
    xml
      .replace(/<text:line-break\s*\/?>/gi, "\n")
      .replace(/<text:tab\s*\/?>/gi, "\t")
      .replace(/<\/(text:p|text:h)>/gi, "\n\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const words = text ? text.split(/\s+/).length : 0;
  return {
    text,
    summary: words > 0 ? `~${words.toLocaleString("vi-VN")} từ` : "ODT",
  };
}

async function parseEpub(
  buffer: Buffer,
): Promise<{ text: string; summary: string }> {
  const zip = await JSZip.loadAsync(buffer);
  const chapterPaths = Object.keys(zip.files)
    .filter(
      (p) =>
        !zip.files[p].dir &&
        /\.(xhtml|html|htm)$/i.test(p) &&
        !/(toc|nav)\.(xhtml|html|htm)$/i.test(p.split("/").pop() || ""),
    )
    .sort((a, b) => a.localeCompare(b));

  const sections: string[] = [];
  for (const chPath of chapterPaths) {
    const html = await zip.files[chPath].async("string");
    const text = stripHtmlToText(html);
    if (text) {
      sections.push(text);
    }
  }

  return {
    text: sections.join("\n\n---\n\n"),
    summary: `${chapterPaths.length} chương`,
  };
}

function parseRtf(buffer: Buffer): { text: string; summary: string } {
  const raw = buffer.toString("latin1");
  let text = raw
    // Drop common non-body destination groups
    .replace(/\{\\\*(?:[^{}]|\{[^{}]*\})*\}/g, "")
    .replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|header|footer|pict|object)(?:[^{}]|\{[^{}]*\})*\}/g, "")
    // Convert paragraph & line breaks
    .replace(/\\par[d]?\b\s?/g, "\n")
    .replace(/\\line\b\s?/g, "\n")
    .replace(/\\tab\b\s?/g, "\t")
    // Decode hex escapes \'xx
    .replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    )
    // Decode unicode escapes \uN?
    .replace(/\\u(-?\d+)\??/g, (_m, code: string) => {
      const n = parseInt(code, 10);
      const cp = n < 0 ? 65536 + n : n;
      return Number.isFinite(cp) ? String.fromCharCode(cp) : "";
    })
    // Strip remaining control words & braces
    .replace(/\\[a-zA-Z]+-?\d*\s?/g, "")
    .replace(/[{}]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const words = text ? text.split(/\s+/).length : 0;
  return {
    text,
    summary: words > 0 ? `~${words.toLocaleString("vi-VN")} từ` : "RTF",
  };
}

function parseIpynb(buffer: Buffer): { text: string; summary: string } {
  const json = JSON.parse(buffer.toString("utf8")) as {
    cells?: Array<{
      cell_type?: string;
      source?: string[] | string;
      outputs?: Array<{
        output_type?: string;
        text?: string[] | string;
        data?: Record<string, string[] | string>;
        ename?: string;
        evalue?: string;
      }>;
    }>;
  };
  const cells = Array.isArray(json.cells) ? json.cells : [];
  const sections: string[] = [];

  cells.forEach((cell, idx) => {
    const src = Array.isArray(cell.source)
      ? cell.source.join("")
      : typeof cell.source === "string"
        ? cell.source
        : "";
    const trimmedSrc = src.trim();
    if (!trimmedSrc) return;

    if (cell.cell_type === "markdown") {
      sections.push(`### Cell ${idx + 1} (Markdown)\n${trimmedSrc}`);
      return;
    }

    if (cell.cell_type === "code") {
      let block = `### Cell ${idx + 1} (Code)\n\`\`\`python\n${trimmedSrc}\n\`\`\``;
      const outParts: string[] = [];
      for (const out of cell.outputs || []) {
        if (out.text) {
          const t = Array.isArray(out.text) ? out.text.join("") : out.text;
          if (t.trim()) outParts.push(t.trim());
        } else if (out.data?.["text/plain"]) {
          const tp = out.data["text/plain"];
          const t = Array.isArray(tp) ? tp.join("") : tp;
          if (t.trim()) outParts.push(t.trim());
        } else if (out.ename || out.evalue) {
          outParts.push(`${out.ename || "Error"}: ${out.evalue || ""}`.trim());
        }
      }
      if (outParts.length > 0) {
        const joinedOut = outParts.join("\n").slice(0, 2000);
        block += `\n**Output:**\n\`\`\`text\n${joinedOut}\n\`\`\``;
      }
      sections.push(block);
    } else {
      sections.push(`### Cell ${idx + 1}\n${trimmedSrc}`);
    }
  });

  return {
    text: sections.join("\n\n"),
    summary: `${cells.length} cell`,
  };
}

async function parseSingleInnerDocument(
  ext: string,
  buffer: Buffer,
): Promise<string | null> {
  if (ext === "pdf") {
    const ab = buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength,
    ) as ArrayBuffer;
    return (await parsePdf(ab)).text;
  }
  if (ext === "docx") return (await parseDocx(buffer)).text;
  if (ext === "pptx") return (await parsePptx(buffer)).text;
  if (ext === "xlsx" || ext === "xls" || ext === "ods") {
    return parseSpreadsheet(buffer).text;
  }
  if (ext === "odt") return (await parseOdt(buffer)).text;
  if (ext === "epub") return (await parseEpub(buffer)).text;
  if (ext === "rtf") return parseRtf(buffer).text;
  if (ext === "ipynb") return parseIpynb(buffer).text;
  return null;
}

async function parseZip(
  buffer: Buffer,
  archiveName: string,
): Promise<{ text: string; summary: string }> {
  const zip = await JSZip.loadAsync(buffer);
  const entries = Object.values(zip.files)
    .filter((entry) => {
      if (entry.dir) return false;
      const normalized = entry.name.replace(/\\/g, "/");
      if (IGNORED_ZIP_PATH_RE.test(normalized)) return false;
      const base = normalized.split("/").pop() || normalized;
      if (IGNORED_ZIP_BASENAME_RE.test(base)) return false;
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const totalFiles = entries.length;
  if (totalFiles === 0) {
    return { text: "", summary: "0 tệp" };
  }

  const treeLines: string[] = [];
  const fileSections: string[] = [];
  let extractedCount = 0;
  let totalChars = 0;

  for (const entry of entries) {
    const path = entry.name.replace(/\\/g, "/");
    const base = path.split("/").pop() || path;
    const ext = base.includes(".") ? base.split(".").pop()?.toLowerCase() || "" : "";

    const rawBuf = await entry.async("nodebuffer");
    treeLines.push(`- ${path} (${formatBytesShort(rawBuf.length)})`);

    if (
      extractedCount >= MAX_ZIP_FILES_EXTRACTED ||
      totalChars >= MAX_ZIP_EXTRACTED_CHARS - 1000
    ) {
      continue;
    }
    if (rawBuf.length > MAX_ZIP_INNER_FILE_BYTES || rawBuf.length === 0) {
      continue;
    }

    const isRichDoc = [
      "pdf",
      "docx",
      "xlsx",
      "xls",
      "ods",
      "pptx",
      "odt",
      "epub",
      "rtf",
      "ipynb",
    ].includes(ext);

    let extractedContent: string | null = null;
    if (isRichDoc) {
      try {
        extractedContent = await parseSingleInnerDocument(ext, rawBuf);
      } catch {
        extractedContent = null;
      }
    } else if (
      TEXT_CODE_EXT_RE.test(base) ||
      TEXT_SPECIAL_BASENAME_RE.test(base) ||
      isLikelyTextBuffer(rawBuf)
    ) {
      extractedContent = rawBuf.toString("utf8").replace(/\r\n/g, "\n").trim();
    }

    if (!extractedContent) continue;

    const remaining = MAX_ZIP_EXTRACTED_CHARS - totalChars - 200;
    const clipped =
      extractedContent.length > remaining
        ? `${extractedContent.slice(0, Math.max(200, remaining))}\n...[đã rút gọn]...`
        : extractedContent;

    const fenceLang = isRichDoc ? "text" : ext || "";
    const block = `### File: \`${path}\`\n\`\`\`${fenceLang}\n${clipped}\n\`\`\``;
    fileSections.push(block);
    totalChars += block.length + 2;
    extractedCount++;
  }

  const header = `## Cấu trúc tệp trong \`${archiveName}\` (${totalFiles} tệp, đã trích xuất ${extractedCount})\n${treeLines.slice(0, 200).join("\n")}${treeLines.length > 200 ? `\n- ... và ${treeLines.length - 200} tệp khác` : ""}`;

  const combined =
    fileSections.length > 0
      ? `${header}\n\n${fileSections.join("\n\n")}`
      : header;

  return {
    text: combined,
    summary: `${extractedCount}/${totalFiles} tệp`,
  };
}

function detectExtension(fileName: string, mimeType: string): string {
  const ext = fileName.split(".").pop()?.toLowerCase() || "";
  if (ext && ext !== fileName.toLowerCase()) return ext;
  switch (mimeType) {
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
    case "application/zip":
    case "application/x-zip-compressed":
    case "multipart/x-zip":
      return "zip";
    case "application/vnd.oasis.opendocument.text":
      return "odt";
    case "application/epub+zip":
      return "epub";
    case "application/rtf":
    case "text/rtf":
      return "rtf";
    case "application/x-ipynb+json":
      return "ipynb";
    default:
      return "";
  }
}

export async function POST(req: Request) {
  const contentType = req.headers.get("content-type") || "";
  let fileName = "";
  let mimeType = "application/octet-stream";
  let fileSize = 0;
  let arrayBuffer: ArrayBuffer;

  if (contentType.includes("application/json")) {
    let body: {
      blobUrl?: string;
      name?: string;
      mimeType?: string;
      size?: number;
    };
    try {
      body = (await req.json()) as {
        blobUrl?: string;
        name?: string;
        mimeType?: string;
        size?: number;
      };
    } catch {
      return NextResponse.json(
        { error: "Dữ liệu yêu cầu không hợp lệ." },
        { status: 400 },
      );
    }

    if (!body.blobUrl || !isAllowedBlobUrl(body.blobUrl)) {
      return NextResponse.json(
        { error: "Đường dẫn tệp không hợp lệ." },
        { status: 400 },
      );
    }
    if (typeof body.size === "number" && body.size > MAX_DOCUMENT_BYTES) {
      return NextResponse.json(
        { error: `Tệp "${body.name || "file"}" vượt quá giới hạn tối đa 20 MB.` },
        { status: 413 },
      );
    }

    try {
      const res = await fetch(body.blobUrl);
      if (!res.ok) {
        return NextResponse.json(
          { error: "Không thể tải tệp từ đám mây để trích xuất." },
          { status: 502 },
        );
      }
      arrayBuffer = await res.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_DOCUMENT_BYTES) {
        return NextResponse.json(
          {
            error: `Tệp "${body.name || "file"}" vượt quá giới hạn tối đa 20 MB.`,
          },
          { status: 413 },
        );
      }
      fileName = body.name || "file";
      mimeType =
        body.mimeType ||
        res.headers.get("content-type") ||
        "application/octet-stream";
      fileSize = arrayBuffer.byteLength;
    } catch {
      return NextResponse.json(
        { error: "Lỗi kết nối khi tải tệp để trích xuất." },
        { status: 502 },
      );
    }
  } else {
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

    fileName = file.name;
    mimeType = file.type || "application/octet-stream";
    fileSize = file.size;
    arrayBuffer = await file.arrayBuffer();
  }

  const ext = detectExtension(fileName, mimeType);
  const supported = [
    "pdf",
    "docx",
    "xlsx",
    "xls",
    "ods",
    "pptx",
    "zip",
    "odt",
    "epub",
    "rtf",
    "ipynb",
  ];
  if (!supported.includes(ext)) {
    return NextResponse.json(
      {
        error: `Định dạng ".${ext || "?"}" chưa được hỗ trợ trích xuất văn bản.`,
      },
      { status: 400 },
    );
  }

  try {
    const buffer = Buffer.from(arrayBuffer);

    let parsed: { text: string; summary: string };
    if (ext === "pdf") {
      parsed = await parsePdf(arrayBuffer);
    } else if (ext === "docx") {
      parsed = await parseDocx(buffer);
    } else if (ext === "pptx") {
      parsed = await parsePptx(buffer);
    } else if (ext === "zip") {
      parsed = await parseZip(buffer, fileName);
    } else if (ext === "odt") {
      parsed = await parseOdt(buffer);
    } else if (ext === "epub") {
      parsed = await parseEpub(buffer);
    } else if (ext === "rtf") {
      parsed = parseRtf(buffer);
    } else if (ext === "ipynb") {
      parsed = parseIpynb(buffer);
    } else {
      parsed = parseSpreadsheet(buffer);
    }

    const maxChars =
      ext === "zip" ? MAX_ZIP_EXTRACTED_CHARS : MAX_EXTRACTED_CHARS;
    const { textContent, truncated } = finalizeText(parsed.text, maxChars);
    if (!textContent) {
      return NextResponse.json(
        {
          error:
            ext === "pdf"
              ? `Không trích xuất được văn bản từ "${fileName}". Tệp PDF có thể là bản scan dạng ảnh — bạn hãy chụp ảnh màn hình trang cần hỏi rồi gửi dưới dạng ảnh nhé.`
              : `Tệp "${fileName}" không chứa nội dung văn bản nào để gửi.`,
        },
        { status: 422 },
      );
    }

    return NextResponse.json({
      name: fileName,
      mimeType,
      size: fileSize,
      kind: "document" as const,
      textContent,
      summary: parsed.summary,
      truncated,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      {
        error: `Không thể đọc nội dung tệp "${fileName}". Vui lòng kiểm tra xem tệp có bị lỗi hoặc đặt mật khẩu không.`,
        details: detail,
      },
      { status: 500 },
    );
  }
}
