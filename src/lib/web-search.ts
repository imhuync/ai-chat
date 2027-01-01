export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
  source?: string;
}

export interface WebSearchResponse {
  query: string;
  results: WebSearchResult[];
  provider: string;
  error?: string;
}

const DEFAULT_TIMEOUT_MS = 8000;
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function unwrapDuckDuckGoUrl(rawHref: string): string {
  const decoded = decodeHtmlEntities(rawHref).trim();
  if (!decoded) return "";
  try {
    const normalized = decoded.startsWith("//") ? `https:${decoded}` : decoded;
    const parsed = new URL(normalized, "https://duckduckgo.com");
    const uddg = parsed.searchParams.get("uddg");
    if (uddg) return uddg;
    if (parsed.hostname.endsWith("duckduckgo.com") && parsed.pathname === "/l/") {
      return "";
    }
    return parsed.toString();
  } catch {
    return decoded.startsWith("http") ? decoded : "";
  }
}

function extractHostLabel(urlStr: string): string | undefined {
  try {
    return new URL(urlStr).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...init, signal: controller.signal }).finally(() =>
    clearTimeout(timer),
  );
}

async function searchTavily(
  query: string,
  maxResults: number,
  apiKey: string,
): Promise<WebSearchResponse> {
  const res = await fetchWithTimeout("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      search_depth: "basic",
      max_results: maxResults,
    }),
  });
  if (!res.ok) {
    throw new Error(`Tavily HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    results?: Array<{ title?: string; url?: string; content?: string }>;
  };
  const results: WebSearchResult[] = (data.results ?? [])
    .slice(0, maxResults)
    .filter((r) => r.url && r.title)
    .map((r) => ({
      title: String(r.title).trim(),
      url: String(r.url).trim(),
      snippet: String(r.content ?? "").replace(/\s+/g, " ").trim(),
      source: extractHostLabel(String(r.url)),
    }));
  return { query, results, provider: "Tavily" };
}

async function searchBrave(
  query: string,
  maxResults: number,
  apiKey: string,
): Promise<WebSearchResponse> {
  const params = new URLSearchParams({
    q: query,
    count: String(maxResults),
  });
  const res = await fetchWithTimeout(
    `https://api.search.brave.com/res/v1/web/search?${params.toString()}`,
    {
      method: "GET",
      headers: {
        Accept: "application/json",
        "X-Subscription-Token": apiKey,
      },
    },
  );
  if (!res.ok) {
    throw new Error(`Brave HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    web?: {
      results?: Array<{ title?: string; url?: string; description?: string }>;
    };
  };
  const results: WebSearchResult[] = (data.web?.results ?? [])
    .slice(0, maxResults)
    .filter((r) => r.url && r.title)
    .map((r) => ({
      title: stripTags(String(r.title)),
      url: String(r.url).trim(),
      snippet: stripTags(String(r.description ?? "")),
      source: extractHostLabel(String(r.url)),
    }));
  return { query, results, provider: "Brave Search" };
}

async function searchDuckDuckGoHtml(
  query: string,
  maxResults: number,
): Promise<WebSearchResult[]> {
  const body = new URLSearchParams({ q: query }).toString();
  const res = await fetchWithTimeout("https://html.duckduckgo.com/html/", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": USER_AGENT,
      "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
    },
    body,
  });
  if (!res.ok) {
    throw new Error(`DuckDuckGo HTML HTTP ${res.status}`);
  }
  const html = await res.text();
  const results: WebSearchResult[] = [];
  const seenUrls = new Set<string>();

  const anchorRegex =
    /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex =
    /<(?:a|div)[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/gi;

  const anchors: Array<{ url: string; title: string; index: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = anchorRegex.exec(html)) !== null) {
    const url = unwrapDuckDuckGoUrl(match[1]);
    const title = stripTags(match[2]);
    if (url && title && !seenUrls.has(url)) {
      seenUrls.add(url);
      anchors.push({ url, title, index: match.index });
    }
  }

  const snippets: Array<{ text: string; index: number }> = [];
  while ((match = snippetRegex.exec(html)) !== null) {
    snippets.push({ text: stripTags(match[1]), index: match.index });
  }

  for (let i = 0; i < anchors.length && results.length < maxResults; i++) {
    const anchor = anchors[i];
    const nextAnchorIdx = anchors[i + 1]?.index ?? Number.POSITIVE_INFINITY;
    const matchedSnippet = snippets.find(
      (s) => s.index > anchor.index && s.index < nextAnchorIdx,
    );
    results.push({
      title: anchor.title,
      url: anchor.url,
      snippet: matchedSnippet?.text ?? "",
      source: extractHostLabel(anchor.url),
    });
  }

  return results;
}

async function searchDuckDuckGoLite(
  query: string,
  maxResults: number,
): Promise<WebSearchResult[]> {
  const body = new URLSearchParams({ q: query }).toString();
  const res = await fetchWithTimeout("https://lite.duckduckgo.com/lite/", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": USER_AGENT,
      "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
    },
    body,
  });
  if (!res.ok) {
    throw new Error(`DuckDuckGo Lite HTTP ${res.status}`);
  }
  const html = await res.text();
  const results: WebSearchResult[] = [];
  const seenUrls = new Set<string>();
  const linkRegex =
    /<a[^>]*rel="nofollow"[^>]*href="([^"]+)"[^>]*class='result-link'[^>]*>([\s\S]*?)<\/a>|<a[^>]*class="result-link"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex = /<td[^>]*class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/gi;

  const anchors: Array<{ url: string; title: string; index: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(html)) !== null) {
    const rawHref = match[1] ?? match[3] ?? "";
    const rawTitle = match[2] ?? match[4] ?? "";
    const url = unwrapDuckDuckGoUrl(rawHref);
    const title = stripTags(rawTitle);
    if (url && title && !seenUrls.has(url)) {
      seenUrls.add(url);
      anchors.push({ url, title, index: match.index });
    }
  }

  const snippets: Array<{ text: string; index: number }> = [];
  while ((match = snippetRegex.exec(html)) !== null) {
    snippets.push({ text: stripTags(match[1]), index: match.index });
  }

  for (let i = 0; i < anchors.length && results.length < maxResults; i++) {
    const anchor = anchors[i];
    const nextIdx = anchors[i + 1]?.index ?? Number.POSITIVE_INFINITY;
    const snip = snippets.find((s) => s.index > anchor.index && s.index < nextIdx);
    results.push({
      title: anchor.title,
      url: anchor.url,
      snippet: snip?.text ?? "",
      source: extractHostLabel(anchor.url),
    });
  }

  return results;
}

async function searchWikipedia(
  query: string,
  lang: "vi" | "en",
  limit = 3,
): Promise<WebSearchResult[]> {
  const params = new URLSearchParams({
    action: "opensearch",
    search: query,
    limit: String(limit),
    namespace: "0",
    format: "json",
  });
  const res = await fetchWithTimeout(
    `https://${lang}.wikipedia.org/w/api.php?${params.toString()}`,
    {
      method: "GET",
      headers: { "User-Agent": "P.aiChat/1.0 (https://ai.huync.com)" },
    },
    5000,
  );
  if (!res.ok) return [];
  const data = (await res.json()) as [string, string[], string[], string[]];
  if (!Array.isArray(data) || data.length < 4) return [];
  const titles = data[1] ?? [];
  const descriptions = data[2] ?? [];
  const urls = data[3] ?? [];
  const results: WebSearchResult[] = [];
  for (let i = 0; i < titles.length; i++) {
    if (!titles[i] || !urls[i]) continue;
    results.push({
      title: titles[i],
      url: urls[i],
      snippet: descriptions[i] || `Bài viết Wikipedia (${lang.toUpperCase()})`,
      source: `${lang}.wikipedia.org`,
    });
  }
  return results;
}

export async function searchWeb(
  query: string,
  maxResults = 6,
): Promise<WebSearchResponse> {
  const cleanedQuery = query.trim();
  if (!cleanedQuery) {
    return {
      query: cleanedQuery,
      results: [],
      provider: "none",
      error: "Từ khóa tìm kiếm trống.",
    };
  }

  // Tier 1: Tavily API key (optional)
  const tavilyKey = process.env.TAVILY_API_KEY?.trim();
  if (tavilyKey) {
    try {
      return await searchTavily(cleanedQuery, maxResults, tavilyKey);
    } catch {
      // Fall through to next provider
    }
  }

  // Tier 2: Brave Search API key (optional)
  const braveKey = process.env.BRAVE_SEARCH_API_KEY?.trim();
  if (braveKey) {
    try {
      return await searchBrave(cleanedQuery, maxResults, braveKey);
    } catch {
      // Fall through to zero-key fallback
    }
  }

  // Tier 3: Zero-key DuckDuckGo HTML
  try {
    const ddgResults = await searchDuckDuckGoHtml(cleanedQuery, maxResults);
    if (ddgResults.length > 0) {
      return { query: cleanedQuery, results: ddgResults, provider: "DuckDuckGo" };
    }
  } catch {
    // Fall through to DuckDuckGo Lite
  }

  // Fallback 1: DuckDuckGo Lite
  try {
    const liteResults = await searchDuckDuckGoLite(cleanedQuery, maxResults);
    if (liteResults.length > 0) {
      return {
        query: cleanedQuery,
        results: liteResults,
        provider: "DuckDuckGo Lite",
      };
    }
  } catch {
    // Fall through to Wikipedia
  }

  // Fallback 2: Wikipedia OpenSearch (VI + EN)
  try {
    const [viRes, enRes] = await Promise.all([
      searchWikipedia(cleanedQuery, "vi", 3),
      searchWikipedia(cleanedQuery, "en", 3),
    ]);
    const combined = [...viRes, ...enRes].slice(0, maxResults);
    if (combined.length > 0) {
      return { query: cleanedQuery, results: combined, provider: "Wikipedia" };
    }
  } catch {
    // Exhausted all fallbacks
  }

  return {
    query: cleanedQuery,
    results: [],
    provider: "DuckDuckGo",
    error: "Không tìm thấy kết quả web phù hợp hoặc nguồn tìm kiếm tạm thời bị chặn.",
  };
}

export function formatWebSearchPromptBlock(res: WebSearchResponse): string {
  const today = new Date().toLocaleDateString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

  if (res.results.length === 0) {
    return `[Kết quả tìm kiếm web — ngày ${today}]\nTruy vấn: "${res.query}"\nKhông lấy được kết quả từ web (${res.error || "không có dữ liệu"}). Hãy thông báo rõ cho người dùng rằng hiện chưa truy xuất được dữ liệu web trực tiếp và chỉ trả lời theo kiến thức sẵn có (nêu rõ độ chắc chắn).`;
  }

  const formattedItems = res.results
    .map(
      (item, idx) =>
        `[${idx + 1}] ${item.title} — ${item.url}\n${item.snippet || "(Không có mô tả ngắn)"}`,
    )
    .join("\n\n");

  return `[Kết quả tìm kiếm web trực tiếp — ngày ${today} · Nguồn: ${res.provider}]\nTruy vấn: "${res.query}"\n\n${formattedItems}\n\n[Hướng dẫn trả lời]\n- Dựa vào các kết quả web ở trên để trả lời chính xác, súc tích bằng tiếng Việt.\n- Trích dẫn nguồn bằng liên kết Markdown bấm được dạng [Tên nguồn](URL) ở vị trí liên quan hoặc mục "Nguồn tham khảo" cuối câu trả lời.\n- Không bịa thông tin hoặc đường dẫn ngoài các kết quả trên.`;
}
