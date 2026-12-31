export interface ProviderPreset {
  id: string;
  name: string;
  shortName: string;
  baseUrl: string;
  baseUrlPlaceholder: string;
  defaultModel: string;
  keyPlaceholder: string;
  description: string;
  requiresKey: boolean;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "deploy-portal",
    name: "Deploy Portal (Tùy chỉnh)",
    shortName: "Deploy Portal",
    baseUrl: "",
    baseUrlPlaceholder: "https://portal.domain.com/v1",
    defaultModel: "gpt-4o-mini",
    keyPlaceholder: "sk-...",
    description: "Kết nối tới bất kỳ cổng API tương thích OpenAI nào (LiteLLM, vLLM, Deploy Portal nội bộ).",
    requiresKey: false,
  },
  {
    id: "gemini",
    name: "Google Gemini (OpenAI API)",
    shortName: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    baseUrlPlaceholder: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.5-flash",
    keyPlaceholder: "AIza...",
    description: "Endpoint tương thích OpenAI chính thức từ Google AI Studio.",
    requiresKey: true,
  },
  {
    id: "openai",
    name: "OpenAI",
    shortName: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    baseUrlPlaceholder: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    keyPlaceholder: "sk-proj-...",
    description: "API chính thức của OpenAI.",
    requiresKey: true,
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    shortName: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    baseUrlPlaceholder: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    keyPlaceholder: "sk-or-v1-...",
    description: "Cổng tổng hợp nhiều mô hình AI qua một khóa API duy nhất.",
    requiresKey: true,
  },
  {
    id: "ollama",
    name: "Ollama (Local)",
    shortName: "Ollama",
    baseUrl: "http://localhost:11434/v1",
    baseUrlPlaceholder: "http://localhost:11434/v1",
    defaultModel: "llama3.2",
    keyPlaceholder: "Không bắt buộc",
    description: "Chạy mô hình mã nguồn mở cục bộ trên máy của bạn.",
    requiresKey: false,
  },
];

export type StarterIconName = "code" | "pen" | "table" | "book";

export interface StarterPrompt {
  id: string;
  icon: StarterIconName;
  title: string;
  subtitle: string;
  prompt: string;
}

export const STARTER_PROMPTS: StarterPrompt[] = [
  {
    id: "code",
    icon: "code",
    title: "Viết hàm TypeScript",
    subtitle: "Xử lý retry có exponential backoff",
    prompt:
      "Hãy viết một hàm TypeScript `fetchWithRetry` hỗ trợ timeout, retry tối đa 3 lần với exponential backoff và xử lý AbortSignal sạch sẽ. Kèm ví dụ sử dụng ngắn gọn.",
  },
  {
    id: "write",
    icon: "pen",
    title: "Soạn email chuyên nghiệp",
    subtitle: "Cập nhật tiến độ dự án gửi khách hàng",
    prompt:
      "Soạn giúp tôi một email ngắn gọn, lịch sự bằng tiếng Việt để cập nhật tiến độ sprint hiện tại cho khách hàng, nêu rõ những phần đã hoàn thành, rủi ro nhỏ cần lưu ý và kế hoạch tuần tới.",
  },
  {
    id: "compare",
    icon: "table",
    title: "So sánh kiến trúc",
    subtitle: "Lập bảng so sánh SSE vs WebSocket",
    prompt:
      "So sánh Server-Sent Events (SSE) và WebSocket khi xây dựng ứng dụng chat AI streaming dưới dạng bảng rõ ràng, sau đó đưa ra khuyến nghị nên chọn giải pháp nào trong từng tình huống.",
  },
  {
    id: "explain",
    icon: "book",
    title: "Giải thích dễ hiểu",
    subtitle: "Cơ chế RAG trong ứng dụng LLM",
    prompt:
      "Giải thích ngắn gọn và trực quan cơ chế RAG (Retrieval-Augmented Generation) cho một lập trình viên web mới tìm hiểu về AI, kèm sơ đồ các bước hoạt động bằng danh sách rõ ràng.",
  },
];
