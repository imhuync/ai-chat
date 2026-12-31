# AI Chat

Ứng dụng web trò chuyện AI phong cách Gemini / ChatGPT, xây dựng bằng **Next.js 16 (App Router)** và **Tailwind CSS v4**, hỗ trợ kết nối mọi API tương thích OpenAI (Deploy Portal, LiteLLM, vLLM, OpenRouter, Google Gemini OpenAI-compat, OpenAI, Ollama).

- **Demo trực tiếp:** [https://ai.huync.com](https://ai.huync.com)
- **Mã nguồn:** [https://github.com/imhuync/ai-chat](https://github.com/imhuync/ai-chat)

---

## Tính năng chính

- **Kết nối API bên ngoài qua proxy nội bộ**
  - Tự động đi qua Route Handler của Next.js để tránh lỗi CORS và ẩn API Key phía máy chủ.
  - Chọn nhanh preset nhà cung cấp (`Deploy Portal`, `Gemini`, `OpenAI`, `OpenRouter`, `Ollama`).
  - Hỗ trợ **Custom HTTP Headers**, nút **Kiểm tra kết nối** (đo độ trễ), tự tải danh sách mô hình từ `/models` hoặc nhập Model ID tùy chỉnh.
  - Cấu hình được bằng biến môi trường `.env.local` hoặc trực tiếp trong giao diện theo từng tài khoản.
- **Trải nghiệm chat streaming hiện đại**
  - Streaming SSE mượt (có fallback JSON nếu API không hỗ trợ stream).
  - Hiển thị khối thu gọn **Quá trình suy nghĩ** cho cả `reasoning_content` và thẻ `<think>...</think>`.
  - Markdown GFM, bảng cuộn ngang an toàn, highlight cú pháp tự động đổi màu theo Sáng/Tối kèm nút **Sao chép** và **Tải tệp** trên mỗi code block.
  - Hỗ trợ chỉnh sửa & gửi lại tin nhắn người dùng, tạo lại phản hồi, dừng sinh token giữa chừng, ghim/tìm kiếm/đổi tên/xóa cuộc trò chuyện.
  - **Tự động đặt tiêu đề bằng AI** chạy ngầm sau lượt trả lời đầu tiên (tự fallback về tiêu đề rút gọn từ prompt nếu API lỗi).
- **Đính kèm & trích xuất tệp đa phương tiện**
  - **Ảnh** (tối đa `10 MB`): chọn tệp, kéo–thả, dán trực tiếp (`Cmd/Ctrl + V`), có lightbox phóng to.
  - **Âm thanh** (`.mp3`, `.wav`, tối đa `15 MB`): trình phát ngay trong tin nhắn, chuyển tiếp chuẩn multimodal `input_audio`.
  - **Văn bản & mã nguồn** (tối đa `1 MB`): đóng gói nội dung kèm tên tệp vào ngữ cảnh hội thoại.
  - **Tài liệu văn phòng & PDF** (tối đa `20 MB`): trích xuất nội dung phía server cho `.pdf`, `.docx`, `.xlsx`, `.xls`, `.ods`, `.pptx`.
- **AI tự tạo tệp tải xuống thật**
  - Tự nhận diện thẻ `<ai-file name="..." title="...">...</ai-file>` trong câu trả lời và hiển thị thẻ tệp có nút **Xem trước** & **Tải xuống**.
  - Sinh tệp nhị phân chuẩn tiếng Việt phía server:
    - **Excel (`.xlsx`)**: từ JSON đa sheet, bảng Markdown hoặc CSV, tự căn độ rộng cột.
    - **Word (`.docx`)**: tiêu đề H1–H3, chữ đậm/nghiêng/inline code, danh sách, đường kẻ và bảng có viền.
    - **PDF (`.pdf`)**: nhúng font subset `DejaVuSans` hiển thị đầy đủ dấu tiếng Việt, tự xuống dòng/ngắt trang, bảng kẻ khung và đánh số trang.
    - **PowerPoint (`.pptx`)**: xuất slide tỷ lệ 16:9 từ JSON hoặc Markdown ngăn cách bằng `---`.
  - Hỗ trợ tải trực tiếp các tệp văn bản/mã nguồn (`.csv` có UTF-8 BOM, `.html`, `.md`, `.json`, `.ts`, `.py`…).
  - Tương thích với mọi model tuân thủ system prompt, không bắt buộc tool calling hay Python sandbox.
- **Tài khoản & lưu trữ linh hoạt**
  - Đăng ký / đăng nhập bằng **Email & mật khẩu** (băm mật khẩu `scrypt` + salt ngẫu nhiên, session cookie `HttpOnly` lưu hash SHA-256).
  - Tách biệt hoàn toàn lịch sử chat và cấu hình API theo từng tài khoản.
  - Tự động dùng **PostgreSQL** khi có `POSTGRES_URL` / `DATABASE_URL` (Vercel / production) hoặc **SQLite cục bộ** (`node:sqlite` tại `data/ai-chat.db`) khi chạy local.
  - Hỗ trợ **chế độ khách** lưu bằng IndexedDB (lưu thoải mái ảnh/tệp đính kèm lớn) và tùy chọn chuyển lịch sử khách vào tài khoản khi đăng ký/đăng nhập.
- **Giao diện tối giản & tiện dụng**
  - Tông đen/trắng đồng bộ cho cả 3 chế độ **Sáng / Tối / Hệ thống** (chặn nháy giao diện khi tải trang).
  - Responsive tốt trên máy tính & di động, hỗ trợ phím tắt `Cmd/Ctrl + Shift + O` (chat mới) và `Cmd/Ctrl + ,` (Cài đặt API).
  - Xuất từng cuộc trò chuyện sang `.md` và sao lưu toàn bộ lịch sử sang `.json`.

---

## Công nghệ sử dụng

- **Framework:** Next.js 16 (App Router, Turbopack), React 19, TypeScript
- **Giao diện:** Tailwind CSS v4, Lucide React, phông `Inter` & `JetBrains Mono` (hỗ trợ tiếng Việt)
- **Markdown & Code:** `react-markdown`, `remark-gfm`, `rehype-highlight`, `highlight.js`
- **Cơ sở dữ liệu:** PostgreSQL (`pg`, `@vercel/functions`) hoặc SQLite tích hợp (`node:sqlite`); client-side IndexedDB
- **Đọc tệp:** `unpdf`, `mammoth`, `xlsx`, `jszip`
- **Tạo tệp:** `docx`, `pdf-lib`, `@pdf-lib/fontkit`, `dejavu-fonts-ttf`, `pptxgenjs`, `xlsx`

---

## Cài đặt & chạy cục bộ

### Yêu cầu
- **Node.js** `>= 22` (khuyến nghị **Node.js 24** để dùng `node:sqlite` không cần cài thêm driver)
- **pnpm** `>= 10`

### Các bước chạy

```bash
git clone https://github.com/imhuync/ai-chat.git
cd ai-chat
pnpm install
cp .env.example .env.local # tùy chọn: cấu hình sẵn API mặc định / Postgres
pnpm dev
```

Mở [http://localhost:3000](http://localhost:3000). Nếu không khai báo `EXTERNAL_API_BASE_URL` trong `.env.local`, bạn vẫn có thể vào mục **Cài đặt API** ở cuối thanh bên trái để nhập `Base URL`, `API Key` và chọn model trực tiếp.

---

## Biến môi trường

| Biến | Bắt buộc | Mô tả |
| :--- | :---: | :--- |
| `EXTERNAL_API_BASE_URL` | Không | Địa chỉ gốc của API tương thích OpenAI (ví dụ `https://portal.domain.com/v1`). |
| `EXTERNAL_API_KEY` | Không | Khóa API mặc định ở phía server (không bao giờ gửi xuống trình duyệt). |
| `EXTERNAL_DEFAULT_MODEL` | Không | Model ID mặc định khi dùng cấu hình server. |
| `EXTERNAL_PROVIDER_NAME` | Không | Tên hiển thị cho nhà cung cấp mặc định (mặc định: `Deploy Portal`). |
| `POSTGRES_URL` / `DATABASE_URL` | Production | Chuỗi kết nối PostgreSQL. Khi bỏ trống ở môi trường local, app tự dùng SQLite tại `data/ai-chat.db`. |
| `AI_CHAT_DB_PATH` | Không | Đường dẫn tùy chỉnh cho tệp SQLite cục bộ (mặc định: `data/ai-chat.db`). |

---

## Cấu trúc dự án

```text
src/
├── app/
│   ├── api/
│   │   ├── auth/            # login, register, logout, me
│   │   ├── chat/            # proxy SSE streaming + fallback JSON + multimodal
│   │   ├── config/          # thông tin cấu hình server công khai (không lộ key)
│   │   ├── conversations/   # đồng bộ & xóa lịch sử theo tài khoản
│   │   ├── generate-file/   # tạo tệp nhị phân .xlsx, .docx, .pdf, .pptx
│   │   ├── models/          # tải danh sách mô hình từ /models
│   │   ├── parse-file/      # trích xuất nội dung .pdf, .docx, .xlsx, .pptx
│   │   ├── test-connection/ # kiểm tra kết nối & đo độ trễ API
│   │   ├── title/           # tự động đặt tiêu đề hội thoại bằng AI
│   │   └── user-settings/   # lưu cấu hình API riêng theo từng tài khoản
│   ├── globals.css
│   ├── layout.tsx
│   └── page.tsx
├── components/              # ChatWorkspace, Sidebar, TopBar, MessageItem, FileCard, AuthModal, SettingsModal...
├── lib/                     # server-db, auth, api-utils, file-blocks, presets, storage, db (IndexedDB)
└── types/                   # kiểu dữ liệu TypeScript
```

---

## Triển khai (Deploy)

### Vercel
1. Kết nối repository lên Vercel.
2. Thêm biến môi trường `POSTGRES_URL` (hoặc `DATABASE_URL`) để lưu tài khoản & lịch sử chat bền vững.
3. (Tùy chọn) Thêm `EXTERNAL_API_BASE_URL`, `EXTERNAL_API_KEY`, `EXTERNAL_DEFAULT_MODEL`, `EXTERNAL_PROVIDER_NAME`.
4. Deploy — schema PostgreSQL được tự động khởi tạo trong lần truy vấn đầu tiên.

### Tự host bằng Node.js
```bash
pnpm install
pnpm build
pnpm start
```

> Lưu ý: khi đóng gói chạy server riêng, giữ lại thư mục `node_modules/dejavu-fonts-ttf/ttf` để endpoint `/api/generate-file` xuất tệp PDF tiếng Việt đầy đủ dấu.
