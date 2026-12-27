-- =============================================================================
-- TTTH Education Portal v2 — Migration 002: Explicit Table Grants (Least-Privilege)
-- Khắc phục lỗi 42501 "permission denied for table profiles" trên các project
-- Supabase mới tắt cấp quyền mặc định Data API.
-- =============================================================================

grant usage on schema public to authenticated, service_role;

-- Cấp quyền CRUD ở mức bảng cho authenticated & service_role;
-- truy cập dòng vẫn được bảo vệ chặt chẽ bởi RLS trên cả 6 bảng.
grant select, insert, update, delete on table
  public.classes,
  public.profiles,
  public.mock_exams,
  public.exam_questions,
  public.exam_submissions,
  public.essay_images
to authenticated, service_role;

-- Đảm bảo anon không có quyền truy cập trực tiếp vào 6 bảng nội bộ.
revoke all on table
  public.classes,
  public.profiles,
  public.mock_exams,
  public.exam_questions,
  public.exam_submissions,
  public.essay_images
from anon;

grant usage, select on all sequences in schema public to authenticated, service_role;

alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated, service_role;

alter default privileges in schema public
  grant usage, select on sequences to authenticated, service_role;

notify pgrst, 'reload schema';
