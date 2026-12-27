# SPEC.md — Đặc tả Kỹ thuật & Lộ trình Xây dựng TTTH Education Portal v2

## 1. Tổng quan Hệ thống

* **Tên ứng dụng:** TTTH Education Portal (Bản Dạy thêm — GV Phạm Đoàn Trung Hiếu)
* **Kiến trúc:** Next.js (App Router, TypeScript) + Supabase (PostgreSQL, Auth, Storage) + Vercel + Gemini API.
* **Đối tượng:**
  * **Giáo viên (`teacher`):** Quản lý lớp & học sinh, tải/biên tập/xuất bản đề thi thử 4 phần (tích hợp AI phân loại theo cây mục lục 79 bài & 3 mức độ B/H/V), chấm bài tự luận (AI cắt ảnh & AI gợi ý chấm nháp), thống kê phổ điểm & kiến thức yếu, xuất Excel bảng điểm, theo dõi & dọn dung lượng Storage.
  * **Học sinh (`student`):** Xem danh sách đề thi thử theo khối/lớp, làm bài trực tuyến (hỗ trợ nộp ảnh tự luận nén/xoay), tự động lưu nháp chống mất bài, xem kết quả + lọc câu sai + mở lời giải từng bước (`step-by-step`).

## 2. Biến môi trường & Dữ liệu Tham chiếu

* Biến môi trường (`.env.local` & Vercel):

```env
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
GEMINI_API_KEY=
```

* **Thư mục dữ liệu chương trình chuẩn (`data/`):**
  * `data/muc_luc.txt`: Cây mục lục đầy đủ **79 bài** Toán 10 (`0D101`–`0X927`), Toán 11 (`1D101`–`1D933`), Toán 12 (`2D101`–`2X619`) theo bộ sách KNTT.
  * `data/pham_vi_phan_loai.txt`: Nguyên tắc xếp theo **gốc kiến thức**, định nghĩa 3 mức độ `B` (Biết) / `H` (Hiểu) / `V` (Vận dụng), quy tắc phân định 5 cặp bài dễ nhầm (Góc & khoảng cách, Mẫu số liệu ghép nhóm, Vectơ & Tọa độ, Xác suất, Đạo hàm) và mô tả phạm vi cốt lõi 79 bài.
  * Sinh module TypeScript chuẩn `src/lib/curriculum/kntt-catalog.ts` từ 2 file này (chứa cấu trúc cây Khối → Chương → Bài, map tra cứu nhanh 79 `topic_code`, và prompt system chuẩn cho AI phân loại).

## 3. Thiết kế Cơ sở dữ liệu PostgreSQL (Supabase)

### 3.1. Các bảng chính (`supabase/migrations/001_initial_schema.sql`)

1. **`classes`**

   * `id uuid primary key default gen_random_uuid()`
   * `name text not null unique` (VD: `Toán 10N`, `Toán 10H`, `Toán 11N`, `Toán 11H`, `Toán 12N`, `Toán 12H`, `Toán 12X`)
   * `grade smallint not null check (grade in (10, 11, 12))`
   * `created_at timestamptz default now()`

2. **`profiles`** (gắn 1-1 với `auth.users`)

   * `id uuid primary key references auth.users(id) on delete cascade`
   * `full_name text not null`
   * `username text unique` (tên đăng nhập gọn cho HS)
   * `role text not null check (role in ('teacher', 'student'))`
   * `class_id uuid references classes(id) on delete set null`
   * `is_locked boolean not null default false`
   * `created_at timestamptz default now()`

3. **`mock_exams`**

   * `id uuid primary key default gen_random_uuid()`
   * `title text not null`
   * `source_filename text`
   * `grade smallint not null check (grade in (10, 11, 12))`
   * `duration_minutes integer not null default 90`
   * `status text not null default 'draft' check (status in ('draft', 'published', 'closed'))`
   * `max_attempts integer` (`null` = không giới hạn)
   * `open_at timestamptz` (`null` = mở ngay)
   * `close_at timestamptz` (`null` = không tự đóng)
   * `enable_proctoring boolean not null default false`
   * `scoring_config jsonb not null` (lưu điểm mỗi câu Phần I, II, III và tổng điểm Phần IV = 10đ)
   * `created_by uuid references profiles(id)`
   * `published_at timestamptz`
   * `created_at timestamptz default now()`, `updated_at timestamptz default now()`

