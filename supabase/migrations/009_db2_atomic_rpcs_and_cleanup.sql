-- =============================================================================
-- TTTH Education Portal v2 — Migration 009: DB-2 Atomic RPCs & Storage Cleanup
-- =============================================================================
-- Phạm vi:
--   1. Backfill an toàn `essay_images_cleaned = true` cho các bài nộp cũ đã chấm
--      thuộc đề KHÔNG có câu tự luận và không có ảnh nào trong `essay_images`.
--   2. P0 #4: RPC `public.submit_exam_attempt_atomic` gom toàn bộ luồng nộp bài
--      (idempotency, khóa phiên FOR UPDATE, kiểm tra max_attempts & thời gian,
--      INSERT exam_submissions, INSERT essay_images, UPDATE exam_attempt_sessions)
--      vào 1 transaction nguyên tử duy nhất.
--   3. P0 #3: RPC `public.get_essay_db_storage_stats` (tính SUM/COUNT trong DB),
--      RPC `public.cleanup_graded_essay_batch` (dọn theo lô 50–100 ảnh có khóa
--      `pg_try_advisory_xact_lock`, commit DB trước rồi mới xóa Storage), và
--      nâng sàn bảo vệ tệp mồ côi trên `get_essay_storage_overview` /
--      `list_orphan_essay_objects` lên tối thiểu 24 giờ (1440 phút).
--   4. P1 #5: RPC `public.delete_submission_atomic` khóa và xóa bài nộp +
--      essay_images (cascade) + exam_attempt_sessions trong 1 transaction rồi
--      trả về danh sách `storage_paths` để backend xóa Storage sau khi commit.
--
-- Bảo mật RPC:
--   - Tất cả RPC đặt rõ `SET search_path = public, pg_temp`.
--   - Thu hồi toàn bộ quyền từ PUBLIC, anon, authenticated; CHỈ cấp cho `service_role`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Backfill an toàn `essay_images_cleaned = true` cho bài trắc nghiệm thuần cũ
-- -----------------------------------------------------------------------------
update public.exam_submissions s
set essay_images_cleaned = true
where s.status = 'graded'
  and s.essay_images_cleaned = false
  and not exists (
    select 1
    from public.essay_images ei
    where ei.submission_id = s.id
  )
  and not exists (
    select 1
    from public.exam_questions q
    where q.exam_id = s.exam_id
      and q.part_type = 'essay'
  );

