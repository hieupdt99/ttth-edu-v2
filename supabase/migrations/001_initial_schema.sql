-- =============================================================================
-- TTTH Education Portal v2 — Migration 001: Initial Schema, RLS & Storage
-- =============================================================================

-- 1. Extensions
create extension if not exists pgcrypto;

-- 2. Private schema for RLS helper functions (not exposed via Data API)
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- 3. Utility trigger for updated_at
create or replace function private.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 4. Core tables
create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  grade smallint not null check (grade in (10, 11, 12)),
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  username text unique,
  role text not null check (role in ('teacher', 'student')),
  class_id uuid references public.classes(id) on delete set null,
  is_locked boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.mock_exams (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  source_filename text,
  grade smallint not null check (grade in (10, 11, 12)),
  duration_minutes integer not null default 90 check (duration_minutes > 0),
  status text not null default 'draft' check (status in ('draft', 'published', 'closed')),
  max_attempts integer check (max_attempts is null or max_attempts > 0),
  open_at timestamptz,
  close_at timestamptz,
  enable_proctoring boolean not null default false,
  scoring_config jsonb not null default '{}'::jsonb,
  created_by uuid references public.profiles(id) on delete set null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists mock_exams_set_updated_at on public.mock_exams;
create trigger mock_exams_set_updated_at
  before update on public.mock_exams
  for each row
  execute function private.set_updated_at();

create table if not exists public.exam_questions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.mock_exams(id) on delete cascade,
  order_index integer not null,
  part_type text not null check (part_type in ('mcq', 'true_false', 'short_answer', 'essay')),
  max_points numeric(4,2) not null default 0.25 check (max_points >= 0),
  topic_code text,
  difficulty text check (difficulty in ('B', 'H', 'V')),
  id6_code text check (id6_code is null or id6_code ~ '^[012][DHX][1-9][0-9]{2}[BHV]$'),
  stem text not null,
  image_url text,
  options jsonb,
  correct_answer text,
  raw_solution text,
  solution_steps jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.exam_submissions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.mock_exams(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  attempt_number integer not null default 1 check (attempt_number > 0),
  status text not null default 'pending_essay' check (status in ('pending_essay', 'graded')),
  answers jsonb not null default '{}'::jsonb,
  auto_score numeric(5,2) not null default 0,
  essay_score numeric(5,2) not null default 0,
  total_score numeric(5,2) not null default 0,
  essay_grades jsonb not null default '{}'::jsonb,
  tab_switch_count integer not null default 0,
  total_away_seconds integer not null default 0,
  focus_logs jsonb not null default '[]'::jsonb,
  essay_images_cleaned boolean not null default false,
  started_at timestamptz not null,
  submitted_at timestamptz not null default now(),
  graded_at timestamptz,
  unique (exam_id, student_id, attempt_number)
);

create table if not exists public.essay_images (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.exam_submissions(id) on delete cascade,
  question_id uuid not null references public.exam_questions(id) on delete cascade,
  storage_path text not null,
  file_size_bytes integer not null default 0 check (file_size_bytes >= 0),
  order_index integer not null default 0,
  created_at timestamptz not null default now()
);

-- 5. Indexes for foreign keys & RLS filters
create index if not exists profiles_class_id_idx on public.profiles (class_id);
create index if not exists profiles_role_idx on public.profiles (role);
create unique index if not exists profiles_username_lower_idx
  on public.profiles (lower(username))
  where username is not null;

create index if not exists mock_exams_created_by_idx on public.mock_exams (created_by);
create index if not exists mock_exams_grade_status_idx on public.mock_exams (grade, status);

create index if not exists exam_questions_exam_order_idx
  on public.exam_questions (exam_id, order_index);
create index if not exists exam_questions_topic_code_idx
  on public.exam_questions (topic_code);

create index if not exists exam_submissions_exam_id_idx on public.exam_submissions (exam_id);
create index if not exists exam_submissions_student_id_idx on public.exam_submissions (student_id);
create index if not exists exam_submissions_status_idx on public.exam_submissions (status);

create index if not exists essay_images_submission_id_idx on public.essay_images (submission_id);
create index if not exists essay_images_question_id_idx on public.essay_images (question_id);

-- 6. Private SECURITY DEFINER helpers for RLS (prevent policy recursion)
create or replace function private.is_teacher()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and role = 'teacher'
      and is_locked = false
  );
$$;

create or replace function private.is_active_student()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and role = 'student'
      and is_locked = false
  );
$$;

create or replace function private.current_student_class_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.class_id
  from public.profiles p
  where p.id = (select auth.uid())
    and p.role = 'student'
    and p.is_locked = false
  limit 1;
$$;

create or replace function private.current_student_grade()
returns smallint
language sql
stable
security definer
set search_path = ''
as $$
  select c.grade
  from public.profiles p
  join public.classes c on c.id = p.class_id
  where p.id = (select auth.uid())
    and p.role = 'student'
    and p.is_locked = false
  limit 1;
$$;

revoke execute on function private.is_teacher() from public, anon;
revoke execute on function private.is_active_student() from public, anon;
revoke execute on function private.current_student_class_id() from public, anon;
revoke execute on function private.current_student_grade() from public, anon;

grant execute on function private.is_teacher() to authenticated;
grant execute on function private.is_active_student() to authenticated;
grant execute on function private.current_student_class_id() to authenticated;
grant execute on function private.current_student_grade() to authenticated;

