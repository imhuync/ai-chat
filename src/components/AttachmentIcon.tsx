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
  if (/\.(xlsx|xls|ods|csv)$/i.test(lower)) {
    return <FileSpreadsheet className={className} />;
  }
  if (/\.pptx$/i.test(lower)) {
    return <Presentation className={className} />;
  }
  if (/\.(html|htm|css|js|ts|tsx|jsx|json|xml|yaml|yml|sql|py|go|rs|java|c|cpp|sh)$/i.test(lower)) {
    return <FileCode className={className} />;
  }
  return <FileText className={className} />;
}