4. **`exam_questions`**

   * `id uuid primary key default gen_random_uuid()`
   * `exam_id uuid not null references mock_exams(id) on delete cascade`
   * `order_index integer not null`
   * `part_type text not null check (part_type in ('mcq', 'true_false', 'short_answer', 'essay'))`
   * `max_points numeric(4,2) not null default 0.25`
   * `topic_code text` (mã tiền tố 5 ký tự thuộc 79 bài chuẩn trong `muc_luc.txt`, VD: `0H408`, `1D516`, `2D101`)
   * `difficulty text check (difficulty in ('B', 'H', 'V'))` (`B`: Biết, `H`: Hiểu, `V`: Vận dụng)
   * `id6_code text` (mã 6 ký tự đầy đủ `[topic_code][difficulty]`, VD: `2D101B`)
   * `stem text not null` (văn bản + LaTeX + HTML bảng `<table>` sạch 1 dòng)
   * `image_url text` (ảnh hình vẽ đính kèm trong đề từ Clipboard/Storage nếu có)
   * `options jsonb` (cho `mcq`: `{A, B, C, D}` hoặc cho `true_false`: mảng 4 ý `{id, text, answer}`)
   * `correct_answer text` (cho `mcq`: `"A".."D"`, cho `short_answer`: chuỗi số chuẩn)
   * `raw_solution text` (lời giải gốc từ `\loigiai{...}`)
   * `solution_steps jsonb default '[]'::jsonb` (mảng chuỗi `["Bước 1: ...", "Bước 2: ..."]`)

5. **`exam_submissions`**

   * `id uuid primary key default gen_random_uuid()`
   * `exam_id uuid not null references mock_exams(id) on delete cascade`
   * `student_id uuid not null references profiles(id) on delete cascade`
   * `attempt_number integer not null default 1`
   * `status text not null check (status in ('pending_essay', 'graded'))`
   * `answers jsonb not null` (đáp án HS cho TN, ĐS, TLN)
   * `auto_score numeric(5,2) not null default 0`
   * `essay_score numeric(5,2) not null default 0`
   * `total_score numeric(5,2) not null default 0`
   * `essay_grades jsonb default '{}'::jsonb` (theo `questionId`: `{ score, feedback, aiDraft? }`)
   * `tab_switch_count integer not null default 0`
   * `total_away_seconds integer not null default 0`
   * `focus_logs jsonb default '[]'::jsonb`
   * `essay_images_cleaned boolean not null default false`
   * `started_at timestamptz not null`
   * `submitted_at timestamptz default now()`
   * `graded_at timestamptz`

6. **`essay_images`**

   * `id uuid primary key default gen_random_uuid()`
   * `submission_id uuid not null references exam_submissions(id) on delete cascade`
   * `question_id uuid not null references exam_questions(id) on delete cascade`
   * `storage_path text not null` (đường dẫn trong bucket `essay-submissions`)
   * `file_size_bytes integer not null default 0`
   * `order_index integer not null default 0`
   * `created_at timestamptz default now()`

### 3.2. Supabase Storage Buckets

* **`exam-assets`** (Public read, chỉ Teacher upload/delete): lưu ảnh hình vẽ minh họa câu hỏi dán từ Clipboard.
* **`essay-submissions`** (Private, đọc qua Signed URL): lưu ảnh bài làm tự luận đã nén của học sinh (`{examId}/{studentId}/{questionId}/{uuid}.webp`). Giới hạn file `<= 5 MB` (dự phòng ảnh điện thoại; Mốc 3 vẫn nén client-side trước khi tải lên), chỉ cho phép `image/webp`, `image/jpeg`, `image/png`.

### 3.3. Row Level Security (RLS)

* Bật RLS trên tất cả các bảng.
* `teacher`: toàn quyền đọc/ghi trên mọi bảng.
* `student`: chỉ đọc `profiles` của chính mình, đọc `mock_exams` có `status = 'published'` và khớp `grade` của lớp mình, đọc/ghi `exam_submissions` & `essay_images` của chính mình.
* **Lưu ý bảo mật:** Không cho `student` đọc trực tiếp `exam_questions` chứa `correct_answer`/`solution_steps` qua client query; việc tải đề thi đang làm đi qua Route Handler `/api/student/exams/[id]` đã lọc sạch đáp án.

---

## 4. Lộ trình Triển khai theo 4 Mốc (Milestones)

