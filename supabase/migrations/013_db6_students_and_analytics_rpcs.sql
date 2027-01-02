-- =============================================================================
-- TTTH Education Portal v2 — Migration 013: DB-6 Students & Analytics RPCs
-- =============================================================================
-- Phạm vi (KHÔNG sửa 001–012, KHÔNG chạm RPC/index/policy/grant của DB-1..DB-5):
--   1. P1 — Đếm sĩ số lớp trực tiếp trên SQL (`GET /api/teacher/classes`):
--      - RPC `public.get_class_student_counts()` trả `(class_id, student_count, locked_count)`
--        với `WHERE role = 'student' GROUP BY class_id` (gồm cả `class_id IS NULL`
--        cho học sinh chưa phân lớp), tận dụng partial index từ migration 008.
--   2. P1 — Phá giới hạn 1.000 dòng cho Phân tích Học sinh (`analytics`):
--      - Index `exam_submissions_student_id_id_idx` phục vụ keyset chunked scan.
--      - RPC `public.get_student_analytics_summary(p_student_id, p_cutoff)` tính KPI
--        và mảng `progress_points` (jsonb) trên toàn bộ lịch sử khớp bộ lọc thời gian.
--      - RPC `public.get_student_submissions_page(p_student_id, p_cutoff, p_page, p_page_size)`
--        phân trang server-side cho bảng lịch sử "Đề thi & Kiểm tra".
--   3. P1 — Phá giới hạn 1.000 dòng cho Thống kê Đề thi nhánh Full Stats (`stats`):
--      - Index `exam_submissions_exam_id_id_idx` phục vụ keyset chunked scan.
--      - RPC `public.get_exam_full_stats_summary(p_exam_id)` tính toàn bộ KPI,
--        trung vị (`percentile_cont(0.5)`), tỷ lệ đạt/giỏi, cảnh báo rời tab và
--        phổ điểm 7 khoảng trực tiếp trên SQL.
--      - RPC `public.get_exam_submission_class_counts(p_exam_id)` đếm bài nộp theo lớp
--        (kèm "Chưa phân lớp") cho bộ lọc dropdown.
--      - RPC `public.get_exam_submissions_page(...)` phân trang + lọc + sắp xếp
--        (gồm sắp xếp theo tên tiếng Việt) cho bảng bài nộp trong trang chi tiết đề.
--
-- Bảo mật RPC:
--   - Tất cả RPC đặt rõ `SET search_path = public, pg_temp`.
--   - Thu hồi toàn bộ quyền từ PUBLIC, anon, authenticated; CHỈ cấp cho `service_role`.
--   - Kết thúc bằng `NOTIFY pgrst, 'reload schema';`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Index nhẹ phục vụ keyset chunked scan không cần sort
-- -----------------------------------------------------------------------------
create index if not exists exam_submissions_exam_id_id_idx
  on public.exam_submissions (exam_id, id);

create index if not exists exam_submissions_student_id_id_idx
  on public.exam_submissions (student_id, id);

