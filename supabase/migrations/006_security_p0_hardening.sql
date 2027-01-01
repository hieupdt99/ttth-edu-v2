-- =============================================================================
-- TTTH Education Portal v2 — Migration 006: P0 Storage RLS Hardening
-- Chặn liệt kê công khai (Storage list API) đối với bucket `exam-assets`.
-- Bucket `exam-assets` đặt `public = true` nên URL ảnh trực tiếp
-- (/storage/v1/object/public/exam-assets/...) vẫn hiển thị bình thường
-- mà không cần policy SELECT công khai trên `storage.objects`.
-- =============================================================================

drop policy if exists exam_assets_public_read on storage.objects;

drop policy if exists exam_assets_teacher_select on storage.objects;
create policy exam_assets_teacher_select on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'exam-assets'
    and (select private.is_teacher())
  );
