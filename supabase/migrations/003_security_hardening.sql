-- =============================================================================
-- TTTH Education Portal v2 — Migration 003: Security Hardening & Attempt Sessions
-- =============================================================================

-- 1. P0: Drop student write policies and revoke authenticated write grants on
--    exam_submissions and essay_images (all mutations go through service_role).
drop policy if exists exam_submissions_student_insert_own on public.exam_submissions;
drop policy if exists essay_images_student_insert_own on public.essay_images;
drop policy if exists essay_images_student_delete_own on public.essay_images;

revoke insert, update, delete on table
  public.exam_submissions,
  public.essay_images
from authenticated;

grant select on table
  public.exam_submissions,
  public.essay_images
to authenticated;

grant select, insert, update, delete on table
  public.exam_submissions,
  public.essay_images
to service_role;

-- 2. P1 Storage: Harden essay-submissions bucket RLS.
drop policy if exists essay_submissions_student_update on storage.objects;

create or replace function private.can_student_mutate_essay_object(object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_parts text[];
  v_exam_id uuid;
begin
  if not (select private.is_active_student()) then
    return false;
  end if;

  v_parts := storage.foldername(object_name);
  if v_parts is null or array_length(v_parts, 1) < 3 then
    return false;
  end if;

  if v_parts[2] <> (select auth.uid())::text then
    return false;
  end if;

  if v_parts[1] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;

  v_exam_id := v_parts[1]::uuid;

  -- Block modifying or deleting any object already linked to a submitted essay_images row
  if exists (
    select 1
    from public.essay_images ei
    where ei.storage_path = object_name
  ) then
    return false;
  end if;

  -- Require an active, published exam matching the student's grade within its open window (+60s grace)
  return exists (
    select 1
    from public.mock_exams e
    where e.id = v_exam_id
      and e.status = 'published'
      and e.grade = (select private.current_student_grade())
      and (e.open_at is null or now() >= e.open_at)
      and (e.close_at is null or now() <= e.close_at + interval '60 seconds')
  );
end;
$$;

revoke execute on function private.can_student_mutate_essay_object(text) from public, anon;
grant execute on function private.can_student_mutate_essay_object(text) to authenticated;

drop policy if exists essay_submissions_student_insert on storage.objects;
create policy essay_submissions_student_insert on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'essay-submissions'
    and (select private.can_student_mutate_essay_object(name))
  );

drop policy if exists essay_submissions_student_delete on storage.objects;
create policy essay_submissions_student_delete on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'essay-submissions'
    and (select private.can_student_mutate_essay_object(name))
  );

-- 3. P1 Edge-cases: Server-authoritative exam_attempt_sessions & idempotency key
create table if not exists public.exam_attempt_sessions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.mock_exams(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  attempt_number integer not null check (attempt_number > 0),
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (exam_id, student_id, attempt_number)
);

create index if not exists exam_attempt_sessions_lookup_idx
  on public.exam_attempt_sessions (exam_id, student_id)
  where submitted_at is null;

alter table public.exam_attempt_sessions enable row level security;

revoke all on table public.exam_attempt_sessions from anon, authenticated;
grant select, insert, update, delete on table public.exam_attempt_sessions to service_role;

drop policy if exists exam_attempt_sessions_teacher_all on public.exam_attempt_sessions;
create policy exam_attempt_sessions_teacher_all on public.exam_attempt_sessions
  for all
  to authenticated
  using ((select private.is_teacher()))
  with check ((select private.is_teacher()));

alter table public.exam_submissions
  add column if not exists client_submission_key text;

create unique index if not exists exam_submissions_idempotency_idx
  on public.exam_submissions (exam_id, student_id, client_submission_key)
  where client_submission_key is not null;

notify pgrst, 'reload schema';