-- -----------------------------------------------------------------------------
-- 1. P1: Đếm sĩ số theo lớp (gồm cả học sinh chưa phân lớp & trạng thái khóa)
-- -----------------------------------------------------------------------------
create or replace function public.get_class_student_counts()
returns table (
  class_id uuid,
  student_count integer,
  locked_count integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    p.class_id,
    count(*)::integer as student_count,
    count(*) filter (where p.is_locked)::integer as locked_count
  from public.profiles p
  where p.role = 'student'
  group by p.class_id;
$$;

revoke all on function public.get_class_student_counts()
  from public, anon, authenticated;
grant execute on function public.get_class_student_counts()
  to service_role;

-- -----------------------------------------------------------------------------
-- 2. P1: Tổng hợp KPI & biểu đồ tiến độ cho Phân tích Học sinh (không giới hạn 1.000 dòng)
-- -----------------------------------------------------------------------------
create or replace function public.get_student_analytics_summary(
  p_student_id uuid,
  p_cutoff timestamptz default null
)
returns table (
  total_attempts integer,
  avg_score10 numeric,
  max_score10 numeric,
  min_score10 numeric,
  pass_count integer,
  pass_rate_pct numeric,
  progress_points jsonb
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with filtered_subs as (
    select
      s.id,
      s.exam_id,
      coalesce(e.title, 'Đề thi thử') as exam_title,
      e.scoring_config,
      s.status,
      coalesce(s.total_score, 0::numeric) as total_score,
      s.submitted_at
    from public.exam_submissions s
    left join public.mock_exams e on e.id = s.exam_id
    where s.student_id = p_student_id
      and (p_cutoff is null or s.submitted_at >= p_cutoff)
  ),
  exam_q_sums as (
    select
      q.exam_id,
      round(
        coalesce(sum(greatest(0::numeric, coalesce(q.max_points, 0::numeric))), 0::numeric),
        2
      ) as q_max_points
    from public.exam_questions q
    where q.exam_id in (select distinct fs.exam_id from filtered_subs fs)
    group by q.exam_id
  ),
  scored_base as (
    select
      fs.id,
      fs.exam_id,
      fs.exam_title,
      fs.status,
      fs.total_score,
      fs.submitted_at,
      case
        when coalesce(eqs.q_max_points, 0::numeric) > 0::numeric
          then eqs.q_max_points
        when (fs.scoring_config->>'total_points') ~ '^[0-9]+(\.[0-9]+)?$'
             and (fs.scoring_config->>'total_points')::numeric > 0::numeric
          then round((fs.scoring_config->>'total_points')::numeric, 2)
        else 10::numeric
      end as max_score
    from filtered_subs fs
    left join exam_q_sums eqs on eqs.exam_id = fs.exam_id
  ),
  scored as (
    select
      sb.id,
      sb.exam_id,
      sb.exam_title,
      sb.status,
      sb.total_score,
      sb.max_score,
      sb.submitted_at,
      round(
        greatest(
          0::numeric,
          least(
            10::numeric,
            (sb.total_score / coalesce(nullif(sb.max_score, 0::numeric), 10::numeric)) * 10::numeric
          )
        ),
        2
      ) as score10
    from scored_base sb
  )
  select
    count(*)::integer as total_attempts,
    case
      when count(*) > 0 then round(avg(sc.score10), 2)::numeric
      else null::numeric
    end as avg_score10,
    case
      when count(*) > 0 then max(sc.score10)::numeric
      else null::numeric
    end as max_score10,
    case
      when count(*) > 0 then min(sc.score10)::numeric
      else null::numeric
    end as min_score10,
    count(*) filter (where sc.score10 >= 5::numeric)::integer as pass_count,
    case
      when count(*) > 0
        then round(
          (count(*) filter (where sc.score10 >= 5::numeric))::numeric * 100::numeric / count(*)::numeric,
          1
        )::numeric
      else null::numeric
    end as pass_rate_pct,
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'submissionId', sc.id,
          'examId', sc.exam_id,
          'examTitle', sc.exam_title,
          'submittedAt', sc.submitted_at,
          'score10', sc.score10,
          'rawScore', sc.total_score,
          'maxScore', sc.max_score,
          'status', sc.status
        )
        order by sc.submitted_at asc, sc.id asc
      ),
      '[]'::jsonb
    ) as progress_points
  from scored sc;
$$;

