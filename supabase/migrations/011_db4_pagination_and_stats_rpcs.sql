-- =============================================================================
-- TTTH Education Portal v2 — Migration 011: DB-4 Pagination & Stats RPCs
-- =============================================================================
-- Phạm vi (KHÔNG sửa 001–010, KHÔNG chạm RPC/index/policy/grant của DB-1..DB-3):
--   1. P0 #1: RPC `public.get_exam_list_aggregates(p_exam_ids uuid[])`
--      - Tổng hợp `question_counts` (total, mcq, true_false, short_answer, essay,
--        total_points) và `submission_counts` (total, pending_essay, graded,
--        avg_score, warning_count) trực tiếp trên SQL cho đúng tập `exam_id`
--        của trang hiện tại.
--   2. P0 #1: RPC `public.get_exam_status_counts()`
--      - Trả bộ đếm tổng số đề theo từng trạng thái (`draft`, `published`,
--        `closed`, `total`) để hiển thị badge tab chính xác khi phân trang.
--   3. P0 #2: RPC `public.get_submission_essay_meta(p_submission_ids uuid[], p_exam_ids uuid[])`
--      - Tổng hợp `essay_image_count` (`GROUP BY submission_id`) và cờ `has_essay`
--        chỉ cho đúng danh sách `submission_id` và `exam_id` của trang bài nộp
--        đang trả về, tận dụng index từ migration 008.
--   4. P1 #4: RPC `public.get_active_exam_sessions(p_exam_id uuid, p_now timestamptz, p_grace_seconds integer)`
--      - Tối ưu nhánh polling 30s (`mode=active`): dùng partial index trên
--        `exam_attempt_sessions` (`submitted_at IS NULL`) kết hợp anti-join
--        `NOT EXISTS` trên `exam_submissions(exam_id, student_id, attempt_number)`
--        để không kéo toàn bộ bài nộp của đề và tránh cắt ngầm 1.000 dòng.
--
-- Bảo mật RPC:
--   - Tất cả RPC đặt rõ `SET search_path = public, pg_temp`.
--   - Thu hồi toàn bộ quyền từ PUBLIC, anon, authenticated; CHỈ cấp cho `service_role`.
--   - Kết thúc bằng `NOTIFY pgrst, 'reload schema';`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. P0 #1: Tổng hợp câu hỏi & bài nộp cho tập exam_id của trang hiện tại
-- -----------------------------------------------------------------------------
create or replace function public.get_exam_list_aggregates(
  p_exam_ids uuid[]
)
returns table (
  exam_id uuid,
  q_total integer,
  q_mcq integer,
  q_true_false integer,
  q_short_answer integer,
  q_essay integer,
  total_points numeric,
  sub_total integer,
  sub_pending_essay integer,
  sub_graded integer,
  avg_score numeric,
  warning_count integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with target_exams as (
    select distinct id as exam_id
    from unnest(coalesce(p_exam_ids, '{}'::uuid[])) as t(id)
  ),
  q_agg as (
    select
      q.exam_id,
      count(*)::integer as q_total,
      count(*) filter (where q.part_type = 'mcq')::integer as q_mcq,
      count(*) filter (where q.part_type = 'true_false')::integer as q_true_false,
      count(*) filter (where q.part_type = 'short_answer')::integer as q_short_answer,
      count(*) filter (where q.part_type = 'essay')::integer as q_essay,
      round(coalesce(sum(q.max_points), 0), 2)::numeric as total_points
    from public.exam_questions q
    where q.exam_id = any(coalesce(p_exam_ids, '{}'::uuid[]))
    group by q.exam_id
  ),
  s_agg as (
    select
      s.exam_id,
      count(*)::integer as sub_total,
      count(*) filter (where s.status = 'pending_essay')::integer as sub_pending_essay,
      count(*) filter (where s.status = 'graded')::integer as sub_graded,
      case
        when count(*) filter (where s.status = 'graded') > 0
          then round(
            avg(coalesce(s.total_score, 0)) filter (where s.status = 'graded'),
            2
          )::numeric
        else null::numeric
      end as avg_score,
      count(*) filter (where coalesce(s.tab_switch_count, 0) > 0)::integer as warning_count
    from public.exam_submissions s
    where s.exam_id = any(coalesce(p_exam_ids, '{}'::uuid[]))
    group by s.exam_id
  )
  select
    te.exam_id,
    coalesce(qa.q_total, 0)::integer as q_total,
    coalesce(qa.q_mcq, 0)::integer as q_mcq,
    coalesce(qa.q_true_false, 0)::integer as q_true_false,
    coalesce(qa.q_short_answer, 0)::integer as q_short_answer,
    coalesce(qa.q_essay, 0)::integer as q_essay,
    coalesce(qa.total_points, 0)::numeric as total_points,
    coalesce(sa.sub_total, 0)::integer as sub_total,
    coalesce(sa.sub_pending_essay, 0)::integer as sub_pending_essay,
    coalesce(sa.sub_graded, 0)::integer as sub_graded,
    sa.avg_score,
    coalesce(sa.warning_count, 0)::integer as warning_count
  from target_exams te
  left join q_agg qa on qa.exam_id = te.exam_id
  left join s_agg sa on sa.exam_id = te.exam_id;
$$;

revoke all on function public.get_exam_list_aggregates(uuid[])
  from public, anon, authenticated;
grant execute on function public.get_exam_list_aggregates(uuid[])
  to service_role;

-- -----------------------------------------------------------------------------
-- 2. P0 #1: Đếm tổng số đề theo trạng thái cho badge các tab
-- -----------------------------------------------------------------------------
create or replace function public.get_exam_status_counts()
returns table (
  draft_count integer,
  published_count integer,
  closed_count integer,
  total_count integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    count(*) filter (where status = 'draft')::integer as draft_count,
    count(*) filter (where status = 'published')::integer as published_count,
    count(*) filter (where status = 'closed')::integer as closed_count,
    count(*)::integer as total_count
  from public.mock_exams;
$$;

revoke all on function public.get_exam_status_counts()
  from public, anon, authenticated;
grant execute on function public.get_exam_status_counts()
  to service_role;

-- -----------------------------------------------------------------------------
-- 3. P0 #2: Tổng hợp essay_image_count & has_essay cho đúng trang bài nộp
-- -----------------------------------------------------------------------------
create or replace function public.get_submission_essay_meta(
  p_submission_ids uuid[],
  p_exam_ids uuid[]
)
returns table (
  submission_id uuid,
  essay_image_count integer,
  has_essay boolean
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with target_subs as (
    select s.id as submission_id, s.exam_id
    from public.exam_submissions s
    where s.id = any(coalesce(p_submission_ids, '{}'::uuid[]))
  ),
  img_counts as (
    select
      ei.submission_id,
      count(*)::integer as essay_image_count
    from public.essay_images ei
    where ei.submission_id = any(coalesce(p_submission_ids, '{}'::uuid[]))
    group by ei.submission_id
  ),
  essay_exams as (
    select distinct q.exam_id
    from public.exam_questions q
    where q.exam_id = any(coalesce(p_exam_ids, '{}'::uuid[]))
      and q.part_type = 'essay'
  )
  select
    ts.submission_id,
    coalesce(ic.essay_image_count, 0)::integer as essay_image_count,
    (ee.exam_id is not null) as has_essay
  from target_subs ts
  left join img_counts ic on ic.submission_id = ts.submission_id
  left join essay_exams ee on ee.exam_id = ts.exam_id;
$$;

revoke all on function public.get_submission_essay_meta(uuid[], uuid[])
  from public, anon, authenticated;
grant execute on function public.get_submission_essay_meta(uuid[], uuid[])
  to service_role;

-- -----------------------------------------------------------------------------
-- 4. P1 #4: Lấy danh sách phiên đang làm bài (mode=active polling 30s)
-- -----------------------------------------------------------------------------
create or replace function public.get_active_exam_sessions(
  p_exam_id uuid,
  p_now timestamptz default now(),
  p_grace_seconds integer default 120
)
returns table (
  id uuid,
  student_id uuid,
  student_name text,
  username text,
  class_name text,
  attempt_number integer,
  started_at timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    eas.id,
    eas.student_id,
    coalesce(p.full_name, 'Học sinh') as student_name,
    coalesce(p.username, '') as username,
    coalesce(c.name, 'Chưa phân lớp') as class_name,
    eas.attempt_number,
    eas.started_at
  from public.exam_attempt_sessions eas
  join public.mock_exams e on e.id = eas.exam_id
  left join public.profiles p on p.id = eas.student_id
  left join public.classes c on c.id = p.class_id
  where eas.exam_id = p_exam_id
    and eas.submitted_at is null
    and e.status = 'published'
    and (
      e.close_at is null
      or coalesce(p_now, now()) <= e.close_at
        + make_interval(secs => greatest(0, coalesce(p_grace_seconds, 120)))
    )
    and eas.started_at >= coalesce(p_now, now())
      - make_interval(mins => e.duration_minutes)
      - make_interval(secs => greatest(0, coalesce(p_grace_seconds, 120)))
    and not exists (
      select 1
      from public.exam_submissions s
      where s.exam_id = eas.exam_id
        and s.student_id = eas.student_id
        and s.attempt_number = eas.attempt_number
    )
  order by eas.started_at desc;
$$;

revoke all on function public.get_active_exam_sessions(uuid, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.get_active_exam_sessions(uuid, timestamptz, integer)
  to service_role;

notify pgrst, 'reload schema';
