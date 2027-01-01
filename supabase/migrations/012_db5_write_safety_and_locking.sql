-- =============================================================================
-- TTTH Education Portal v2 — Migration 012: DB-5 Write Safety & Optimistic Locking
-- =============================================================================
-- Phạm vi (KHÔNG sửa 001–011, KHÔNG chạm RPC/index/policy/grant của DB-1..DB-4):
--   1. P1 — Chống tạo trùng đề & tạo đề nguyên tử:
--      - Thêm cột `client_request_key text` + partial unique index
--        (`WHERE client_request_key IS NOT NULL`) trên `public.mock_exams`.
--      - Tạo RPC `public.create_exam_with_questions_atomic` thực hiện kiểm tra
--        idempotency (có `pg_advisory_xact_lock`), INSERT `mock_exams` và
--        INSERT `exam_questions` trong cùng 1 transaction nguyên tử.
--   2. P1 — Tối ưu nhập học sinh hàng loạt & chống double-submit:
--      - Thêm index `profiles_username_lower_pattern_idx` (`text_pattern_ops`)
--        hỗ trợ tìm prefix hiệu quả.
--      - Thêm bảng nội bộ `public.bulk_import_requests` (RLS bật, chỉ `service_role`)
--        và RPC `public.claim_bulk_import_request` chống gửi đúp an toàn trên Serverless.
--      - Tạo RPC `public.find_existing_usernames_by_prefixes` trả `text[]`
--        (tránh cắt 1.000 dòng PostgREST và loại bỏ lỗi 414 URI Too Long).
--      - Tạo RPC `public.find_existing_student_name_class_matches` hỗ trợ cảnh báo
--        trùng `(full_name, class_id)` trong lớp.
--   3. P1 — Optimistic Locking cho chấm tự luận:
--      - Thêm cột `updated_at timestamptz not null default now()` trên
--        `public.exam_submissions`, backfill bản ghi cũ, gắn trigger
--        `private.set_updated_at()`, và bổ sung `GRANT SELECT (updated_at)` cho
--        `authenticated` (giữ nguyên ẩn các cột nhạy cảm từ migration 008).
--   4. P2 — Dọn policy chết `exam_attempt_sessions_teacher_all` trên
--      `public.exam_attempt_sessions` (bảng đã REVOKE ALL từ `authenticated` ở 003).
--
-- Bảo mật RPC:
--   - Tất cả RPC đặt rõ `SET search_path = public, pg_temp`.
--   - Thu hồi toàn bộ quyền từ PUBLIC, anon, authenticated; CHỈ cấp cho `service_role`.
--   - Kết thúc bằng `NOTIFY pgrst, 'reload schema';`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. P1: Chống tạo trùng đề thi & RPC tạo đề + câu hỏi nguyên tử
-- -----------------------------------------------------------------------------
alter table public.mock_exams
  add column if not exists client_request_key text;

create unique index if not exists mock_exams_client_request_key_uidx
  on public.mock_exams (client_request_key)
  where client_request_key is not null;

