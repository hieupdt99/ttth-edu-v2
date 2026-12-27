# AGENTS.md — TTTH Education Portal v2 (Google Antigravity)

Tài liệu quy tắc chung cho **Coordinator, Workers và Verifier** trong Google Antigravity (`Orchestrator`, `/swarm`, `/boost`) khi xây dựng dự án **TTTH Education Portal v2** (Next.js App Router + Supabase + KaTeX + Gemini API).

## 1. Kiến trúc & Phạm vi v2.0

* **Tech Stack:** Next.js (App Router, TypeScript strict) + Tailwind CSS + **Supabase** (PostgreSQL, Auth, Storage, RLS) + KaTeX + `@google/genai` + `xlsx`.
* **Thương hiệu:** TTTH Education (Bản Dạy thêm — GV Phạm Đoàn Trung Hiếu), Light Mode sạch (**Paper & Royal Blue + IBM Plex Sans**): Primary `#1D4ED8`, Primary Soft `#EFF6FF`, Secondary `#0EA5E9`, nền `#FAF9F6`, muted `#F2EFE9`, border `#E5E2D9`, surface `#FFFFFF`, chữ `#1C1917`, font `IBM Plex Sans` & `IBM Plex Mono` (`tabular-nums`). Nguồn chân lý UI: `design-system/ttth-education/MASTER.md`.
* **Phạm vi v2.0 (chỉ 2 phân hệ cốt lõi):**
  1. Quản lý Lớp & Học sinh (đơn lẻ + thêm hàng loạt Excel/dán nhanh + xuất tài khoản).
  2. Quản lý & Thi thử Đề thi thử 4 dạng (`mcq`, `true_false`, `short_answer`, `essay` nộp ảnh lên Supabase Storage + AI phân loại 79 bài + AI cắt ảnh & gợi ý chấm nháp + thống kê phổ điểm & xuất Excel).
* **Không xây** Kiến thức bổ trợ & Luyện chuyên đề trong v2.0.

## 2. Bản đồ Làn sở hữu (Lane Ownership cho `/swarm`)

Khi chạy `/swarm`, mọi worker chỉ được sửa đúng thư mục mình sở hữu (`OWNS`), tuyệt đối không chạm làn khác (`MUST NOT TOUCH`):

* `@curriculum-latex`: `src/lib/curriculum/**`, `src/lib/latex/**`, `src/components/math/**`
* `@ai-services`: `src/lib/ai/**`, `src/app/api/ai/**`
* `@teacher-ui`: `src/app/(teacher)/**`, `src/components/teacher/**`, `src/app/api/teacher/**`
* `@student-ui`: `src/app/(student)/**`, `src/components/student/**`, `src/app/api/student/**`
* `@verifier`: **Chỉ đọc (Never edits)** — chạy trên model khác worker (ưu tiên `Gemini 4 Carbon`), đọc diff, chạy `npx tsc --noEmit`, `npm run build`, unit test parser và kiểm tra `/browser` không có lỗi console.

## 3. Quy tắc Sống còn (Không lặp lại lỗi từ v1)

1. **KaTeX & LaTeX:**
   * Import `katex/dist/katex.min.css` đúng thứ tự; **cấm** áp `white-space: normal`, `word-break`, `overflow-wrap` vào `.katex`, `.katex .sqrt`, `.katex .mfrac`, `.katex .vlist-t`, `.katex .rlap` (tránh vỡ căn dài và tách `\ne` thành `/ =`).
   * Giữ nguyên `\ne`/`\neq` trong parser `.tex`; công thức dài cuộn ngang bằng `overflow-x: auto` ở thẻ bọc ngoài.
2. **Bảng `\begin{tabular}`:**
   * Xuất HTML `<table>...</table>` trên **1 dòng liên tục** (không `\n`/`<br>` giữa các thẻ bảng); trim sạch `\n` thừa ngay trước và sau bảng; dùng `my-3` tạo khoảng cách.
3. **Bảo mật & Phân quyền:**
   * API tải đề đang làm cho HS **tuyệt đối không trả `correct_answer` hay `solution_steps`**.
   * Tạo HS hàng loạt chạy phía server bằng `supabase.auth.admin.createUser` (`SUPABASE_SERVICE_ROLE_KEY`), không làm đăng xuất GV.
   * Mọi API quản trị và AI phải xác thực `role = 'teacher'` + bật RLS toàn bộ bảng.
4. **Trải nghiệm UI/UX (`ui-ux-pro-max` — Paper & Royal Blue):**
   * Bám sát token màu/font/spacing trong `design-system/ttth-education/MASTER.md` (`#1D4ED8`, `#0EA5E9`, `#FAF9F6`, `IBM Plex Sans`, `IBM Plex Mono` với `tabular-nums` cho đồng hồ/điểm/mã 6 ký tự).
   * Đặt `public/logo.png` trên nền trắng `#FFFFFF`; chỉ dùng icon SVG `lucide-react`, không dùng emoji làm icon UI.
   * **Không dùng `sticky`** cho thanh công cụ lớn ở trình biên tập/duyệt đề.
   * Danh sách đề đã xuất bản (GV): **lưới thẻ 2 cột**, thanh 3 tab trên **1 hàng ngang** dưới tiêu đề `"Quản lí đề thi thử"`, không để chú thích dài dư thừa.
   * Giám sát rời màn hình: chỉ ghi nhận khi rời `>= 3 giây`, **tạm dừng khi HS mở `<input type="file">`** chụp/chọn ảnh Tự luận.
   * Lưu nháp `localStorage` (`ttth_v2_draft_${examId}_${userId}`): lưu đáp án TN/ĐS/TLN + `startedAt` + log chuyển tab (không lưu ảnh base64), xóa nháp ngay khi nộp thành công.
5. **Cây mục lục 79 bài & Mã ID 6 ký tự:**
   * Nguồn chân lý duy nhất: `data/muc_luc.txt` và `data/pham_vi_phan_loai.txt`.
   * Quy ước mã 6 ký tự: `^[012][DHX][1-9]\d{2}[BHV]$` (chỉ 3 mức `B/H/V`). Validate cứng ở server sau khi AI phân loại.
6. **Gemini API:**
   * Dùng SDK `@google/genai`, Structured Output (JSON Schema), retry 2 lần (cách 2s) hoặc fallback khi gặp `503`/`429`, báo lỗi tiếng Việt gọn.
   * AI chấm tự luận **chỉ gợi ý nháp**, tuyệt đối không tự lưu điểm chính thức.

## 4. Điều kiện hoàn thành (Proof of Done)

Mọi worker/task chỉ được báo `[done]` khi:

* `npx tsc --noEmit` đạt 0 lỗi.
* `npm run build` thành công.
* Không xóa test/assertion để vượt qua kiểm tra.
* Mọi báo cáo lỗi/duyệt code của `@verifier` phải ghi rõ đường dẫn file tương đối và số dòng (1-based).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
