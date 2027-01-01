-- =============================================================================
-- TTTH Education Portal v2 — Migration 008: DB-1 Indexes & Column-Level Grants
-- =============================================================================
-- Phạm vi:
--   1. P0 #7: Đảm bảo UNIQUE INDEX trên public.essay_images (storage_path)
--             (idempotent — an toàn dù migration 007 đã chạy hay chưa).
--   2. P1 #12: Thêm bộ Composite & Partial Index theo WHERE/ORDER BY thực tế,
--              sau đó xóa đúng 4 single-column index dư thừa (không chạm vào
--              bất kỳ PK/FK/UNIQUE constraint nào).
--   3. P0 #6: Thu hồi quyền SELECT mức bảng của role `authenticated` trên
--             `exam_submissions` và `mock_exams`, chỉ cấp quyền SELECT từng cột
--             an toàn để ngăn đọc trực tiếp `essay_grades`, `focus_logs`,
--             `client_submission_key`, `source_filename`, `created_by` qua Data API.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. P0 #7: UNIQUE INDEX trên essay_images (storage_path)
-- -----------------------------------------------------------------------------
create unique index if not exists essay_images_storage_path_uidx
  on public.essay_images (storage_path);

-- -----------------------------------------------------------------------------
-- 2. P1 #12: Composite & Partial Indexes theo truy vấn thực tế
-- -----------------------------------------------------------------------------

-- 2.1. essay_images: lọc theo submission_id + sắp xếp order_index
create index if not exists essay_images_submission_order_idx
  on public.essay_images (submission_id, order_index);

-- 2.2. exam_submissions: danh sách phân trang, lọc theo đề / trạng thái & dọn ảnh
create index if not exists exam_submissions_submitted_id_idx
  on public.exam_submissions (submitted_at desc, id desc);

create index if not exists exam_submissions_exam_submitted_idx
  on public.exam_submissions (exam_id, submitted_at desc);

create index if not exists exam_submissions_status_submitted_idx
  on public.exam_submissions (status, submitted_at desc);

create index if not exists exam_submissions_exam_status_submitted_idx
  on public.exam_submissions (exam_id, status, submitted_at desc);

create index if not exists exam_submissions_uncleaned_graded_idx
  on public.exam_submissions (graded_at, submitted_at)
  where status = 'graded' and essay_images_cleaned = false;

-- 2.3. profiles: lọc & sắp xếp danh sách học sinh (partial index role = 'student')
create index if not exists profiles_students_created_idx
  on public.profiles (created_at desc, id desc)
  where role = 'student';

create index if not exists profiles_students_class_created_idx
  on public.profiles (class_id, created_at desc)
  where role = 'student';

create index if not exists profiles_students_locked_created_idx
  on public.profiles (is_locked, created_at desc)
  where role = 'student';

-- 2.4. mock_exams: danh sách GV theo trạng thái & danh sách HS theo khối đã xuất bản
create index if not exists mock_exams_status_created_idx
  on public.mock_exams (status, created_at desc);

create index if not exists mock_exams_published_grade_idx
  on public.mock_exams (grade, published_at desc)
  where status = 'published';

-- 2.5. exam_questions: lọc nhanh đề có câu tự luận
create index if not exists exam_questions_essay_exam_idx
  on public.exam_questions (exam_id)
  where part_type = 'essay';

-- 2.6. classes: sắp xếp theo khối và tên lớp
create index if not exists classes_grade_name_idx
  on public.classes (grade, name);

-- -----------------------------------------------------------------------------
-- 3. P1 #12: Xóa đúng 4 single-column index dư thừa (tạo index phủ ở trên trước)
--    Lưu ý: KHÔNG xóa profiles_username_key (constraint đang phục vụ .eq/.in)
--           và KHÔNG xóa exam_attempt_sessions_lookup_idx (dùng trong RLS 007).
-- -----------------------------------------------------------------------------
drop index if exists public.exam_submissions_student_id_idx;
drop index if exists public.exam_submissions_exam_id_idx;
drop index if exists public.exam_submissions_status_idx;
drop index if exists public.essay_images_submission_id_idx;

-- -----------------------------------------------------------------------------
-- 4. P0 #6: Column-level SELECT Grants cho role `authenticated`
--    (service_role vẫn giữ toàn quyền đọc/ghi qua API server)
-- -----------------------------------------------------------------------------

-- 4.1. public.exam_submissions: ẩn essay_grades, focus_logs, client_submission_key
revoke select on table public.exam_submissions from authenticated;

grant select (
  id,
  exam_id,
  student_id,
  attempt_number,
  status,
  answers,
  auto_score,
  essay_score,
  total_score,
  tab_switch_count,
  total_away_seconds,
  auto_submit_reason,
  essay_images_cleaned,
  started_at,
  submitted_at,
  graded_at
) on public.exam_submissions to authenticated;

-- 4.2. public.mock_exams: ẩn source_filename, created_by
revoke select on table public.mock_exams from authenticated;

grant select (
  id,
  title,
  grade,
  duration_minutes,
  status,
  max_attempts,
  open_at,
  close_at,
  enable_proctoring,
  max_tab_switches,
  answer_visibility_mode,
  answer_visibility_after_attempts,
  scoring_config,
  published_at,
  created_at,
  updated_at
) on public.mock_exams to authenticated;

notify pgrst, 'reload schema';