### Mốc 1: Khung dự án, Xác thực & Quản lý Học sinh

* Khởi tạo Next.js + Tailwind + Supabase SSR client/server + file SQL migration (`001_initial_schema.sql`) + hướng dẫn chạy SQL trên Supabase Dashboard.
* Nạp sẵn `src/lib/curriculum/kntt-catalog.ts` từ `data/muc_luc.txt` và `data/pham_vi_phan_loai.txt` (79 bài chuẩn + helper giải mã/validate mã 6 ký tự `^[012][DHX][1-9]\d{2}[BHV]$`).
* Trang Đăng nhập (hỗ trợ đăng nhập bằng `username` hoặc `email` + mật khẩu), Đổi mật khẩu, Middleware bảo vệ route `/teacher/*` và `/student/*`.
* Layout sidebar màu xanh dương TTTH Education (gồm: `Tổng quan`, `Quản lí đề thi thử`, `Quản lý Học sinh`).
* **Quản lý Lớp & Học sinh (GV):**
  * Tạo/sửa lớp theo khối 10, 11, 12.
  * Thêm 1 học sinh, sửa thông tin, khóa/mở tài khoản, đặt lại mật khẩu.
  * **Modal Thêm học sinh hàng loạt:** 2 tab (**Tải file Excel `.xlsx`/`.csv`** kèm file mẫu + **Dán nhanh nhiều dòng từ Excel/Sheets** kèm chọn lớp mặc định), bảng Xem trước kiểm tra trùng/lỗi, tạo tài khoản qua server `auth.admin.createUser`, xuất file Excel danh sách tài khoản vừa tạo.

### Mốc 2: Bộ Parse `.tex`, AI Phân loại 79 bài & Trình biên tập Đề thi thử (GV)

* Xây dựng component `MathRenderer` chuẩn (KaTeX không vỡ `\ne` hay `\sqrt` dài; bảng `<table>` sạch không dư dòng trống).
* Xây dựng bộ parse `.tex` (`ex_test`) tự động nhận diện đủ 4 phần:
  * `mcq` (`\choice`), `true_false` (`\choiceTF`), `short_answer` (`\shortans`), và **`essay`** (không có 3 lệnh trên hoặc dưới tiêu đề Tự luận).
  * Tự động đọc mã ID 6 ký tự mới (`^[012][DHX][1-9]\d{2}[BHV]$`) nếu có trong comment `%[...]` của `.tex` và giải mã ra `Khối → Chương → Bài → Mức độ`.
  * Tách sẵn `\loigiai{...}` thành `raw_solution`, hỗ trợ cả **Tách nhanh theo quy tắc** và **Tách bước bằng AI** (Gemini Structured Output + retry chống 503).
* **API & UI AI Phân loại câu hỏi theo cây mục lục mới (`/api/ai/classify-questions`):**
  * Cho phép bật checkbox **`Tự động phân loại chuyên đề & mức độ bằng AI`** ngay lúc upload đề `.tex` (hoặc bấm nút **`✨ AI phân loại`** cho từng câu / cả đề trong trình biên tập).
  * Gửi đề bài (+ lời giải nếu có) kèm nội dung chuẩn từ `data/pham_vi_phan_loai.txt` và danh sách 79 mã `topic_code` từ `data/muc_luc.txt` lên Gemini API với **Structured Output** trả về `{ topic_code, difficulty: "B" | "H" | "V", reason }` (gửi theo lô 5–8 câu/lần + retry chống 503/429).
  * Validate nghiêm ngặt `topic_code` thuộc 79 bài hợp lệ và tự ghép `id6_code = topic_code + difficulty`.
