export const BINARY_FILE_EXTENSIONS = new Set([
  "xlsx",
  "docx",
  "pdf",
  "pptx",
  "zip",
]);

export type MessageSegment =
  | { type: "markdown"; content: string }
  | {
      type: "file";
      id: string;
      name: string;
      title?: string;
      content: string;
      complete: boolean;
    };

export function getFileExtension(filename: string): string {
  const parts = filename.trim().split(".");
  if (parts.length < 2) return "";
  return parts[parts.length - 1].toLowerCase();
}

export function isBinaryGeneratedFile(filename: string): boolean {
  return BINARY_FILE_EXTENSIONS.has(getFileExtension(filename));
}

function parseAttributes(attrString: string): { name: string; title?: string } {
  let name = "file.txt";
  let title: string | undefined;

  const attrRegex = /([a-zA-Z_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrString)) !== null) {
    const key = match[1].toLowerCase();
    const val = (match[2] ?? match[3] ?? match[4] ?? "").trim();
    if (key === "name" && val) {
      name = val;
    } else if (key === "title" && val) {
      title = val;
    }
  }
  return { name, title };
}

function unwrapOuterCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = /^```[a-zA-Z0-9_+-]*\r?\n([\s\S]*?)\r?\n```$/.exec(trimmed);
  if (fenceMatch) {
    return fenceMatch[1].trim();
  }
  return trimmed;
}

export function parseMessageSegments(
  raw: string,
  isStreaming: boolean,
): MessageSegment[] {
  if (!raw || !raw.includes("<ai-file")) {
    return raw ? [{ type: "markdown", content: raw }] : [];
  }

  const segments: MessageSegment[] = [];
  const openTagRegex = /<ai-file\b([^>]*)>/gi;
  let cursor = 0;
  let fileIndex = 0;

  while (cursor < raw.length) {
    openTagRegex.lastIndex = cursor;
    const openMatch = openTagRegex.exec(raw);
    if (!openMatch) {
      const rest = raw.slice(cursor);
      if (rest.trim()) {
        segments.push({ type: "markdown", content: rest });
      }
      break;
    }

    const before = raw.slice(cursor, openMatch.index);
    if (before.trim()) {
      segments.push({ type: "markdown", content: before });
    }

    const attrs = parseAttributes(openMatch[1] || "");
    const contentStart = openMatch.index + openMatch[0].length;
    const closeIdx = raw.indexOf("</ai-file>", contentStart);

    if (closeIdx === -1) {
      const partialContent = raw.slice(contentStart);
      segments.push({
        type: "file",
        id: `file-${fileIndex++}`,
        name: attrs.name,
        title: attrs.title,
        content: unwrapOuterCodeFence(partialContent),
        complete: !isStreaming,
      });
      break;
    }

    const body = raw.slice(contentStart, closeIdx);
    segments.push({
      type: "file",
      id: `file-${fileIndex++}`,
      name: attrs.name,
      title: attrs.title,
      content: unwrapOuterCodeFence(body),
      complete: true,
    });
    cursor = closeIdx + "</ai-file>".length;
  }

  return segments;
}

const LANG_EXT_MAP: Record<string, string> = {
  typescript: "ts",
  ts: "ts",
  tsx: "tsx",
  javascript: "js",
  js: "js",
  jsx: "jsx",
  python: "py",
  py: "py",
  html: "html",
  css: "css",
  scss: "scss",
  json: "json",
  yaml: "yml",
  yml: "yml",
  xml: "xml",
  sql: "sql",
  bash: "sh",
  sh: "sh",
  shell: "sh",
  zsh: "sh",
  markdown: "md",
  md: "md",
  csv: "csv",
  go: "go",
  rust: "rs",
  rs: "rs",
  java: "java",
  kotlin: "kt",
  swift: "swift",
  c: "c",
  cpp: "cpp",
  csharp: "cs",
  cs: "cs",
  php: "php",
  ruby: "rb",
  rb: "rb",
  dockerfile: "Dockerfile",
  toml: "toml",
  ini: "ini",
  txt: "txt",
  text: "txt",
};

export function extensionForCodeLanguage(lang?: string): string {
  if (!lang) return "txt";
  const key = lang.toLowerCase().trim();
  return LANG_EXT_MAP[key] || "txt";
}
