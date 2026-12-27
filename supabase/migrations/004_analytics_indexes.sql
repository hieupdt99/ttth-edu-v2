-- =============================================================================
-- TTTH Education Portal v2 — Migration 004: Analytics & Active Session Indexes
-- =============================================================================

-- Covering index for FK exam_attempt_sessions_student_id_fkey (resolves advisor lint)
create index if not exists exam_attempt_sessions_student_id_idx
  on public.exam_attempt_sessions (student_id);

-- Fast lookup for active ("Đang làm bài") sessions per exam
create index if not exists exam_attempt_sessions_active_exam_idx
  on public.exam_attempt_sessions (exam_id, started_at desc)
  where submitted_at is null;

-- Fast chronological lookup for student progress & time-range analytics
create index if not exists exam_submissions_student_submitted_idx
  on public.exam_submissions (student_id, submitted_at desc);