-- 7. Enable Row Level Security on all public tables
alter table public.classes enable row level security;
alter table public.profiles enable row level security;
alter table public.mock_exams enable row level security;
alter table public.exam_questions enable row level security;
alter table public.exam_submissions enable row level security;
alter table public.essay_images enable row level security;

-- 8. RLS Policies
-- classes
create policy classes_teacher_all on public.classes
  for all
  to authenticated
  using ((select private.is_teacher()))
  with check ((select private.is_teacher()));

create policy classes_student_select_own on public.classes
  for select
  to authenticated
  using (id = (select private.current_student_class_id()));

-- profiles
create policy profiles_teacher_all on public.profiles
  for all
  to authenticated
  using ((select private.is_teacher()))
  with check ((select private.is_teacher()));

create policy profiles_student_select_own on public.profiles
  for select
  to authenticated
  using (id = (select auth.uid()));

-- mock_exams
create policy mock_exams_teacher_all on public.mock_exams
  for all
  to authenticated
  using ((select private.is_teacher()))
  with check ((select private.is_teacher()));

create policy mock_exams_student_select_published on public.mock_exams
  for select
  to authenticated
  using (
    (select private.is_active_student())
    and status = 'published'
    and grade = (select private.current_student_grade())
  );

-- exam_questions (NO student SELECT policy — answers & solutions are server-filtered only)
create policy exam_questions_teacher_all on public.exam_questions
  for all
  to authenticated
  using ((select private.is_teacher()))
  with check ((select private.is_teacher()));

-- exam_submissions
create policy exam_submissions_teacher_all on public.exam_submissions
  for all
  to authenticated
  using ((select private.is_teacher()))
  with check ((select private.is_teacher()));

create policy exam_submissions_student_select_own on public.exam_submissions
  for select
  to authenticated
  using (
    (select private.is_active_student())
    and student_id = (select auth.uid())
  );

create policy exam_submissions_student_insert_own on public.exam_submissions
  for insert
  to authenticated
  with check (
    (select private.is_active_student())
    and student_id = (select auth.uid())
    and exists (
      select 1
      from public.mock_exams e
      where e.id = exam_id
        and e.status = 'published'
        and e.grade = (select private.current_student_grade())
    )
  );

-- essay_images
create policy essay_images_teacher_all on public.essay_images
  for all
  to authenticated
  using ((select private.is_teacher()))
  with check ((select private.is_teacher()));

create policy essay_images_student_select_own on public.essay_images
  for select
  to authenticated
  using (
    (select private.is_active_student())
    and exists (
      select 1
      from public.exam_submissions s
      where s.id = submission_id
        and s.student_id = (select auth.uid())
    )
  );

create policy essay_images_student_insert_own on public.essay_images
  for insert
  to authenticated
  with check (
    (select private.is_active_student())
    and exists (
      select 1
      from public.exam_submissions s
      where s.id = submission_id
        and s.student_id = (select auth.uid())
        and s.status = 'pending_essay'
    )
  );

create policy essay_images_student_delete_own on public.essay_images
  for delete
  to authenticated
  using (
    (select private.is_active_student())
    and exists (
      select 1
      from public.exam_submissions s
      where s.id = submission_id
        and s.student_id = (select auth.uid())
        and s.status = 'pending_essay'
    )
  );

-- 9. Storage buckets
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'essay-submissions',
  'essay-submissions',
  false,
  5242880,
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'exam-assets',
  'exam-assets',
  true,
  5242880,
  array['image/webp', 'image/jpeg', 'image/png', 'image/gif']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- 10. Storage RLS policies (path format for essays: {examId}/{studentId}/{questionId}/{file}.webp)
drop policy if exists essay_submissions_teacher_all on storage.objects;
create policy essay_submissions_teacher_all on storage.objects
  for all
  to authenticated
  using (bucket_id = 'essay-submissions' and (select private.is_teacher()))
  with check (bucket_id = 'essay-submissions' and (select private.is_teacher()));

drop policy if exists essay_submissions_student_select on storage.objects;
create policy essay_submissions_student_select on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'essay-submissions'
    and (select private.is_active_student())
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

drop policy if exists essay_submissions_student_insert on storage.objects;
create policy essay_submissions_student_insert on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'essay-submissions'
    and (select private.is_active_student())
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

drop policy if exists essay_submissions_student_update on storage.objects;
create policy essay_submissions_student_update on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'essay-submissions'
    and (select private.is_active_student())
    and (storage.foldername(name))[2] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'essay-submissions'
    and (select private.is_active_student())
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

drop policy if exists essay_submissions_student_delete on storage.objects;
create policy essay_submissions_student_delete on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'essay-submissions'
    and (select private.is_active_student())
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

drop policy if exists exam_assets_public_read on storage.objects;
create policy exam_assets_public_read on storage.objects
  for select
  to public
  using (bucket_id = 'exam-assets');

drop policy if exists exam_assets_teacher_insert on storage.objects;
create policy exam_assets_teacher_insert on storage.objects
  for insert
  to authenticated
  with check (bucket_id = 'exam-assets' and (select private.is_teacher()));

drop policy if exists exam_assets_teacher_update on storage.objects;
create policy exam_assets_teacher_update on storage.objects
  for update
  to authenticated
  using (bucket_id = 'exam-assets' and (select private.is_teacher()))
  with check (bucket_id = 'exam-assets' and (select private.is_teacher()));

drop policy if exists exam_assets_teacher_delete on storage.objects;
create policy exam_assets_teacher_delete on storage.objects
  for delete
  to authenticated
  using (bucket_id = 'exam-assets' and (select private.is_teacher()));