-- -----------------------------------------------------------------------------
-- 2. P0 #4: Atomic Submit RPC
-- -----------------------------------------------------------------------------
create or replace function public.submit_exam_attempt_atomic(
  p_exam_id uuid,
  p_student_id uuid,
  p_session_id uuid,
  p_attempt_number integer,
  p_client_submission_key text,
  p_status text,
  p_answers jsonb,
  p_auto_score numeric,
  p_tab_switch_count integer,
  p_total_away_seconds integer,
  p_auto_submit_reason text,
  p_focus_logs jsonb,
  p_submitted_at timestamptz,
  p_graded_at timestamptz,
  p_has_essay_questions boolean,
  p_essay_images jsonb,
  p_close_grace_seconds integer default 60,
  p_duration_grace_seconds integer default 90
)
returns table (
  submission_id uuid,
  status text,
  auto_score numeric,
  total_score numeric,
  deduplicated boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_existing public.exam_submissions%rowtype;
  v_exam record;
  v_session record;
  v_used_attempts integer;
  v_submitted_at timestamptz := coalesce(p_submitted_at, now());
  v_has_images boolean := (
    p_essay_images is not null
    and jsonb_typeof(p_essay_images) = 'array'
    and jsonb_array_length(p_essay_images) > 0
  );
  v_inserted public.exam_submissions%rowtype;
begin
  -- 1. Idempotency check đầu tiên (retry sau khi đã commit luôn trả bài đã lưu)
  if p_client_submission_key is not null then
    select s.*
    into v_existing
    from public.exam_submissions s
    where s.exam_id = p_exam_id
      and s.student_id = p_student_id
      and s.client_submission_key = p_client_submission_key;

    if found then
      return query
        select v_existing.id, v_existing.status, v_existing.auto_score, v_existing.total_score, true;
      return;
    end if;
  end if;

  -- 2. Tuần tự hóa thao tác nộp bài theo (exam_id, student_id) trong transaction
  perform pg_advisory_xact_lock(
    hashtextextended('submit:' || p_exam_id::text || ':' || p_student_id::text, 0)
  );

  -- 3. Kiểm tra lại idempotency sau khi lấy lock (chặn race condition double-submit)
  if p_client_submission_key is not null then
    select s.*
    into v_existing
    from public.exam_submissions s
    where s.exam_id = p_exam_id
      and s.student_id = p_student_id
      and s.client_submission_key = p_client_submission_key;

    if found then
      return query
        select v_existing.id, v_existing.status, v_existing.auto_score, v_existing.total_score, true;
      return;
    end if;
  end if;

  -- 4. Xác thực đề thi và cửa sổ mở/đóng
  select
    e.id,
    e.status,
    e.duration_minutes,
    e.max_attempts,
    e.open_at,
    e.close_at
  into v_exam
  from public.mock_exams e
  where e.id = p_exam_id;

  if not found then
    raise exception 'EXAM_NOT_FOUND' using errcode = 'P0006';
  end if;

  if v_exam.status <> 'published' then
    raise exception 'EXAM_NOT_PUBLISHED' using errcode = 'P0006';
  end if;

  if v_exam.open_at is not null and v_submitted_at < v_exam.open_at then
    raise exception 'EXAM_NOT_OPEN' using errcode = 'P0007';
  end if;

  if v_exam.close_at is not null
     and v_submitted_at > v_exam.close_at + make_interval(secs => greatest(0, coalesce(p_close_grace_seconds, 60))) then
    raise exception 'EXAM_CLOSED' using errcode = 'P0008';
  end if;

  -- 5. Khóa dòng phiên làm bài hiện tại bằng FOR UPDATE
  select
    eas.id,
    eas.started_at,
    eas.submitted_at,
    eas.attempt_number
  into v_session
  from public.exam_attempt_sessions eas
  where eas.id = p_session_id
    and eas.exam_id = p_exam_id
    and eas.student_id = p_student_id
    and eas.attempt_number = p_attempt_number
  for update;

  if not found then
    raise exception 'SESSION_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_session.submitted_at is not null then
    raise exception 'SESSION_ALREADY_SUBMITTED' using errcode = 'P0002';
  end if;

  if v_submitted_at > v_session.started_at
       + make_interval(mins => v_exam.duration_minutes)
       + make_interval(secs => greatest(0, coalesce(p_duration_grace_seconds, 90))) then
    raise exception 'DURATION_EXCEEDED' using errcode = 'P0003';
  end if;

  -- 6. Kiểm tra giới hạn số lượt làm bài (dưới advisory lock)
  select count(*)::integer
  into v_used_attempts
  from public.exam_submissions s
  where s.exam_id = p_exam_id
    and s.student_id = p_student_id;

  if v_exam.max_attempts is not null and v_used_attempts >= v_exam.max_attempts then
    raise exception 'MAX_ATTEMPTS_EXCEEDED' using errcode = 'P0004';
  end if;

  -- 7. INSERT exam_submissions
  --    Chỉ tự đặt essay_images_cleaned = true khi đề KHÔNG có câu tự luận và không có ảnh,
  --    để bài tự luận bỏ trắng (0 ảnh) vẫn hiển thị đúng "Học sinh chưa nộp ảnh".
  insert into public.exam_submissions (
    exam_id,
    student_id,
    attempt_number,
    client_submission_key,
    status,
    answers,
    auto_score,
    essay_score,
    total_score,
    essay_grades,
    tab_switch_count,
    total_away_seconds,
    auto_submit_reason,
    focus_logs,
    essay_images_cleaned,
    started_at,
    submitted_at,
    graded_at
  )
  values (
    p_exam_id,
    p_student_id,
    p_attempt_number,
    p_client_submission_key,
    p_status,
    coalesce(p_answers, '{}'::jsonb),
    p_auto_score,
    0,
    p_auto_score,
    '{}'::jsonb,
    greatest(0, coalesce(p_tab_switch_count, 0)),
    greatest(0, coalesce(p_total_away_seconds, 0)),
    p_auto_submit_reason,
    coalesce(p_focus_logs, '[]'::jsonb),
    (not coalesce(p_has_essay_questions, false) and not v_has_images),
    v_session.started_at,
    v_submitted_at,
    p_graded_at
  )
  returning * into v_inserted;

  -- 8. INSERT hàng loạt essay_images trong cùng transaction (lỗi sẽ rollback toàn bộ)
  if v_has_images then
    insert into public.essay_images (
      submission_id,
      question_id,
      storage_path,
      file_size_bytes,
      order_index
    )
    select
      v_inserted.id,
      (item->>'question_id')::uuid,
      item->>'storage_path',
      greatest(0, coalesce((item->>'file_size_bytes')::integer, 0)),
      greatest(0, coalesce((item->>'order_index')::integer, 0))
    from jsonb_array_elements(p_essay_images) as item;
  end if;

  -- 9. Chốt submitted_at trên exam_attempt_sessions trong cùng transaction
  update public.exam_attempt_sessions
  set submitted_at = v_submitted_at
  where id = p_session_id;

  return query
    select v_inserted.id, v_inserted.status, v_inserted.auto_score, v_inserted.total_score, false;
end;
$$;

revoke all on function public.submit_exam_attempt_atomic(
  uuid, uuid, uuid, integer, text, text, jsonb, numeric,
  integer, integer, text, jsonb, timestamptz, timestamptz,
  boolean, jsonb, integer, integer
) from public, anon, authenticated;

grant execute on function public.submit_exam_attempt_atomic(
  uuid, uuid, uuid, integer, text, text, jsonb, numeric,
  integer, integer, text, jsonb, timestamptz, timestamptz,
  boolean, jsonb, integer, integer
) to service_role;

-- -----------------------------------------------------------------------------
-- 3. P0 #3: RPC Thống kê dung lượng DB & Dọn ảnh bài đã chấm theo lô
-- -----------------------------------------------------------------------------
create or replace function public.get_essay_db_storage_stats()
returns table (
  db_used_bytes bigint,
  image_count bigint,
  graded_bytes bigint,
  graded_image_count bigint,
  graded_submissions_with_images_count bigint
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    coalesce(sum(ei.file_size_bytes), 0)::bigint as db_used_bytes,
    count(ei.id)::bigint as image_count,
    coalesce(sum(ei.file_size_bytes) filter (
      where es.status = 'graded' and es.essay_images_cleaned = false
    ), 0)::bigint as graded_bytes,
    count(ei.id) filter (
      where es.status = 'graded' and es.essay_images_cleaned = false
    )::bigint as graded_image_count,
    count(distinct ei.submission_id) filter (
      where es.status = 'graded' and es.essay_images_cleaned = false
    )::bigint as graded_submissions_with_images_count
  from public.essay_images ei
  join public.exam_submissions es on es.id = ei.submission_id;
$$;

revoke all on function public.get_essay_db_storage_stats() from public, anon, authenticated;
grant execute on function public.get_essay_db_storage_stats() to service_role;

create or replace function public.cleanup_graded_essay_batch(
  p_mode text default 'days',
  p_older_than_days integer default 30,
  p_batch_limit integer default 80
)
returns table (
  deleted_images integer,
  freed_bytes bigint,
  cleaned_submissions integer,
  storage_paths text[],
  has_more boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit integer := least(greatest(1, coalesce(p_batch_limit, 80)), 100);
  v_mode text := case when p_mode = 'all_graded' then 'all_graded' else 'days' end;
  v_days integer := greatest(0, coalesce(p_older_than_days, 30));
  v_has_more boolean := false;
  v_target_image_ids uuid[] := '{}'::uuid[];
  v_target_paths text[] := '{}'::text[];
  v_freed_bytes bigint := 0;
  v_affected_sub_ids uuid[] := '{}'::uuid[];
  v_deleted_count integer := 0;
  v_cleaned_subs integer := 0;
begin
  -- Chống chạy song song 2 yêu cầu dọn ảnh cùng lúc
  if not pg_try_advisory_xact_lock(hashtextextended('ttth_cleanup_graded_essays', 0)) then
    raise exception 'CLEANUP_IN_PROGRESS' using errcode = 'P0005';
  end if;

  -- Chỉ chọn bài nộp ĐÃ CHẤM và THỰC SỰ CÓ ẢNH trong essay_images (JOIN trực tiếp trong SQL)
  with picked as (
    select
      ei.id as image_id,
      ei.submission_id,
      ei.storage_path,
      ei.file_size_bytes,
      ei.order_index,
      coalesce(es.graded_at, es.submitted_at) as sort_ts
    from public.essay_images ei
    join public.exam_submissions es on es.id = ei.submission_id
    where es.status = 'graded'
      and es.essay_images_cleaned = false
      and (
        v_mode = 'all_graded'
        or coalesce(es.graded_at, es.submitted_at) <= now() - make_interval(days => v_days)
      )
    order by coalesce(es.graded_at, es.submitted_at) asc, es.id asc, ei.order_index asc, ei.id asc
    limit v_limit + 1
    for update of es skip locked
  ),
  trimmed as (
    select *
    from picked
    order by sort_ts asc, submission_id asc, order_index asc, image_id asc
    limit v_limit
  )
  select
    coalesce((select count(*) > v_limit from picked), false),
    coalesce(
      array_agg(t.image_id order by t.sort_ts asc, t.submission_id asc, t.order_index asc, t.image_id asc),
      '{}'::uuid[]
    ),
    coalesce(
      array_agg(t.storage_path order by t.sort_ts asc, t.submission_id asc, t.order_index asc, t.image_id asc),
      '{}'::text[]
    ),
    coalesce(sum(t.file_size_bytes), 0)::bigint,
    coalesce(array_agg(distinct t.submission_id), '{}'::uuid[])
  into
    v_has_more,
    v_target_image_ids,
    v_target_paths,
    v_freed_bytes,
    v_affected_sub_ids
  from trimmed t;

  if cardinality(v_target_image_ids) = 0 then
    return query select 0, 0::bigint, 0, '{}'::text[], false;
    return;
  end if;

  -- Xóa metadata essay_images trước (trong transaction)
  delete from public.essay_images
  where id = any(v_target_image_ids);

  get diagnostics v_deleted_count = row_count;

  -- Chỉ đánh dấu essay_images_cleaned = true khi bài nộp đã xóa sạch 100% ảnh của nó
  update public.exam_submissions es
  set essay_images_cleaned = true
  where es.id = any(v_affected_sub_ids)
    and not exists (
      select 1
      from public.essay_images rem
      where rem.submission_id = es.id
    );

  get diagnostics v_cleaned_subs = row_count;

  return query
    select v_deleted_count, v_freed_bytes, v_cleaned_subs, v_target_paths, v_has_more;
end;
$$;

revoke all on function public.cleanup_graded_essay_batch(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.cleanup_graded_essay_batch(text, integer, integer)
  to service_role;

-- Nâng sàn bảo vệ tệp mồ côi tối thiểu lên 24 giờ (1440 phút) + bảo vệ phiên thi chưa nộp
create or replace function public.get_essay_storage_overview(
  p_min_age_minutes integer default 1440
)
returns table (
  total_storage_objects bigint,
  total_storage_bytes bigint,
  orphan_count bigint,
  orphan_bytes bigint,
  active_draft_count bigint,
  active_draft_bytes bigint
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with raw_objects as (
    select
      o.name,
      o.created_at,
      storage.foldername(o.name) as folder_parts,
      case
        when (o.metadata->>'size') ~ '^[0-9]+$' then (o.metadata->>'size')::bigint
        when (o.metadata->>'contentLength') ~ '^[0-9]+$' then (o.metadata->>'contentLength')::bigint
        else 0::bigint
      end as size_bytes
    from storage.objects o
    where o.bucket_id = 'essay-submissions'
      and o.archived_at is null
      and coalesce(o.is_delete_marker, false) = false
  ),
  parsed_objects as (
    select
      r.name,
      r.created_at,
      r.size_bytes,
      case
        when array_length(r.folder_parts, 1) >= 2
          and r.folder_parts[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then r.folder_parts[1]::uuid
        else null
      end as exam_id,
      case
        when array_length(r.folder_parts, 1) >= 2
          and r.folder_parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then r.folder_parts[2]::uuid
        else null
      end as student_id,
      exists (
        select 1
        from public.essay_images ei
        where ei.storage_path = r.name
      ) as is_linked
    from raw_objects r
  ),
  classified as (
    select
      p.name,
      p.created_at,
      p.size_bytes,
      p.is_linked,
      case
        when p.is_linked then false
        when p.created_at > now() - make_interval(mins => greatest(1440, coalesce(p_min_age_minutes, 1440))) then true
        when p.exam_id is not null and p.student_id is not null and exists (
          select 1
          from public.exam_attempt_sessions s
          where s.exam_id = p.exam_id
            and s.student_id = p.student_id
            and (
              s.submitted_at is null
              or s.submitted_at >= now() - interval '5 minutes'
            )
        ) then true
        else false
      end as is_protected_draft
    from parsed_objects p
  )
  select
    count(*)::bigint as total_storage_objects,
    coalesce(sum(size_bytes), 0)::bigint as total_storage_bytes,
    count(*) filter (where not is_linked and not is_protected_draft)::bigint as orphan_count,
    coalesce(sum(size_bytes) filter (where not is_linked and not is_protected_draft), 0)::bigint as orphan_bytes,
    count(*) filter (where not is_linked and is_protected_draft)::bigint as active_draft_count,
    coalesce(sum(size_bytes) filter (where not is_linked and is_protected_draft), 0)::bigint as active_draft_bytes
  from classified;
$$;

create or replace function public.list_orphan_essay_objects(
  p_min_age_minutes integer default 1440,
  p_limit integer default 500
)
returns table (
  storage_path text,
  file_size_bytes bigint,
  created_at timestamptz
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with raw_objects as (
    select
      o.name,
      o.created_at,
      storage.foldername(o.name) as folder_parts,
      case
        when (o.metadata->>'size') ~ '^[0-9]+$' then (o.metadata->>'size')::bigint
        when (o.metadata->>'contentLength') ~ '^[0-9]+$' then (o.metadata->>'contentLength')::bigint
        else 0::bigint
      end as size_bytes
    from storage.objects o
    where o.bucket_id = 'essay-submissions'
      and o.archived_at is null
      and coalesce(o.is_delete_marker, false) = false
  ),
  parsed_objects as (
    select
      r.name,
      r.created_at,
      r.size_bytes,
      case
        when array_length(r.folder_parts, 1) >= 2
          and r.folder_parts[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then r.folder_parts[1]::uuid
        else null
      end as exam_id,
      case
        when array_length(r.folder_parts, 1) >= 2
          and r.folder_parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then r.folder_parts[2]::uuid
        else null
      end as student_id,
      exists (
        select 1
        from public.essay_images ei
        where ei.storage_path = r.name
      ) as is_linked
    from raw_objects r
  ),
  classified as (
    select
      p.name,
      p.created_at,
      p.size_bytes,
      p.is_linked,
      case
        when p.is_linked then false
        when p.created_at > now() - make_interval(mins => greatest(1440, coalesce(p_min_age_minutes, 1440))) then true
        when p.exam_id is not null and p.student_id is not null and exists (
          select 1
          from public.exam_attempt_sessions s
          where s.exam_id = p.exam_id
            and s.student_id = p.student_id
            and (
              s.submitted_at is null
              or s.submitted_at >= now() - interval '5 minutes'
            )
        ) then true
        else false
      end as is_protected_draft
    from parsed_objects p
  )
  select
    c.name as storage_path,
    c.size_bytes as file_size_bytes,
    c.created_at
  from classified c
  where not c.is_linked
    and not c.is_protected_draft
  order by c.created_at asc, c.name asc
  limit least(greatest(1, coalesce(p_limit, 500)), 1000);
$$;

revoke all on function public.get_essay_storage_overview(integer) from public, anon, authenticated;
grant execute on function public.get_essay_storage_overview(integer) to service_role;

revoke all on function public.list_orphan_essay_objects(integer, integer) from public, anon, authenticated;
grant execute on function public.list_orphan_essay_objects(integer, integer) to service_role;

-- -----------------------------------------------------------------------------
-- 4. P1 #5: Atomic Delete Submission RPC
-- -----------------------------------------------------------------------------
create or replace function public.delete_submission_atomic(
  p_submission_id uuid
)
returns table (
  deleted boolean,
  exam_id uuid,
  student_id uuid,
  attempt_number integer,
  storage_paths text[]
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sub record;
  v_paths text[] := '{}'::text[];
begin
  -- Khóa dòng bài nộp cần xóa
  select s.id, s.exam_id, s.student_id, s.attempt_number
  into v_sub
  from public.exam_submissions s
  where s.id = p_submission_id
  for update;

  if not found then
    return query select false, null::uuid, null::uuid, null::integer, '{}'::text[];
    return;
  end if;

  -- Gom toàn bộ đường dẫn ảnh tự luận trước khi CASCADE delete
  select coalesce(array_agg(ei.storage_path), '{}'::text[])
  into v_paths
  from public.essay_images ei
  where ei.submission_id = p_submission_id
    and ei.storage_path is not null
    and length(trim(ei.storage_path)) > 0;

  -- Xóa bài nộp (FK ON DELETE CASCADE tự động xóa essay_images)
  delete from public.exam_submissions
  where id = p_submission_id;

  -- Xóa phiên làm bài khớp lượt vừa xóa trong cùng transaction
  delete from public.exam_attempt_sessions eas
  where eas.exam_id = v_sub.exam_id
    and eas.student_id = v_sub.student_id
    and eas.attempt_number = v_sub.attempt_number;

  return query
    select true, v_sub.exam_id, v_sub.student_id, v_sub.attempt_number, v_paths;
end;
$$;

revoke all on function public.delete_submission_atomic(uuid) from public, anon, authenticated;
grant execute on function public.delete_submission_atomic(uuid) to service_role;

notify pgrst, 'reload schema';