create or replace function public.create_exam_with_questions_atomic(
  p_exam jsonb,
  p_questions jsonb default '[]'::jsonb,
  p_client_request_key text default null
)
returns table (
  id uuid,
  title text,
  status text,
  grade smallint,
  created_at timestamptz,
  deduplicated boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_key text := nullif(trim(coalesce(p_client_request_key, '')), '');
  v_existing record;
  v_inserted record;
  v_title text;
  v_source_filename text;
  v_grade smallint;
  v_duration_minutes integer;
  v_status text;
  v_max_attempts integer;
  v_open_at timestamptz;
  v_close_at timestamptz;
  v_enable_proctoring boolean;
  v_max_tab_switches integer;
  v_visibility_mode text;
  v_after_attempts integer;
  v_scoring_config jsonb;
  v_created_by uuid;
  v_published_at timestamptz;
  v_questions jsonb := coalesce(p_questions, '[]'::jsonb);
begin
  -- 1. Kiểm tra idempotency nhanh trước khi lấy khóa
  if v_key is not null then
    select e.id, e.title, e.status, e.grade, e.created_at
    into v_existing
    from public.mock_exams e
    where e.client_request_key = v_key;

    if found then
      return query
        select v_existing.id, v_existing.title, v_existing.status, v_existing.grade, v_existing.created_at, true;
      return;
    end if;

    -- Khóa tuần tự theo client_request_key để chống race condition giữa 2 request song song
    perform pg_advisory_xact_lock(
      hashtextextended('create_exam:' || v_key, 0)
    );

    -- Kiểm tra lại sau khi lấy khóa
    select e.id, e.title, e.status, e.grade, e.created_at
    into v_existing
    from public.mock_exams e
    where e.client_request_key = v_key;

    if found then
      return query
        select v_existing.id, v_existing.title, v_existing.status, v_existing.grade, v_existing.created_at, true;
      return;
    end if;
  end if;

  -- 2. Validate cấu trúc payload đầu vào
  if p_exam is null or jsonb_typeof(p_exam) <> 'object' then
    raise exception 'INVALID_EXAM_PAYLOAD' using errcode = 'P0020';
  end if;

  if jsonb_typeof(v_questions) <> 'array' then
    raise exception 'INVALID_QUESTIONS_PAYLOAD' using errcode = 'P0017';
  end if;

  v_title := trim(coalesce(p_exam->>'title', ''));
  if length(v_title) < 1 or length(v_title) > 200 then
    raise exception 'INVALID_EXAM_TITLE' using errcode = 'P0020';
  end if;

  v_source_filename := nullif(trim(coalesce(p_exam->>'source_filename', '')), '');
  v_grade := (p_exam->>'grade')::smallint;
  v_duration_minutes := coalesce((p_exam->>'duration_minutes')::integer, 90);
  v_status := case
    when p_exam->>'status' in ('draft', 'published', 'closed') then p_exam->>'status'
    else 'draft'
  end;
  v_max_attempts := nullif(trim(coalesce(p_exam->>'max_attempts', '')), '')::integer;
  v_open_at := nullif(trim(coalesce(p_exam->>'open_at', '')), '')::timestamptz;
  v_close_at := nullif(trim(coalesce(p_exam->>'close_at', '')), '')::timestamptz;

  if v_open_at is not null and v_close_at is not null and v_close_at <= v_open_at then
    raise exception 'INVALID_EXAM_SCHEDULE' using errcode = 'P0015';
  end if;

  v_enable_proctoring := coalesce((p_exam->>'enable_proctoring')::boolean, false);
  v_max_tab_switches := nullif(trim(coalesce(p_exam->>'max_tab_switches', '')), '')::integer;

  v_visibility_mode := case
    when p_exam->>'answer_visibility_mode' in ('after_close', 'after_submit', 'after_n_attempts')
      then p_exam->>'answer_visibility_mode'
    else 'after_close'
  end;
  v_after_attempts := nullif(trim(coalesce(p_exam->>'answer_visibility_after_attempts', '')), '')::integer;

  if v_visibility_mode = 'after_n_attempts' then
    if v_after_attempts is null or v_after_attempts < 1 then
      raise exception 'INVALID_ANSWER_VISIBILITY' using errcode = 'P0016';
    end if;
  else
    v_after_attempts := null;
  end if;

  v_scoring_config := case
    when p_exam ? 'scoring_config' and jsonb_typeof(p_exam->'scoring_config') = 'object'
      then p_exam->'scoring_config'
    else '{}'::jsonb
  end;

  v_created_by := case
    when nullif(trim(coalesce(p_exam->>'created_by', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (trim(p_exam->>'created_by'))::uuid
    else null
  end;

  v_published_at := case
    when nullif(trim(coalesce(p_exam->>'published_at', '')), '') is not null
      then (trim(p_exam->>'published_at'))::timestamptz
    when v_status = 'published'
      then now()
    else null
  end;

  -- 3. INSERT mock_exams
  insert into public.mock_exams (
    title,
    source_filename,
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
    created_by,
    published_at,
    client_request_key
  )
  values (
    v_title,
    v_source_filename,
    v_grade,
    v_duration_minutes,
    v_status,
    v_max_attempts,
    v_open_at,
    v_close_at,
    v_enable_proctoring,
    v_max_tab_switches,
    v_visibility_mode,
    v_after_attempts,
    v_scoring_config,
    v_created_by,
    v_published_at,
    v_key
  )
  returning
    mock_exams.id,
    mock_exams.title,
    mock_exams.status,
    mock_exams.grade,
    mock_exams.created_at
  into v_inserted;

  -- 4. INSERT toàn bộ exam_questions trong cùng 1 transaction (lỗi sẽ rollback sạch mock_exams)
  if jsonb_array_length(v_questions) > 0 then
    insert into public.exam_questions (
      exam_id,
      order_index,
      part_type,
      max_points,
      topic_code,
      difficulty,
      id6_code,
      stem,
      image_url,
      options,
      correct_answer,
      raw_solution,
      solution_steps
    )
    select
      v_inserted.id,
      coalesce((elem.item->>'order_index')::integer, (elem.ord - 1)::integer),
      case
        when elem.item->>'part_type' in ('mcq', 'true_false', 'short_answer', 'essay')
          then elem.item->>'part_type'
        else 'mcq'
      end,
      round(greatest(0, least(10, coalesce((elem.item->>'max_points')::numeric, 0.25))), 2)::numeric(4,2),
      nullif(trim(coalesce(elem.item->>'topic_code', '')), ''),
      nullif(trim(coalesce(elem.item->>'difficulty', '')), ''),
      nullif(trim(coalesce(elem.item->>'id6_code', '')), ''),
      coalesce(elem.item->>'stem', ''),
      nullif(trim(coalesce(elem.item->>'image_url', '')), ''),
      case
        when elem.item->'options' is null or jsonb_typeof(elem.item->'options') = 'null'
          then null
        else elem.item->'options'
      end,
      nullif(trim(coalesce(elem.item->>'correct_answer', '')), ''),
      case
        when elem.item->>'raw_solution' is not null and length(trim(elem.item->>'raw_solution')) > 0
          then elem.item->>'raw_solution'
        else null
      end,
      case
        when jsonb_typeof(elem.item->'solution_steps') = 'array'
          then elem.item->'solution_steps'
        else '[]'::jsonb
      end
    from jsonb_array_elements(v_questions) with ordinality as elem(item, ord);
  end if;

  return query
    select v_inserted.id, v_inserted.title, v_inserted.status, v_inserted.grade, v_inserted.created_at, false;
end;
$$;

revoke all on function public.create_exam_with_questions_atomic(jsonb, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.create_exam_with_questions_atomic(jsonb, jsonb, text)
  to service_role;

-- -----------------------------------------------------------------------------
-- 2. P1: Tối ưu nhập học sinh hàng loạt & chống double-submit
-- -----------------------------------------------------------------------------

-- 2.1. Index text_pattern_ops hỗ trợ tìm prefix LIKE base || '%'
create index if not exists profiles_username_lower_pattern_idx
  on public.profiles (lower(username) text_pattern_ops)
  where username is not null;

-- 2.2. RPC tìm các username hiện có theo danh sách prefix & exact username
--      Trả về scalar `text[]` để tránh giới hạn cắt ngầm 1.000 dòng PostgREST
create or replace function public.find_existing_usernames_by_prefixes(
  p_prefixes text[] default '{}'::text[],
  p_exact_usernames text[] default '{}'::text[]
)
returns text[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with normalized_prefixes as (
    select distinct
      replace(
        replace(
          replace(lower(trim(x)), '\', '\\'),
          '%', '\%'
        ),
        '_', '\_'
      ) as escaped_prefix
    from unnest(coalesce(p_prefixes, '{}'::text[])) as t(x)
    where x is not null and length(trim(x)) > 0
  ),
  normalized_exacts as (
    select distinct lower(trim(x)) as uname
    from unnest(coalesce(p_exact_usernames, '{}'::text[])) as t(x)
    where x is not null and length(trim(x)) > 0
  )
  select coalesce(
    array_agg(distinct lower(p.username) order by lower(p.username)),
    '{}'::text[]
  )
  from public.profiles p
  where p.username is not null
    and (
      exists (
        select 1
        from normalized_exacts ne
        where lower(p.username) = ne.uname
      )
      or exists (
        select 1
        from normalized_prefixes np
        where lower(p.username) like np.escaped_prefix || '%' escape '\'
      )
    );
$$;

revoke all on function public.find_existing_usernames_by_prefixes(text[], text[])
  from public, anon, authenticated;
grant execute on function public.find_existing_usernames_by_prefixes(text[], text[])
  to service_role;

-- 2.3. RPC kiểm tra cặp (full_name, class_id) đã tồn tại trong danh sách học sinh
create or replace function public.find_existing_student_name_class_matches(
  p_pairs jsonb
)
returns table (
  normalized_full_name text,
  class_id uuid,
  existing_count integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with incoming_pairs as (
    select distinct
      lower(trim(coalesce(item->>'full_name', ''))) as norm_name,
      case
        when nullif(trim(coalesce(item->>'class_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then (trim(item->>'class_id'))::uuid
        else null::uuid
      end as cls_id
    from jsonb_array_elements(
      case
        when p_pairs is not null and jsonb_typeof(p_pairs) = 'array' then p_pairs
        else '[]'::jsonb
      end
    ) as item
    where length(trim(coalesce(item->>'full_name', ''))) > 0
  )
  select
    ip.norm_name as normalized_full_name,
    ip.cls_id as class_id,
    count(p.id)::integer as existing_count
  from incoming_pairs ip
  join public.profiles p
    on p.role = 'student'
   and lower(trim(p.full_name)) = ip.norm_name
   and p.class_id is not distinct from ip.cls_id
  group by ip.norm_name, ip.cls_id;
$$;

revoke all on function public.find_existing_student_name_class_matches(jsonb)
  from public, anon, authenticated;
grant execute on function public.find_existing_student_name_class_matches(jsonb)
  to service_role;

-- 2.4. Bảng nội bộ chống double-submit nhập học sinh hàng loạt trên Serverless
--      (Tuyệt đối không lưu mật khẩu plaintext trong response_summary)
create table if not exists public.bulk_import_requests (
  request_key text primary key,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'processing'
    check (status in ('processing', 'completed', 'failed')),
  response_summary jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bulk_import_requests_teacher_created_idx
  on public.bulk_import_requests (teacher_id, created_at desc);

drop trigger if exists bulk_import_requests_set_updated_at on public.bulk_import_requests;
create trigger bulk_import_requests_set_updated_at
  before update on public.bulk_import_requests
  for each row
  execute function private.set_updated_at();

alter table public.bulk_import_requests enable row level security;

revoke all on table public.bulk_import_requests from public, anon, authenticated;
grant select, insert, update, delete on table public.bulk_import_requests to service_role;

create or replace function public.claim_bulk_import_request(
  p_request_key text,
  p_teacher_id uuid,
  p_stale_seconds integer default 300
)
returns table (
  action text,
  response_summary jsonb
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_key text := nullif(trim(coalesce(p_request_key, '')), '');
  v_stale integer := greatest(30, least(3600, coalesce(p_stale_seconds, 300)));
  v_existing public.bulk_import_requests%rowtype;
begin
  if v_key is null or p_teacher_id is null then
    raise exception 'INVALID_BULK_IMPORT_KEY' using errcode = 'P0021';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('bulk_import:' || v_key, 0)
  );

  select *
  into v_existing
  from public.bulk_import_requests r
  where r.request_key = v_key
  for update;

  if not found then
    insert into public.bulk_import_requests (
      request_key,
      teacher_id,
      status,
      response_summary
    )
    values (
      v_key,
      p_teacher_id,
      'processing',
      null
    );

    return query select 'proceed'::text, null::jsonb;
    return;
  end if;

  if v_existing.teacher_id <> p_teacher_id then
    return query select 'conflict'::text, null::jsonb;
    return;
  end if;

  if v_existing.status = 'completed' then
    return query select 'completed'::text, v_existing.response_summary;
    return;
  end if;

  if v_existing.status = 'processing'
     and v_existing.updated_at > now() - make_interval(secs => v_stale) then
    return query select 'in_progress'::text, null::jsonb;
    return;
  end if;

  -- Trạng thái 'failed' hoặc 'processing' quá hạn stale -> cho phép thử lại
  update public.bulk_import_requests
  set
    status = 'processing',
    response_summary = null,
    updated_at = now()
  where request_key = v_key;

  return query select 'proceed'::text, null::jsonb;
end;
$$;

revoke all on function public.claim_bulk_import_request(text, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.claim_bulk_import_request(text, uuid, integer)
  to service_role;

-- -----------------------------------------------------------------------------
-- 3. P1: Optimistic Locking cho chấm tự luận trên public.exam_submissions
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'exam_submissions'
      and column_name = 'updated_at'
  ) then
    alter table public.exam_submissions
      add column updated_at timestamptz not null default now();

    -- Backfill mốc updated_at cho bản ghi cũ TRƯỚC khi gắn trigger
    update public.exam_submissions
    set updated_at = coalesce(graded_at, submitted_at, now());
  end if;
end;
$$;

drop trigger if exists exam_submissions_set_updated_at on public.exam_submissions;
create trigger exam_submissions_set_updated_at
  before update on public.exam_submissions
  for each row
  execute function private.set_updated_at();

-- Chỉ bổ sung SELECT trên cột updated_at (không mở lại essay_grades, focus_logs,
-- client_submission_key đã bị thu hồi ở migration 008)
grant select (updated_at) on public.exam_submissions to authenticated;

-- -----------------------------------------------------------------------------
-- 4. P2: Xóa policy chết trên public.exam_attempt_sessions
--    (Migration 003 đã REVOKE ALL khỏi authenticated; bảng chỉ truy cập qua service_role)
-- -----------------------------------------------------------------------------
drop policy if exists exam_attempt_sessions_teacher_all on public.exam_attempt_sessions;

notify pgrst, 'reload schema';
