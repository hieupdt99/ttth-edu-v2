-- =============================================================================
-- TTTH Education Portal v2 — Migration 007: P1 Essay Storage RLS & Orphan Cleanup
-- =============================================================================

-- 1. Enforce DB-level uniqueness on essay_images.storage_path (prevents reuse
--    across submissions & accelerates RLS / orphan lookup queries).
create unique index if not exists essay_images_storage_path_uidx
  on public.essay_images (storage_path);

-- 2. Harden private.can_student_mutate_essay_object():
--    - Exact canonical path: {examId}/{userId}/{questionId}/{uuid}.{ext}
--    - (a) Active open session in exam_attempt_sessions (submitted_at IS NULL,
--          within exam open/close window + 60s and duration + 90s grace)
--    - (b) v_parts[3] must be an existing question with part_type = 'essay' in v_exam_id
--    - (c) Cap unlinked objects per (exam_id, student_id) at 30 on INSERT only
--          (DELETE bypasses quota so students can always remove/rotate draft photos)
drop policy if exists essay_submissions_student_insert on storage.objects;
drop policy if exists essay_submissions_student_delete on storage.objects;
drop function if exists private.can_student_mutate_essay_object(text);

create or replace function private.can_student_mutate_essay_object(
  object_name text,
  enforce_quota boolean default true
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_parts text[];
  v_filename text;
  v_exam_id uuid;
  v_question_id uuid;
  v_prefix text;
  v_prefix_end text;
  v_unlinked_count integer;
  c_max_unlinked_objects constant integer := 30;
begin
  if object_name is null or length(object_name) = 0 then
    return false;
  end if;

  if position('..' in object_name) > 0 or position('\' in object_name) > 0 then
    return false;
  end if;

  if not (select private.is_active_student()) then
    return false;
  end if;

  v_user_id := (select auth.uid());
  if v_user_id is null then
    return false;
  end if;

  v_parts := storage.foldername(object_name);
  if v_parts is null or array_length(v_parts, 1) <> 3 then
    return false;
  end if;

  if v_parts[1] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;

  if v_parts[2] <> v_user_id::text then
    return false;
  end if;

  if v_parts[3] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;

  v_filename := storage.filename(object_name);
  if v_filename is null
     or v_filename !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|jpeg|png)$' then
    return false;
  end if;

  v_exam_id := v_parts[1]::uuid;
  v_question_id := v_parts[3]::uuid;

  -- (b) Require v_parts[3] to be an essay question belonging to v_exam_id
  if not exists (
    select 1
    from public.exam_questions q
    where q.id = v_question_id
      and q.exam_id = v_exam_id
      and q.part_type = 'essay'
  ) then
    return false;
  end if;

  -- Block modifying or deleting any object already linked to a submitted essay_images row
  if exists (
    select 1
    from public.essay_images ei
    where ei.storage_path = object_name
  ) then
    return false;
  end if;

  -- (a) Require an open attempt session on an active published exam matching student grade
  if not exists (
    select 1
    from public.exam_attempt_sessions s
    join public.mock_exams e on e.id = s.exam_id
    where s.exam_id = v_exam_id
      and s.student_id = v_user_id
      and s.submitted_at is null
      and e.status = 'published'
      and e.grade = (select private.current_student_grade())
      and (e.open_at is null or now() >= e.open_at)
      and (e.close_at is null or now() <= e.close_at + interval '60 seconds')
      and (e.max_attempts is null or s.attempt_number <= e.max_attempts)
      and now() <= s.started_at + make_interval(mins => e.duration_minutes) + interval '90 seconds'
      and not exists (
        select 1
        from public.exam_submissions sub
        where sub.exam_id = s.exam_id
          and sub.student_id = s.student_id
          and sub.attempt_number = s.attempt_number
      )
  ) then
    return false;
  end if;

  -- (c) Cap unlinked draft objects per (exam_id, student_id) on INSERT only
  if coalesce(enforce_quota, true) then
    v_prefix := lower(v_exam_id::text || '/' || v_user_id::text || '/');
    v_prefix_end := lower(v_exam_id::text || '/' || v_user_id::text || '0');

    select count(*)::integer
    into v_unlinked_count
    from storage.objects o
    where o.bucket_id = 'essay-submissions'
      and lower(o.name) collate "C" >= v_prefix
      and lower(o.name) collate "C" < v_prefix_end
      and o.archived_at is null
      and coalesce(o.is_delete_marker, false) = false
      and not exists (
        select 1
        from public.essay_images ei
        where ei.storage_path = o.name
      );

    if v_unlinked_count >= c_max_unlinked_objects then
      return false;
    end if;
  end if;

  return true;
end;
$$;

revoke all on function private.can_student_mutate_essay_object(text, boolean) from public, anon;
grant execute on function private.can_student_mutate_essay_object(text, boolean) to authenticated;

create policy essay_submissions_student_insert on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'essay-submissions'
    and (select private.can_student_mutate_essay_object(name, true))
  );

create policy essay_submissions_student_delete on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'essay-submissions'
    and (select private.can_student_mutate_essay_object(name, false))
  );

-- 3. Service-role-only read-only RPC helpers for orphan essay object detection
--    (SECURITY INVOKER — service_role already has SELECT on storage.objects;
--     actual deletion still runs via Storage API .remove() in cleanup/route.ts).
create or replace function public.get_essay_storage_overview(
  p_min_age_minutes integer default 30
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
set search_path = ''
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
        when p.created_at > now() - make_interval(mins => greatest(15, coalesce(p_min_age_minutes, 30))) then true
        when p.exam_id is not null and p.student_id is not null and exists (
          select 1
          from public.exam_attempt_sessions s
          join public.mock_exams e on e.id = s.exam_id
          where s.exam_id = p.exam_id
            and s.student_id = p.student_id
            and (
              (
                s.submitted_at is null
                and now() <= s.started_at + make_interval(mins => e.duration_minutes) + interval '15 minutes'
              )
              or (
                s.submitted_at is not null
                and s.submitted_at >= now() - interval '5 minutes'
              )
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
  p_min_age_minutes integer default 30,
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
set search_path = ''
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
        when p.created_at > now() - make_interval(mins => greatest(15, coalesce(p_min_age_minutes, 30))) then true
        when p.exam_id is not null and p.student_id is not null and exists (
          select 1
          from public.exam_attempt_sessions s
          join public.mock_exams e on e.id = s.exam_id
          where s.exam_id = p.exam_id
            and s.student_id = p.student_id
            and (
              (
                s.submitted_at is null
                and now() <= s.started_at + make_interval(mins => e.duration_minutes) + interval '15 minutes'
              )
              or (
                s.submitted_at is not null
                and s.submitted_at >= now() - interval '5 minutes'
              )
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

notify pgrst, 'reload schema';
