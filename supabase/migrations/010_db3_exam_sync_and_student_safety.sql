-- =============================================================================
-- TTTH Education Portal v2 — Migration 010: DB-3 Atomic Exam Sync & Student Safety
-- =============================================================================
-- Phạm vi (KHÔNG sửa 001–009, KHÔNG chạm RPC/policy/grant của DB-1 và DB-2):
--   1. P0 #5 + P1 #9: RPC `public.sync_exam_with_questions_atomic`
--      - Khóa dòng `mock_exams` bằng `FOR UPDATE` trước khi kiểm tra `exam_submissions`
--        để tránh race condition với luồng nộp bài `submit_exam_attempt_atomic`.
--      - Cập nhật nguyên tử `mock_exams` và đồng bộ `exam_questions` trong cùng 1 TX.
--      - Nếu đề đã có >= 1 bài nộp (`EXISTS exam_submissions`): chặn tuyệt đối
--        xóa câu cũ (P0011), đổi `part_type` (P0012), thêm câu mới (P0013 — bắt đủ
--        cả id NULL lẫn id không thuộc đề), và đảo thứ tự tương đối dãy id (P0014);
--        vẫn cho phép cập nhật metadata đề và sửa nội dung câu hỏi hiện hữu.
--      - Khi `p_sync_questions = false`: không chạm và không truy vấn `exam_questions`.
--   2. P1 #6: RPC `public.get_student_essay_storage_paths`
--      - Trả về 1 mảng `text[]` chứa đầy đủ mọi `storage_path` ảnh tự luận của học sinh
--        (tránh giới hạn cắt ngầm 1.000 dòng của PostgREST).
--
-- Bảo mật RPC:
--   - Tất cả RPC đặt rõ `SET search_path = public, pg_temp`.
--   - Thu hồi toàn bộ quyền từ PUBLIC, anon, authenticated; CHỈ cấp cho `service_role`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. P0 #5 + P1 #9: Atomic Exam & Questions Sync RPC
-- -----------------------------------------------------------------------------
create or replace function public.sync_exam_with_questions_atomic(
  p_exam_id uuid,
  p_exam_patch jsonb default '{}'::jsonb,
  p_sync_questions boolean default false,
  p_questions jsonb default '[]'::jsonb
)
returns table (
  exam jsonb,
  questions jsonb
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_patch jsonb := case
    when p_exam_patch is not null and jsonb_typeof(p_exam_patch) = 'object'
      then p_exam_patch
    else '{}'::jsonb
  end;
  v_exam public.mock_exams%rowtype;
  v_updated public.mock_exams%rowtype;
  v_has_submissions boolean := false;
  v_has_duplicate_ids boolean := false;
  v_existing_order_ids uuid[] := '{}'::uuid[];
  v_incoming_order_ids uuid[] := '{}'::uuid[];
  v_next_status text;
  v_next_open_at timestamptz;
  v_next_close_at timestamptz;
  v_next_published_at timestamptz;
  v_next_visibility_mode text;
  v_next_after_attempts integer;
  v_base_scoring_config jsonb;
  v_next_scoring_config jsonb;
  v_total_points numeric := 0;
  v_exam_json jsonb;
  v_questions_json jsonb := null;
begin
  -- 1. Khóa dòng mock_exams bằng FOR UPDATE (tuần tự hóa với INSERT exam_submissions FK FOR KEY SHARE)
  select *
  into v_exam
  from public.mock_exams
  where id = p_exam_id
  for update;

  if not found then
    raise exception 'EXAM_NOT_FOUND' using errcode = 'P0010';
  end if;

  -- 2. Tính & kiểm tra chéo lịch mở/đóng và chế độ quyền xem đáp án
  v_next_status := case
    when v_patch ? 'status' then v_patch->>'status'
    else v_exam.status
  end;

  v_next_open_at := case
    when v_patch ? 'open_at' then nullif(trim(coalesce(v_patch->>'open_at', '')), '')::timestamptz
    else v_exam.open_at
  end;

  v_next_close_at := case
    when v_patch ? 'close_at' then nullif(trim(coalesce(v_patch->>'close_at', '')), '')::timestamptz
    else v_exam.close_at
  end;

  if v_next_open_at is not null
     and v_next_close_at is not null
     and v_next_close_at <= v_next_open_at then
    raise exception 'INVALID_EXAM_SCHEDULE' using errcode = 'P0015';
  end if;

  v_next_visibility_mode := case
    when v_patch ? 'answer_visibility_mode' then v_patch->>'answer_visibility_mode'
    else v_exam.answer_visibility_mode
  end;

  v_next_after_attempts := case
    when v_patch ? 'answer_visibility_after_attempts'
      then nullif(trim(coalesce(v_patch->>'answer_visibility_after_attempts', '')), '')::integer
    else v_exam.answer_visibility_after_attempts
  end;

  if v_next_visibility_mode = 'after_n_attempts' then
    if v_next_after_attempts is null or v_next_after_attempts < 1 then
      raise exception 'INVALID_ANSWER_VISIBILITY' using errcode = 'P0016';
    end if;
  elsif (v_patch ? 'answer_visibility_mode' or v_patch ? 'answer_visibility_after_attempts') then
    v_next_after_attempts := null;
  end if;

  v_next_published_at := case
    when v_patch ? 'published_at'
      then nullif(trim(coalesce(v_patch->>'published_at', '')), '')::timestamptz
    when v_next_status = 'published' and v_exam.published_at is null
      then now()
    else v_exam.published_at
  end;

  -- Trộn scoring_config an toàn trên nền patch -> DB cũ -> '{}' để không mất các khóa khác
  v_base_scoring_config := case
    when v_patch ? 'scoring_config'
         and jsonb_typeof(v_patch->'scoring_config') = 'object'
      then v_patch->'scoring_config'
    when v_exam.scoring_config is not null
         and jsonb_typeof(v_exam.scoring_config) = 'object'
      then v_exam.scoring_config
    else '{}'::jsonb
  end;
  v_next_scoring_config := v_base_scoring_config;

  -- 3. Đồng bộ exam_questions CHỈ KHI p_sync_questions = true
  if coalesce(p_sync_questions, false) then
    if p_questions is null or jsonb_typeof(p_questions) <> 'array' then
      raise exception 'INVALID_QUESTIONS_PAYLOAD' using errcode = 'P0017';
    end if;

    -- Chặn payload gửi trùng UUID câu hỏi
    with parsed_ids as (
      select
        case
          when nullif(trim(coalesce(item->>'id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then (trim(item->>'id'))::uuid
          else null
        end as incoming_id
      from jsonb_array_elements(p_questions) as item
    )
    select count(*) <> count(distinct incoming_id)
    into v_has_duplicate_ids
    from parsed_ids
    where incoming_id is not null;

    if v_has_duplicate_ids then
      raise exception 'INVALID_QUESTIONS_PAYLOAD' using errcode = 'P0017';
    end if;

    -- Khóa các câu hỏi hiện có của đề theo thứ tự id ASC
    perform q.id
    from public.exam_questions q
    where q.exam_id = p_exam_id
    order by q.id asc
    for update;

    -- Kiểm tra xem đề đã có ít nhất 1 bài nộp hay chưa (dưới khóa FOR UPDATE của mock_exams)
    select exists (
      select 1
      from public.exam_submissions s
      where s.exam_id = p_exam_id
    )
    into v_has_submissions;

    if v_has_submissions then
      -- 3a. P0011: Chặn xóa bất kỳ câu hỏi hiện hữu nào (tránh ON DELETE CASCADE lên essay_images)
      if exists (
        select 1
        from public.exam_questions eq
        where eq.exam_id = p_exam_id
          and not exists (
            select 1
            from jsonb_array_elements(p_questions) as item
            where nullif(trim(coalesce(item->>'id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              and (trim(item->>'id'))::uuid = eq.id
          )
      ) then
        raise exception 'EXAM_HAS_SUBMISSIONS_CANNOT_DELETE_QUESTIONS' using errcode = 'P0011';
      end if;

      -- 3b. P0012: Chặn đổi part_type của bất kỳ câu hỏi hiện hữu nào
      if exists (
        select 1
        from jsonb_array_elements(p_questions) as item
        join public.exam_questions eq
          on eq.exam_id = p_exam_id
         and nullif(trim(coalesce(item->>'id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         and eq.id = (trim(item->>'id'))::uuid
        where coalesce(item->>'part_type', 'mcq') <> eq.part_type
      ) then
        raise exception 'EXAM_HAS_SUBMISSIONS_CANNOT_CHANGE_PART_TYPE' using errcode = 'P0012';
      end if;

      -- 3c. P0013: Chặn thêm câu hỏi mới (bắt đủ cả id IS NULL/không hợp lệ lẫn id không thuộc existingIds của đề này)
      if exists (
        select 1
        from jsonb_array_elements(p_questions) as item
        where not (
          nullif(trim(coalesce(item->>'id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          and exists (
            select 1
            from public.exam_questions eq
            where eq.exam_id = p_exam_id
              and eq.id = (trim(item->>'id'))::uuid
          )
        )
      ) then
        raise exception 'EXAM_HAS_SUBMISSIONS_CANNOT_ADD_QUESTIONS' using errcode = 'P0013';
      end if;

      -- 3d. P0014: Chặn đảo thứ tự tương đối của dãy id câu hỏi hiện hữu
      select coalesce(array_agg(eq.id order by eq.order_index asc, eq.id asc), '{}'::uuid[])
      into v_existing_order_ids
      from public.exam_questions eq
      where eq.exam_id = p_exam_id;

      select coalesce(
        array_agg(
          (trim(elem.item->>'id'))::uuid
          order by coalesce((elem.item->>'order_index')::integer, (elem.ord - 1)::integer) asc, elem.ord asc
        ),
        '{}'::uuid[]
      )
      into v_incoming_order_ids
      from jsonb_array_elements(p_questions) with ordinality as elem(item, ord);

      if v_existing_order_ids <> v_incoming_order_ids then
        raise exception 'EXAM_HAS_SUBMISSIONS_CANNOT_REORDER_QUESTIONS' using errcode = 'P0014';
      end if;
    end if;

    -- 3e. UPDATE các câu hỏi hiện hữu thuộc p_exam_id (không bao giờ ghi đè chéo exam khác)
    with incoming as (
      select
        case
          when nullif(trim(coalesce(elem.item->>'id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then (trim(elem.item->>'id'))::uuid
          else null
        end as incoming_id,
        coalesce((elem.item->>'order_index')::integer, (elem.ord - 1)::integer) as order_index,
        case
          when elem.item->>'part_type' in ('mcq', 'true_false', 'short_answer', 'essay')
            then elem.item->>'part_type'
          else 'mcq'
        end as part_type,
        round(greatest(0, least(10, coalesce((elem.item->>'max_points')::numeric, 0.25))), 2)::numeric(4,2) as max_points,
        nullif(trim(coalesce(elem.item->>'topic_code', '')), '') as topic_code,
        nullif(trim(coalesce(elem.item->>'difficulty', '')), '') as difficulty,
        nullif(trim(coalesce(elem.item->>'id6_code', '')), '') as id6_code,
        coalesce(elem.item->>'stem', '') as stem,
        nullif(trim(coalesce(elem.item->>'image_url', '')), '') as image_url,
        case
          when elem.item->'options' is null or jsonb_typeof(elem.item->'options') = 'null'
            then null
          else elem.item->'options'
        end as options,
        nullif(trim(coalesce(elem.item->>'correct_answer', '')), '') as correct_answer,
        case
          when elem.item->>'raw_solution' is not null and length(trim(elem.item->>'raw_solution')) > 0
            then elem.item->>'raw_solution'
          else null
        end as raw_solution,
        case
          when jsonb_typeof(elem.item->'solution_steps') = 'array'
            then elem.item->'solution_steps'
          else '[]'::jsonb
        end as solution_steps
      from jsonb_array_elements(p_questions) with ordinality as elem(item, ord)
    )
    update public.exam_questions eq
    set
      order_index = inc.order_index,
      part_type = inc.part_type,
      max_points = inc.max_points,
      topic_code = inc.topic_code,
      difficulty = inc.difficulty,
      id6_code = inc.id6_code,
      stem = inc.stem,
      image_url = inc.image_url,
      options = inc.options,
      correct_answer = inc.correct_answer,
      raw_solution = inc.raw_solution,
      solution_steps = inc.solution_steps
    from incoming inc
    where eq.exam_id = p_exam_id
      and inc.incoming_id is not null
      and eq.id = inc.incoming_id;

    -- 3f. Chỉ khi đề CHƯA có bài nộp: DELETE câu bị bỏ TRƯỚC, rồi INSERT câu mới
    if not v_has_submissions then
      delete from public.exam_questions eq
      where eq.exam_id = p_exam_id
        and not exists (
          select 1
          from jsonb_array_elements(p_questions) as item
          where nullif(trim(coalesce(item->>'id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            and (trim(item->>'id'))::uuid = eq.id
        );

      with incoming as (
        select
          case
            when nullif(trim(coalesce(elem.item->>'id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then (trim(elem.item->>'id'))::uuid
            else null
          end as incoming_id,
          coalesce((elem.item->>'order_index')::integer, (elem.ord - 1)::integer) as order_index,
          case
            when elem.item->>'part_type' in ('mcq', 'true_false', 'short_answer', 'essay')
              then elem.item->>'part_type'
            else 'mcq'
          end as part_type,
          round(greatest(0, least(10, coalesce((elem.item->>'max_points')::numeric, 0.25))), 2)::numeric(4,2) as max_points,
          nullif(trim(coalesce(elem.item->>'topic_code', '')), '') as topic_code,
          nullif(trim(coalesce(elem.item->>'difficulty', '')), '') as difficulty,
          nullif(trim(coalesce(elem.item->>'id6_code', '')), '') as id6_code,
          coalesce(elem.item->>'stem', '') as stem,
          nullif(trim(coalesce(elem.item->>'image_url', '')), '') as image_url,
          case
            when elem.item->'options' is null or jsonb_typeof(elem.item->'options') = 'null'
              then null
            else elem.item->'options'
          end as options,
          nullif(trim(coalesce(elem.item->>'correct_answer', '')), '') as correct_answer,
          case
            when elem.item->>'raw_solution' is not null and length(trim(elem.item->>'raw_solution')) > 0
              then elem.item->>'raw_solution'
            else null
          end as raw_solution,
          case
            when jsonb_typeof(elem.item->'solution_steps') = 'array'
              then elem.item->'solution_steps'
            else '[]'::jsonb
          end as solution_steps
        from jsonb_array_elements(p_questions) with ordinality as elem(item, ord)
      )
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
        p_exam_id,
        inc.order_index,
        inc.part_type,
        inc.max_points,
        inc.topic_code,
        inc.difficulty,
        inc.id6_code,
        inc.stem,
        inc.image_url,
        inc.options,
        inc.correct_answer,
        inc.raw_solution,
        inc.solution_steps
      from incoming inc
      where inc.incoming_id is null
         or not exists (
           select 1
           from public.exam_questions eq
           where eq.exam_id = p_exam_id
             and eq.id = inc.incoming_id
         );
    end if;

    -- 3g. Tính lại tổng điểm và trộn an toàn vào scoring_config
    select round(coalesce(sum(q.max_points), 0), 2)
    into v_total_points
    from public.exam_questions q
    where q.exam_id = p_exam_id;

    v_next_scoring_config := v_base_scoring_config
      || jsonb_build_object('total_points', v_total_points);
  end if;

  -- 4. Cập nhật public.mock_exams trong cùng transaction (chỉ khi có trường cần đổi hoặc sync câu hỏi)
  if coalesce(p_sync_questions, false) or v_patch <> '{}'::jsonb then
    update public.mock_exams
    set
      title = case
        when v_patch ? 'title' then v_patch->>'title'
        else title
      end,
      grade = case
        when v_patch ? 'grade' then (v_patch->>'grade')::smallint
        else grade
      end,
      duration_minutes = case
        when v_patch ? 'duration_minutes' then (v_patch->>'duration_minutes')::integer
        else duration_minutes
      end,
      status = v_next_status,
      max_attempts = case
        when v_patch ? 'max_attempts'
          then nullif(trim(coalesce(v_patch->>'max_attempts', '')), '')::integer
        else max_attempts
      end,
      open_at = v_next_open_at,
      close_at = v_next_close_at,
      enable_proctoring = case
        when v_patch ? 'enable_proctoring' then (v_patch->>'enable_proctoring')::boolean
        else enable_proctoring
      end,
      max_tab_switches = case
        when v_patch ? 'max_tab_switches'
          then nullif(trim(coalesce(v_patch->>'max_tab_switches', '')), '')::integer
        else max_tab_switches
      end,
      answer_visibility_mode = v_next_visibility_mode,
      answer_visibility_after_attempts = v_next_after_attempts,
      scoring_config = v_next_scoring_config,
      published_at = v_next_published_at
    where id = p_exam_id
    returning * into v_updated;
  else
    v_updated := v_exam;
  end if;

  -- 5. Dựng payload mock_exams tường minh đủ 18 cột thực tế (001 + 005)
  v_exam_json := jsonb_build_object(
    'id', v_updated.id,
    'title', v_updated.title,
    'source_filename', v_updated.source_filename,
    'grade', v_updated.grade,
    'duration_minutes', v_updated.duration_minutes,
    'status', v_updated.status,
    'max_attempts', v_updated.max_attempts,
    'open_at', v_updated.open_at,
    'close_at', v_updated.close_at,
    'enable_proctoring', v_updated.enable_proctoring,
    'max_tab_switches', v_updated.max_tab_switches,
    'answer_visibility_mode', v_updated.answer_visibility_mode,
    'answer_visibility_after_attempts', v_updated.answer_visibility_after_attempts,
    'scoring_config', v_updated.scoring_config,
    'created_by', v_updated.created_by,
    'published_at', v_updated.published_at,
    'created_at', v_updated.created_at,
    'updated_at', v_updated.updated_at
  );

  -- 6. CHỈ truy vấn và trả mảng exam_questions (15 cột thực tế) khi p_sync_questions = true
  if coalesce(p_sync_questions, false) then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', q.id,
          'exam_id', q.exam_id,
          'order_index', q.order_index,
          'part_type', q.part_type,
          'max_points', q.max_points,
          'topic_code', q.topic_code,
          'difficulty', q.difficulty,
          'id6_code', q.id6_code,
          'stem', q.stem,
          'image_url', q.image_url,
          'options', q.options,
          'correct_answer', q.correct_answer,
          'raw_solution', q.raw_solution,
          'solution_steps', q.solution_steps,
          'created_at', q.created_at
        )
        order by q.order_index asc, q.id asc
      ),
      '[]'::jsonb
    )
    into v_questions_json
    from public.exam_questions q
    where q.exam_id = p_exam_id;
  end if;

  return query select v_exam_json, v_questions_json;
end;
$$;

revoke all on function public.sync_exam_with_questions_atomic(uuid, jsonb, boolean, jsonb)
  from public, anon, authenticated;
grant execute on function public.sync_exam_with_questions_atomic(uuid, jsonb, boolean, jsonb)
  to service_role;

-- -----------------------------------------------------------------------------
-- 2. P1 #6: RPC Gom đầy đủ storage_path ảnh tự luận của học sinh (tránh cắt 1.000 dòng)
-- -----------------------------------------------------------------------------
create or replace function public.get_student_essay_storage_paths(
  p_student_id uuid
)
returns text[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    array_agg(distinct ei.storage_path order by ei.storage_path),
    '{}'::text[]
  )
  from public.essay_images ei
  join public.exam_submissions es on es.id = ei.submission_id
  where es.student_id = p_student_id
    and ei.storage_path is not null
    and length(trim(ei.storage_path)) > 0;
$$;

revoke all on function public.get_student_essay_storage_paths(uuid)
  from public, anon, authenticated;
grant execute on function public.get_student_essay_storage_paths(uuid)
  to service_role;

notify pgrst, 'reload schema';
