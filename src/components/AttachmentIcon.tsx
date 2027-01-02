"use client";

import {
  FileArchive,
  FileAudio,
  FileCode,
  FileSpreadsheet,
  FileText,
  Presentation,
} from "lucide-react";

export function AttachmentIcon({
  name,
  kind,
  className = "h-4 w-4",
}: {
  name: string;
  kind?: string;
  className?: string;
}) {
  const lower = name.toLowerCase();
  if (kind === "audio" || /\.(mp3|wav)$/i.test(lower)) {
    return <FileAudio className={className} />;
  }
  if (/\.(zip|rar|7z|tar|gz)$/i.test(lower)) {
    return <FileArchive className={className} />;
  }
  if (/\.(xlsx|xls|ods|csv|tsv)$/i.test(lower)) {
    return <FileSpreadsheet className={className} />;
  }
  if (/\.pptx$/i.test(lower)) {
    return <Presentation className={className} />;
  }
  if (/\.(html|htm|css|scss|sass|less|js|mjs|cjs|ts|mts|cts|tsx|jsx|json|jsonl|xml|svg|yaml|yml|toml|sql|py|ipynb|go|rs|java|kt|scala|swift|dart|rb|php|cs|cshtml|razor|c|cc|cpp|h|hpp|sh|ps1|vue|svelte|astro|graphql|prisma|proto)$/i.test(lower)) {
    return <FileCode className={className} />;
  }
  return <FileText className={className} />;
}