revoke all on function public.get_student_analytics_summary(uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.get_student_analytics_summary(uuid, timestamptz)
  to service_role;

-- -----------------------------------------------------------------------------
-- 3. P1: Phân trang lịch sử làm bài của học sinh (bảng "Đề thi & Kiểm tra")
-- -----------------------------------------------------------------------------
create or replace function public.get_student_submissions_page(
  p_student_id uuid,
  p_cutoff timestamptz default null,
  p_page integer default 1,
  p_page_size integer default 20
)
returns table (
  total_count integer,
  items jsonb
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_page_size integer := greatest(1, least(100, coalesce(p_page_size, 20)));
  v_offset integer := (v_page - 1) * v_page_size;
  v_total integer := 0;
  v_items jsonb := '[]'::jsonb;
begin
  select count(*)::integer
  into v_total
  from public.exam_submissions s
  where s.student_id = p_student_id
    and (p_cutoff is null or s.submitted_at >= p_cutoff);

  with paged as (
    select
      s.id,
      s.exam_id,
      coalesce(e.title, 'Đề thi thử') as exam_title,
      e.grade as exam_grade,
      e.scoring_config,
      s.attempt_number,
      s.status,
      coalesce(s.auto_score, 0::numeric) as auto_score,
      coalesce(s.essay_score, 0::numeric) as essay_score,
      coalesce(s.total_score, 0::numeric) as total_score,
      coalesce(s.tab_switch_count, 0) as tab_switch_count,
      coalesce(s.total_away_seconds, 0) as total_away_seconds,
      s.started_at,
      s.submitted_at,
      s.graded_at,
      row_number() over (order by s.submitted_at desc, s.id desc) as rn
    from public.exam_submissions s
    left join public.mock_exams e on e.id = s.exam_id
    where s.student_id = p_student_id
      and (p_cutoff is null or s.submitted_at >= p_cutoff)
    order by s.submitted_at desc, s.id desc
    limit v_page_size
    offset v_offset
  ),
  page_exam_meta as (
    select
      q.exam_id,
      round(
        coalesce(sum(greatest(0::numeric, coalesce(q.max_points, 0::numeric))), 0::numeric),
        2
      ) as q_max_points,
      bool_or(q.part_type = 'essay') as has_essay
    from public.exam_questions q
    where q.exam_id in (select distinct p.exam_id from paged p)
    group by q.exam_id
  ),
  enriched as (
    select
      p.id,
      p.exam_id,
      p.exam_title,
      p.exam_grade,
      p.attempt_number,
      p.status,
      coalesce(pem.has_essay, false) as has_essay,
      p.auto_score,
      p.essay_score,
      p.total_score,
      case
        when coalesce(pem.q_max_points, 0::numeric) > 0::numeric
          then pem.q_max_points
        when (p.scoring_config->>'total_points') ~ '^[0-9]+(\.[0-9]+)?$'
             and (p.scoring_config->>'total_points')::numeric > 0::numeric
          then round((p.scoring_config->>'total_points')::numeric, 2)
        else 10::numeric
      end as max_score,
      greatest(
        0,
        coalesce(round(extract(epoch from (p.submitted_at - p.started_at))), 0)
      )::integer as duration_seconds,
      p.tab_switch_count,
      p.total_away_seconds,
      p.started_at,
      p.submitted_at,
      p.graded_at,
      p.rn
    from paged p
    left join page_exam_meta pem on pem.exam_id = p.exam_id
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', en.id,
        'exam_id', en.exam_id,
        'exam_title', en.exam_title,
        'exam_grade', en.exam_grade,
        'attempt_number', en.attempt_number,
        'status', en.status,
        'has_essay', en.has_essay,
        'auto_score', en.auto_score,
        'essay_score', en.essay_score,
        'total_score', en.total_score,
        'max_score', en.max_score,
        'score10', round(
          greatest(
            0::numeric,
            least(
              10::numeric,
              (en.total_score / coalesce(nullif(en.max_score, 0::numeric), 10::numeric)) * 10::numeric
            )
          ),
          2
        ),
        'duration_seconds', en.duration_seconds,
        'tab_switch_count', en.tab_switch_count,
        'total_away_seconds', en.total_away_seconds,
        'started_at', en.started_at,
        'submitted_at', en.submitted_at,
        'graded_at', en.graded_at
      )
      order by en.rn asc
    ),
    '[]'::jsonb
  )
  into v_items
  from enriched en;

  return query select v_total, v_items;
end;
$$;

revoke all on function public.get_student_submissions_page(uuid, timestamptz, integer, integer)
  from public, anon, authenticated;
grant execute on function public.get_student_submissions_page(uuid, timestamptz, integer, integer)
  to service_role;

