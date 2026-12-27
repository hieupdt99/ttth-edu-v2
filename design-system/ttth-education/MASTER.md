# Design System — TTTH Education Portal v2

> **Source of Truth (Global Master):** Mọi giao diện Giáo viên và Học sinh trong Mốc 1–4 bám sát tài liệu này.
> Đề xuất khởi nguồn từ skill `ui-ux-pro-max` (*Minimalism & Swiss Academic Clarity*, kết hợp bảng màu *Paper & Royal Blue* và cặp font *IBM Plex Sans + IBM Plex Mono* hỗ trợ tiếng Việt sắc nét).

## 1. Visual Direction & Principles

- **Style:** Minimalism & Swiss Academic Clarity — **Light Mode sạch, phẳng, tối giản**.
- **Goal:** Tối ưu đọc đề Toán THPT và làm bài liên tục **60–90 phút** không mỏi mắt; độ tương phản chữ và công thức KaTeX rõ ràng.
- **Anti-patterns cần tránh:**
  - Không dùng bóng đổ nặng, gradient chói, glassmorphism rườm rà.
  - Không dùng emoji làm icon UI (chỉ dùng SVG từ `lucide-react`).
  - Không dùng `sticky` cho thanh công cụ lớn ở trình biên tập/duyệt đề.
  - Không để chú thích dài dư thừa dưới tiêu đề trang quản trị.
- **Motion:** Tối giản (`150–200ms` transitions nhẹ cho hover/focus), luôn tôn trọng `prefers-reduced-motion: reduce`.
- **Accessibility:** Tương phản văn bản tối thiểu `4.5:1`, trạng thái `:focus-visible` rõ bằng `--color-ring`, hỗ trợ điều hướng bàn phím đầy đủ, touch target tối thiểu `40–44px` trên mobile.

## 2. Color Palette (Paper & Royal Blue)

| Role | Hex | CSS Variable | Usage |
| :--- | :--- | :--- | :--- |
| **Background (Canvas)** | `#FAF9F6` | `--color-background` | Nền giấy trắng ngà ấm, dịu mắt khi làm bài lâu 60–90 phút |
| **Card / Surface** | `#FFFFFF` | `--color-card` | Khung câu hỏi, bảng biểu, sidebar, form đăng nhập |
| **Foreground** | `#1C1917` | `--color-foreground` | Chữ chính & công thức KaTeX (tương phản cao, ấm mắt) |
| **Muted** | `#F2EFE9` | `--color-muted` | Nền phụ cho đáp án, pill trạng thái, header bảng, hover nhẹ |
| **Muted Foreground** | `#57534E` | `--color-muted-foreground` | Nhãn phụ, metadata, chú thích ngắn (tương phản > 7:1) |
| **Border** | `#E5E2D9` | `--color-border` | Viền mảnh tách khối, viền input, đường kẻ bảng |
| **Primary** | `#1D4ED8` | `--color-primary` | Royal Blue học thuật — nút CTA chính, tiêu đề nhấn, active nav chính |
| **Primary Hover** | `#1E40AF` | `--color-primary-hover` | Trạng thái hover cho CTA chính |
| **Primary Soft** | `#EFF6FF` | `--color-primary-soft` | Nền nhẹ khi chọn đáp án, chip active, hover nhẹ nút phụ |
| **On Primary** | `#FFFFFF` | `--color-on-primary` | Chữ/icon trên nền Primary |
| **Secondary** | `#0EA5E9` | `--color-secondary` | Sky Blue nối mạch `public/logo.png` — tab active, điểm nhấn, badge |
| **Secondary Soft** | `#E0F2FE` | `--color-secondary-soft` | Nền nhẹ phụ trợ cho badge/button secondary |
| **On Secondary** | `#FFFFFF` | `--color-on-secondary` | Chữ/icon trên nền Secondary |
| **Ring** | `#1D4ED8` | `--color-ring` | Viền focus bàn phím rõ ràng |
| **Success** | `#0F766E` | `--color-success` | Đúng, đã nộp, đang mở, đã chấm xong |
| **Success Soft** | `#ECFDF5` | `--color-success-soft` | Nền nhẹ trạng thái thành công |
| **Warning** | `#B45309` | `--color-warning` | Chờ chấm tự luận, đánh dấu phân vân, cảnh báo rời màn hình |
| **Warning Soft** | `#FEF3C7` | `--color-warning-soft` | Nền nhẹ cảnh báo |
| **Destructive** | `#DC2626` | `--color-destructive` | Sai, hết giờ, tài khoản bị khóa, nút xóa |
| **Destructive Hover** | `#B91C1C` | `--color-destructive-hover` | Trạng thái hover cho nút xóa nguy hiểm |
| **Destructive Soft** | `#FEE2E2` | `--color-destructive-soft` | Nền nhẹ lỗi |

