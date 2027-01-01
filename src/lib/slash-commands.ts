export interface SlashCommandDef {
  name: string;
  aliases?: string[];
  usage: string;
  description: string;
  takesArgs: boolean;
  availableInCompact?: boolean;
}

export const SLASH_COMMANDS: SlashCommandDef[] = [
  {
    name: "/websearch",
    aliases: ["/search", "/web"],
    usage: "/websearch <từ khóa>",
    description: "Tìm kiếm thông tin mới nhất trên web và trích dẫn nguồn",
    takesArgs: true,
    availableInCompact: true,
  },
  {
    name: "/btw",
    usage: "/btw [câu hỏi]",
    description: "Mở Side Question hỏi phụ mà không gián đoạn luồng chính",
    takesArgs: true,
    availableInCompact: false,
  },
  {
    name: "/compact",
    usage: "/compact [fork]",
    description: "Nén lịch sử hội thoại để tiết kiệm context window",
    takesArgs: false,
    availableInCompact: false,
  },
  {
    name: "/new",
    usage: "/new",
    description: "Tạo cuộc trò chuyện mới",
    takesArgs: false,
    availableInCompact: false,
  },
  {
    name: "/export",
    usage: "/export",
    description: "Xuất cuộc trò chuyện hiện tại ra Markdown (.md)",
    takesArgs: false,
    availableInCompact: false,
  },
  {
    name: "/library",
    usage: "/library",
    description: "Mở Thư viện tài liệu và hình ảnh",
    takesArgs: false,
    availableInCompact: false,
  },
  {
    name: "/settings",
    usage: "/settings",
    description: "Mở Cài đặt API và hệ thống",
    takesArgs: false,
    availableInCompact: false,
  },
];

const COMMAND_ALIAS_MAP = new Map<string, string>();
for (const cmd of SLASH_COMMANDS) {
  COMMAND_ALIAS_MAP.set(cmd.name.toLowerCase(), cmd.name);
  if (cmd.aliases) {
    for (const alias of cmd.aliases) {
      COMMAND_ALIAS_MAP.set(alias.toLowerCase(), cmd.name);
    }
  }
}

export function parseSlashCommand(
  input: string,
): { command: string; args: string } | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) return null;
  const match = /^(\/[a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (!match) return null;
  const rawCmd = match[1].toLowerCase();
  const canonical = COMMAND_ALIAS_MAP.get(rawCmd);
  if (!canonical) return null;
  return {
    command: canonical,
    args: (match[2] ?? "").trim(),
  };
}

export function filterSlashCommands(
  query: string,
  compact = false,
): SlashCommandDef[] {
  const normalized = query.trim().toLowerCase();
  const pool = compact
    ? SLASH_COMMANDS.filter((c) => c.availableInCompact)
    : SLASH_COMMANDS;
  if (!normalized || normalized === "/") return pool;
  const needle = normalized.startsWith("/") ? normalized : `/${normalized}`;
  return pool.filter((cmd) => {
    if (cmd.name.toLowerCase().startsWith(needle)) return true;
    if (cmd.aliases?.some((a) => a.toLowerCase().startsWith(needle))) {
      return true;
    }
    return false;
  });
}
