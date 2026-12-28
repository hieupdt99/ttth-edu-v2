-- =============================================================================
-- TTTH Education Portal v2 — Migration 005: Proctoring Limit & Answer Visibility
-- =============================================================================

-- 1. Add max_tab_switches, answer_visibility_mode, answer_visibility_after_attempts to mock_exams
alter table public.mock_exams
  add column if not exists max_tab_switches integer null,
  add column if not exists answer_visibility_mode text not null default 'after_close',
  add column if not exists answer_visibility_after_attempts integer null;

alter table public.mock_exams
  drop constraint if exists mock_exams_max_tab_switches_check,
  add constraint mock_exams_max_tab_switches_check
    check (max_tab_switches is null or max_tab_switches >= 0);

alter table public.mock_exams
  drop constraint if exists mock_exams_answer_visibility_mode_check,
  add constraint mock_exams_answer_visibility_mode_check
    check (answer_visibility_mode in ('after_close', 'after_submit', 'after_n_attempts'));

alter table public.mock_exams
  drop constraint if exists mock_exams_answer_visibility_after_attempts_check,
  add constraint mock_exams_answer_visibility_after_attempts_check
    check (answer_visibility_after_attempts is null or answer_visibility_after_attempts >= 1);

alter table public.mock_exams
  drop constraint if exists mock_exams_answer_visibility_attempts_check,
  add constraint mock_exams_answer_visibility_attempts_check
    check (
      answer_visibility_mode <> 'after_n_attempts'
      or (answer_visibility_after_attempts is not null and answer_visibility_after_attempts >= 1)
    );

-- 2. Add auto_submit_reason to exam_submissions to record why an attempt was auto-submitted
alter table public.exam_submissions
  add column if not exists auto_submit_reason text null;

alter table public.exam_submissions
  drop constraint if exists exam_submissions_auto_submit_reason_check,
  add constraint exam_submissions_auto_submit_reason_check
    check (auto_submit_reason is null or auto_submit_reason in ('time_up', 'tab_switch_limit'));

notify pgrst, 'reload schema';