## 3. Typography

- **Heading & Body:** `IBM Plex Sans` (`next/font/google`, `subsets: ['vietnamese', 'latin']`, weights `400, 500, 600, 700`), fallback `Noto Sans, system-ui, sans-serif`.
- **Mono / Số liệu / Mã câu hỏi:** `IBM Plex Mono` (`next/font/google`, `subsets: ['vietnamese', 'latin']`, weights `400, 500, 600`) kết hợp `tabular-nums` cho:
  - Đồng hồ đếm ngược
  - Mã câu hỏi 6 ký tự (VD: `2D101B`)
  - Mã học sinh (`username`)
  - Bảng điểm & thống kê
- **Scale cơ bản:**
  - Body text / đề bài: `15px–16px`, `line-height: 1.6`
  - Page title (`h1`): `22px–26px`, `font-weight: 700`, `letter-spacing: -0.02em`
  - Section title (`h2`): `17px–18px`, `font-weight: 600`
  - Label / Badge: `12px–13px`, `font-weight: 500`

## 4. Brand Logo Usage

- File gốc: `public/logo.png` (dải xanh dương `#00A4E4` → `#0052B4` trên nền trắng).
- Luôn đặt trên bề mặt trắng (`#FFFFFF`) hoặc hộp bo góc nền trắng sạch, giữ nguyên tỉ lệ gốc:
  - Trang Đăng nhập (`/login`): cột nhận diện thương hiệu.
  - Sidebar Giáo viên: đầu sidebar.
  - Header Học sinh: góc trái thanh điều hướng.

## 5. Layout & Responsive Conventions

- **Breakpoints:** kiểm tra đầy đủ `375px` (mobile), `768px` (tablet), `1024px`, `1440px` (desktop).
- **Giáo viên (`Quản lí đề thi thử`):**
  - Thanh **3 tab trên 1 hàng ngang** ngay dưới tiêu đề `"Quản lí đề thi thử"`.
  - Tab đề đã xuất bản: **lưới thẻ 2 cột** (`grid-cols-1 lg:grid-cols-2`).
  - Không dùng `sticky` cho thanh công cụ lớn trong trình biên tập đề.
- **Spacing:** mật độ tiêu chuẩn (`6/10`), padding card `16px–24px`, khoảng cách giữa thẻ `16px–20px`, border radius `8px` (`rounded-lg`) cho input/button, `12px` (`rounded-xl`) cho card/modal.

## 6. KaTeX & HTML Table Guardrails (Bắt buộc)

1. Import `katex/dist/katex.min.css` **trước** `globals.css` trong `src/app/layout.tsx`.
2. **CẤM** áp `white-space: normal`, `word-break`, `overflow-wrap` lên các selector nội bộ KaTeX:
   - `.katex`
   - `.katex .sqrt`
   - `.katex .mfrac`
   - `.katex .vlist-t`
   - `.katex .rlap`
3. Công thức display dài bọc trong `.math-display-scroll` (`overflow-x: auto; overflow-y: hidden;`).
4. Bảng `<table>` HTML từ `\begin{tabular}` dùng class `.exam-table` (`my-3`, viền `#E5E2D9`, cell padding gọn, header nền `#F2EFE9`).