-- -----------------------------------------------------------------------------
-- 4. P1: Tổng hợp KPI, trung vị & phổ điểm 7 khoảng cho Thống kê Đề thi (Full Stats)
--    Lưu ý: Khớp 100% logic hiện hành của stats/route.ts — tính trung bình, trung vị,
--    tỷ lệ đạt/giỏi và phổ điểm trên toàn bộ bài nộp của đề (cả graded & pending_essay),
--    đồng thời tách riêng graded_count và pending_count.
-- -----------------------------------------------------------------------------
create or replace function public.get_exam_full_stats_summary(
  p_exam_id uuid
)
returns table (
  exam_max_points numeric,
  total_submissions integer,
  unique_students integer,
  graded_count integer,
  pending_count integer,
  proctoring_warning_count integer,
  avg_score numeric,
  min_score numeric,
  max_score numeric,
  median_score numeric,
  pass_count integer,
  pass_rate_pct numeric,
  good_count integer,
  good_rate_pct numeric,
  bucket_0_2 integer,
  bucket_2_4 integer,
  bucket_4_5 integer,
  bucket_5_6_5 integer,
  bucket_6_5_8 integer,
  bucket_8_9 integer,
  bucket_9_10 integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with exam_max as (
    select coalesce(
      (
        select
          case
            when coalesce(q_sum, 0::numeric) > 0::numeric
              then round(q_sum, 2)
            when (e.scoring_config->>'total_points') ~ '^[0-9]+(\.[0-9]+)?$'
                 and (e.scoring_config->>'total_points')::numeric > 0::numeric
              then round((e.scoring_config->>'total_points')::numeric, 2)
            else 10::numeric
          end
        from public.mock_exams e
        left join (
          select
            q.exam_id,
            sum(greatest(0::numeric, coalesce(q.max_points, 0::numeric))) as q_sum
          from public.exam_questions q
          where q.exam_id = p_exam_id
          group by q.exam_id
        ) qs on qs.exam_id = e.id
        where e.id = p_exam_id
      ),
      10::numeric
    ) as max_pts
  ),
  scored as (
    select
      s.student_id,
      s.status,
      coalesce(s.tab_switch_count, 0) as tab_switch_count,
      round(
        greatest(
          0::numeric,
          least(
            10::numeric,
            (
              coalesce(s.total_score, 0::numeric)
              / coalesce(nullif(em.max_pts, 0::numeric), 10::numeric)
            ) * 10::numeric
          )
        ),
        2
      ) as score10
    from public.exam_submissions s
    cross join exam_max em
    where s.exam_id = p_exam_id
  )
  select
    (select max_pts from exam_max) as exam_max_points,
    count(*)::integer as total_submissions,
    count(distinct sc.student_id)::integer as unique_students,
    count(*) filter (where sc.status = 'graded')::integer as graded_count,
    count(*) filter (where sc.status = 'pending_essay')::integer as pending_count,
    count(*) filter (where sc.tab_switch_count > 0)::integer as proctoring_warning_count,
    case
      when count(*) > 0 then round(avg(sc.score10), 2)::numeric
      else null::numeric
    end as avg_score,
    case
      when count(*) > 0 then min(sc.score10)::numeric
      else null::numeric
    end as min_score,
    case
      when count(*) > 0 then max(sc.score10)::numeric
      else null::numeric
    end as max_score,
    case
      when count(*) > 0
        then round(
          (percentile_cont(0.5) within group (order by sc.score10))::numeric,
          2
        )::numeric
      else null::numeric
    end as median_score,
    count(*) filter (where sc.score10 >= 5::numeric)::integer as pass_count,
    case
      when count(*) > 0
        then round(
          (count(*) filter (where sc.score10 >= 5::numeric))::numeric * 100::numeric / count(*)::numeric,
          1
        )::numeric
      else 0::numeric
    end as pass_rate_pct,
    count(*) filter (where sc.score10 >= 8::numeric)::integer as good_count,
    case
      when count(*) > 0
        then round(
          (count(*) filter (where sc.score10 >= 8::numeric))::numeric * 100::numeric / count(*)::numeric,
          1
        )::numeric
      else 0::numeric
    end as good_rate_pct,
    count(*) filter (where sc.score10 >= 0::numeric and sc.score10 < 2::numeric)::integer as bucket_0_2,
    count(*) filter (where sc.score10 >= 2::numeric and sc.score10 < 4::numeric)::integer as bucket_2_4,
    count(*) filter (where sc.score10 >= 4::numeric and sc.score10 < 5::numeric)::integer as bucket_4_5,
    count(*) filter (where sc.score10 >= 5::numeric and sc.score10 < 6.5::numeric)::integer as bucket_5_6_5,
    count(*) filter (where sc.score10 >= 6.5::numeric and sc.score10 < 8::numeric)::integer as bucket_6_5_8,
    count(*) filter (where sc.score10 >= 8::numeric and sc.score10 < 9::numeric)::integer as bucket_8_9,
    count(*) filter (where sc.score10 >= 9::numeric and sc.score10 <= 10::numeric)::integer as bucket_9_10
  from scored sc;
$$;

revoke all on function public.get_exam_full_stats_summary(uuid)
  from public, anon, authenticated;
grant execute on function public.get_exam_full_stats_summary(uuid)
  to service_role;

-- -----------------------------------------------------------------------------
-- 5. P1: Đếm số bài nộp theo từng lớp của 1 đề thi (cho bộ lọc lớp trong ExamDetailClient)
-- -----------------------------------------------------------------------------
create or replace function public.get_exam_submission_class_counts(
  p_exam_id uuid
)
returns table (
  class_id uuid,
  class_name text,
  submission_count integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    p.class_id,
    coalesce(c.name, 'Chưa phân lớp') as class_name,
    count(*)::integer as submission_count
  from public.exam_submissions s
  left join public.profiles p on p.id = s.student_id
  left join public.classes c on c.id = p.class_id
  where s.exam_id = p_exam_id
  group by p.class_id, coalesce(c.name, 'Chưa phân lớp')
  order by (p.class_id is null) asc, coalesce(c.name, 'Chưa phân lớp') asc;
$$;

revoke all on function public.get_exam_submission_class_counts(uuid)
  from public, anon, authenticated;
grant execute on function public.get_exam_submission_class_counts(uuid)
  to service_role;

-- -----------------------------------------------------------------------------
-- 6. P1: Phân trang, lọc & sắp xếp bảng bài nộp trong trang Chi tiết Đề thi
-- -----------------------------------------------------------------------------
create or replace function public.get_exam_submissions_page(
  p_exam_id uuid,
  p_only_pending boolean default false,
  p_class_filter text default 'all',
  p_search text default '',
  p_sort text default 'student_name',
  p_page integer default 1,
  p_page_size integer default 30
)
returns table (
  total_count integer,
  items jsonb
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_page_size integer := greatest(1, least(100, coalesce(p_page_size, 30)));
  v_offset integer := (v_page - 1) * v_page_size;
  v_class_filter text := trim(coalesce(p_class_filter, 'all'));
  v_filter_none boolean := (v_class_filter = 'none');
  v_filter_class_id uuid := null;
  v_search_clean text := trim(coalesce(p_search, ''));
  v_search_pattern text := null;
  v_sort text := case
    when p_sort in ('student_name', 'score_desc', 'score_asc', 'newest') then p_sort
    else 'student_name'
  end;
  v_max_points numeric := 10::numeric;
  v_total integer := 0;
  v_items jsonb := '[]'::jsonb;
begin
  if not v_filter_none and v_class_filter <> '' and v_class_filter <> 'all' then
    if v_class_filter ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_filter_class_id := v_class_filter::uuid;
    else
      -- Mã lớp không hợp lệ -> trả tập rỗng an toàn
      return query select 0::integer, '[]'::jsonb;
      return;
    end if;
  end if;

  if length(v_search_clean) > 0 then
    v_search_pattern := '%' || replace(
      replace(
        replace(v_search_clean, '\', '\\'),
        '%', '\%'
      ),
      '_', '\_'
    ) || '%';
  end if;

  select coalesce(
    (
      select
        case
          when coalesce(qs.q_sum, 0::numeric) > 0::numeric
            then round(qs.q_sum, 2)
          when (e.scoring_config->>'total_points') ~ '^[0-9]+(\.[0-9]+)?$'
               and (e.scoring_config->>'total_points')::numeric > 0::numeric
            then round((e.scoring_config->>'total_points')::numeric, 2)
          else 10::numeric
        end
      from public.mock_exams e
      left join (
        select
          q.exam_id,
          sum(greatest(0::numeric, coalesce(q.max_points, 0::numeric))) as q_sum
        from public.exam_questions q
        where q.exam_id = p_exam_id
        group by q.exam_id
      ) qs on qs.exam_id = e.id
      where e.id = p_exam_id
    ),
    10::numeric
  )
  into v_max_points;

  select count(*)::integer
  into v_total
  from public.exam_submissions s
  left join public.profiles p on p.id = s.student_id
  left join public.classes c on c.id = p.class_id
  where s.exam_id = p_exam_id
    and (not coalesce(p_only_pending, false) or s.status = 'pending_essay')
    and (
      (not v_filter_none and v_filter_class_id is null)
      or (v_filter_none and p.class_id is null)
      or (v_filter_class_id is not null and p.class_id = v_filter_class_id)
    )
    and (
      v_search_pattern is null
      or coalesce(p.full_name, 'Học sinh') ilike v_search_pattern escape '\'
      or coalesce(p.username, '') ilike v_search_pattern escape '\'
      or coalesce(c.name, 'Chưa phân lớp') ilike v_search_pattern escape '\'
    );

  if v_total = 0 then
    return query select 0::integer, '[]'::jsonb;
    return;
  end if;

  with base as (
    select
      s.id,
      s.student_id,
      coalesce(p.full_name, 'Học sinh') as student_name,
      coalesce(p.username, '') as username,
      p.class_id,
      coalesce(c.name, 'Chưa phân lớp') as class_name,
      s.attempt_number,
      s.status,
      coalesce(s.auto_score, 0::numeric) as auto_score,
      coalesce(s.essay_score, 0::numeric) as essay_score,
      coalesce(s.total_score, 0::numeric) as total_score,
      round(
        greatest(
          0::numeric,
          least(
            10::numeric,
            (
              coalesce(s.total_score, 0::numeric)
              / coalesce(nullif(v_max_points, 0::numeric), 10::numeric)
            ) * 10::numeric
          )
        ),
        2
      ) as score10,
      greatest(
        0,
        coalesce(round(extract(epoch from (s.submitted_at - s.started_at))), 0)
      )::integer as duration_seconds,
      coalesce(s.tab_switch_count, 0) as tab_switch_count,
      coalesce(s.total_away_seconds, 0) as total_away_seconds,
      s.started_at,
      s.submitted_at,
      s.graded_at
    from public.exam_submissions s
    left join public.profiles p on p.id = s.student_id
    left join public.classes c on c.id = p.class_id
    where s.exam_id = p_exam_id
      and (not coalesce(p_only_pending, false) or s.status = 'pending_essay')
      and (
        (not v_filter_none and v_filter_class_id is null)
        or (v_filter_none and p.class_id is null)
        or (v_filter_class_id is not null and p.class_id = v_filter_class_id)
      )
      and (
        v_search_pattern is null
        or coalesce(p.full_name, 'Học sinh') ilike v_search_pattern escape '\'
        or coalesce(p.username, '') ilike v_search_pattern escape '\'
        or coalesce(c.name, 'Chưa phân lớp') ilike v_search_pattern escape '\'
      )
  ),
  ordered as (
    select
      b.*,
      row_number() over (
        order by
          case when v_sort = 'score_desc' then b.score10 end desc nulls last,
          case when v_sort = 'score_desc' then b.total_score end desc nulls last,
          case when v_sort = 'score_asc' then b.score10 end asc nulls last,
          case when v_sort = 'score_asc' then b.total_score end asc nulls last,
          case
            when v_sort = 'student_name'
              then lower(regexp_replace(trim(coalesce(b.student_name, '')), '^.*\s+', ''))
          end asc nulls last,
          case
            when v_sort = 'student_name'
              then lower(trim(coalesce(b.student_name, '')))
          end asc nulls last,
          b.submitted_at desc,
          b.id desc
      ) as rn
    from base b
  ),
  paged as (
    select *
    from ordered
    order by rn asc
    limit v_page_size
    offset v_offset
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', pg.id,
        'student_id', pg.student_id,
        'student_name', pg.student_name,
        'username', pg.username,
        'class_id', pg.class_id,
        'class_name', pg.class_name,
        'attempt_number', pg.attempt_number,
        'status', pg.status,
        'auto_score', pg.auto_score,
        'essay_score', pg.essay_score,
        'total_score', pg.total_score,
        'score10', pg.score10,
        'duration_seconds', pg.duration_seconds,
        'tab_switch_count', pg.tab_switch_count,
        'total_away_seconds', pg.total_away_seconds,
        'started_at', pg.started_at,
        'submitted_at', pg.submitted_at,
        'graded_at', pg.graded_at
      )
      order by pg.rn asc
    ),
    '[]'::jsonb
  )
  into v_items
  from paged pg;

  return query select v_total, v_items;
end;
$$;

revoke all on function public.get_exam_submissions_page(uuid, boolean, text, text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.get_exam_submissions_page(uuid, boolean, text, text, text, integer, integer)
  to service_role;

notify pgrst, 'reload schema';