* **Trang `Quản lí đề thi thử` (GV):**
  * Header gọn tiêu đề `"Quản lí đề thi thử"`, thanh 3 tab trên **1 hàng ngang** (`Tải lên & Chờ duyệt`, `Đề thi đã xuất bản`, `Quản lý bài nộp`), bỏ chú thích dài dư thừa.
  * Form tải `.tex` kèm cấu hình lịch mở/đóng (`open_at`, `close_at`), số lượt tối đa (`max_attempts`) và nút gạt giám sát rời màn hình (`enable_proctoring`).
  * **Trình biên tập / Duyệt đề:** Thanh thông tin đầu trang **không `sticky`** (cuộn tự nhiên); mỗi câu có bộ chọn liên hoàn **Khối → Chương → Bài (theo 79 bài `muc_luc.txt`) → Mức độ (`Biết / Hiểu / Vận dụng`)** đồng bộ 2 chiều với ô **`Mã ID 6 ký tự`**, đổi loại câu (`TN/ĐS/TLN/TL`), sửa `max_points`, dán ảnh Clipboard lên `exam-assets`, xem trước KaTeX, Lưu nháp & Xuất bản.
  * **Tab `Đề thi đã xuất bản`:** Lưới **thẻ 2 cột** (`grid-cols-1 lg:grid-cols-2`), hộp số liệu `LƯỢT NỘP` nổi bật bên phải, thanh nút 1 hàng gọn (`Bài nộp`, `Thống kê`, `Lịch & Lượt`, `Đóng/Mở`, `Sửa đề`, `Xóa`).

### Mốc 3: Trang Thi thử & Xem lại kết quả (Học sinh)

* Danh sách đề thi thử theo khối của HS: hiện rõ lịch mở/đóng, số lượt đã làm (`1/2 lượt`), tự khóa nút làm bài khi `Chưa đến giờ mở`, `Đã đóng đề`, hoặc `Đã hết lượt` (vẫn cho bấm `Xem lại bài đã làm`).
* Trang làm bài thi thử:
  * Đồng hồ đếm ngược tôn trọng mốc sớm hơn giữa `duration_minutes` và `close_at`, tự động nộp thẳng khi về `00:00`.
  * **Tự động lưu nháp `localStorage`** (đáp án TN/ĐS/TLN + `startedAt` + log chuyển tab), khôi phục khi F5, xóa nháp khi nộp thành công.
  * **Giám sát rời màn hình** (khi đề bật): ghi nhận rời `>= 3s`, **tạm dừng khi HS bấm chọn/chụp ảnh Tự luận**.
  * **Nộp ảnh Tự luận:** Chụp/chọn nhiều ảnh theo từng câu, tự nén client-side (`<= 1400px`, WebP \~200–350 KB), xem trước + xoay 90° + xóa, tải lên Supabase Storage `essay-submissions`.
* Trang Xem lại bài làm: hiện điểm tự động + điểm tự luận (hoặc nhãn `Chờ giáo viên chấm tự luận`), **bộ lọc pill `Tất cả / Sai & Chưa làm / Đúng`**, hiển thị nhãn Bài học & mức độ (`Biết / Hiểu / Vận dụng`), mở lời giải từng bước (`step-by-step`) và nhận xét GV.

### Mốc 4: Chấm Tự luận 2 cột (AI hỗ trợ), Thống kê theo 79 bài & Quản lý Storage

* **Màn hình chấm Tự luận toàn màn hình (`98vw × 96vh`):**
  * Tỉ lệ 62% (Cột trái: ảnh bài làm từ Signed URL, mặc định Fit Width, zoom/pan, xoay 90°) / 38% (Cột phải: Hướng dẫn chấm `solution_steps`, nhập điểm từng câu, chip nhận xét mẫu, nút `Lưu & Chấm bài tiếp theo →`).
  * Nút **`✂️ AI cắt gọn`** (Gemini Vision Bounding Box + cắt trực tiếp bằng Canvas giữ nguyên nét chữ thật + nút `Ảnh gốc`).
  * Nút **`✨ AI gợi ý chấm nháp`** (Gemini Structured Output đối chiếu ảnh bài làm + biểu điểm → hiện điểm đề xuất & nhận xét từng bước để GV bấm `Áp dụng` hoặc sửa rồi mới tự bấm `Lưu`).
* **Thống kê & Xuất Excel:**
  * Phổ điểm, **phân tích đơn vị kiến thức yếu theo đúng 79 bài (`topic_code`) và theo 3 mức độ `Biết / Hiểu / Vận dụng`**, danh sách bài nộp có badge cảnh báo rời màn hình, nút **`Xuất Excel bảng điểm (.xlsx)`**.
* **Dashboard Tổng quan (GV):** Thẻ thống kê sĩ số/đề thi/điểm TB + thẻ **Dung lượng Supabase Storage** (tính tổng dung lượng `essay_images` so với 1 GB miễn phí + nút **`Dọn ảnh Tự luận đã chấm`** theo mốc 30/60 ngày hoặc tất cả bài đã chấm, xóa file thật trên Storage nhưng giữ nguyên điểm và nhận xét).