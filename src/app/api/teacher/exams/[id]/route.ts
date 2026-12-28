import { NextResponse } from "next/server";
import { isUuid, requireTeacher } from "../../_auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseId6, validateId6 } from "@/lib/curriculum/kntt";
import { normalizeSolutionSteps } from "@/lib/latex/steps";
import type {
  AnswerVisibilityMode,
  DifficultyLevel,
  ExamStatus,
  Json,
  QuestionPartType,
  ScoringConfig,
  SolutionStep,
  TablesUpdate,
} from "@/types/database";

type RouteContext = { params: Promise<{ id: string }> };

const VALID_PARTS = new Set<QuestionPartType>([
  "mcq",
  "true_false",
  "short_answer",
  "essay",
]);
const VALID_DIFFS = new Set<DifficultyLevel>(["B", "H", "V"]);
const VALID_STATUSES = new Set<ExamStatus>(["draft", "published", "closed"]);
const VALID_ANSWER_VISIBILITY = new Set<AnswerVisibilityMode>([
  "after_close",
  "after_submit",
  "after_n_attempts",
]);

interface QuestionPatchItem {
  id?: string;
  order_index?: number;
  part_type?: string;
  max_points?: number;
  topic_code?: string | null;
  difficulty?: string | null;
  id6_code?: string | null;
  stem?: string;
  image_url?: string | null;
  options?: Json | null;
  correct_answer?: string | null;
  raw_solution?: string | null;
  solution_steps?: Array<SolutionStep | string>;
}

export async function GET(_request: Request, context: RouteContext) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return NextResponse.json(
      { error: "Mã đề thi không hợp lệ." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  const [{ data: exam, error: examError }, { data: questions, error: qError }] =
    await Promise.all([
      admin.from("mock_exams").select("*").eq("id", id).maybeSingle(),
      admin
        .from("exam_questions")
        .select("*")
        .eq("exam_id", id)
        .order("order_index", { ascending: true }),
    ]);

  if (examError || !exam) {
    return NextResponse.json(
      { error: "Không tìm thấy đề thi thử." },
      { status: 404 },
    );
  }

  if (qError) {
    return NextResponse.json(
      { error: "Không thể tải danh sách câu hỏi." },
      { status: 500 },
    );
  }

  return NextResponse.json({
    exam,
    questions: questions ?? [],
  });
}

function normalizeCodeFields(q: QuestionPatchItem) {
  let id6Code: string | null = null;
  let topicCode: string | null = null;
  let difficulty: DifficultyLevel | null = null;

  const candidate = (q.id6_code ?? "").trim().toUpperCase();
  if (candidate && validateId6(candidate)) {
    const parsed = parseId6(candidate);
    if (parsed) {
      id6Code = parsed.id6;
      topicCode = parsed.topicCode;
      difficulty = parsed.difficulty;
    }
  } else {
    const rawTopic = (q.topic_code ?? "").trim().toUpperCase();
    const rawDiff = (q.difficulty ?? "").trim().toUpperCase();
    if (rawTopic && VALID_DIFFS.has(rawDiff as DifficultyLevel)) {
      const combined = `${rawTopic}${rawDiff}`;
      if (validateId6(combined)) {
        const parsed = parseId6(combined);
        if (parsed) {
          id6Code = parsed.id6;
          topicCode = parsed.topicCode;
          difficulty = parsed.difficulty;
        }
      }
    }
  }

  return { id6Code, topicCode, difficulty };
}

export async function PATCH(request: Request, context: RouteContext) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return NextResponse.json(
      { error: "Mã đề thi không hợp lệ." },
      { status: 400 },
    );
  }

  let body: {
    title?: unknown;
    grade?: unknown;
    duration_minutes?: unknown;
    status?: unknown;
    max_attempts?: unknown;
    open_at?: unknown;
    close_at?: unknown;
    enable_proctoring?: unknown;
    max_tab_switches?: unknown;
    answer_visibility_mode?: unknown;
    answer_visibility_after_attempts?: unknown;
    scoring_config?: ScoringConfig;
    questions?: QuestionPatchItem[];
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu cập nhật đề thi không hợp lệ." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  const hasQuestionsPatch = Array.isArray(body.questions);

  const [{ data: existingExam }, existingQuestionsRes] = await Promise.all([
    admin.from("mock_exams").select("*").eq("id", id).maybeSingle(),
    hasQuestionsPatch
      ? admin.from("exam_questions").select("id").eq("exam_id", id)
      : Promise.resolve({ data: null }),
  ]);

  if (!existingExam) {
    return NextResponse.json(
      { error: "Không tìm thấy đề thi thử." },
      { status: 404 },
    );
  }

  const examPatch: TablesUpdate<"mock_exams"> = {};

  if (body.title !== undefined) {
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title || title.length > 200) {
      return NextResponse.json(
        { error: "Tiêu đề đề thi phải từ 1 đến 200 ký tự." },
        { status: 400 },
      );
    }
    examPatch.title = title;
  }

  if (body.grade !== undefined) {
    const grade = Number(body.grade);
    if (grade !== 10 && grade !== 11 && grade !== 12) {
      return NextResponse.json(
        { error: "Khối lớp phải là 10, 11 hoặc 12." },
        { status: 400 },
      );
    }
    examPatch.grade = grade;
  }

  if (body.duration_minutes !== undefined) {
    const dur = Number(body.duration_minutes);
    if (!Number.isFinite(dur) || dur < 1 || dur > 360) {
      return NextResponse.json(
        { error: "Thời gian làm bài phải từ 1 đến 360 phút." },
        { status: 400 },
      );
    }
    examPatch.duration_minutes = Math.round(dur);
  }

  if (body.status !== undefined) {
    if (!VALID_STATUSES.has(body.status as ExamStatus)) {
      return NextResponse.json(
        { error: "Trạng thái đề thi không hợp lệ." },
        { status: 400 },
      );
    }
    examPatch.status = body.status as ExamStatus;
    if (body.status === "published" && !existingExam.published_at) {
      examPatch.published_at = new Date().toISOString();
    }
  }

  if (body.max_attempts !== undefined) {
    if (body.max_attempts === null || body.max_attempts === "") {
      examPatch.max_attempts = null;
    } else {
      const ma = Number(body.max_attempts);
      if (!Number.isInteger(ma) || ma < 1) {
        return NextResponse.json(
          { error: "Số lượt tối đa phải là số nguyên dương hoặc để trống." },
          { status: 400 },
        );
      }
      examPatch.max_attempts = ma;
    }
  }

  let nextOpenAt = existingExam.open_at;
  if (body.open_at !== undefined) {
    nextOpenAt =
      typeof body.open_at === "string" && body.open_at.trim()
        ? new Date(body.open_at).toISOString()
        : null;
    examPatch.open_at = nextOpenAt;
  }

  let nextCloseAt = existingExam.close_at;
  if (body.close_at !== undefined) {
    nextCloseAt =
      typeof body.close_at === "string" && body.close_at.trim()
        ? new Date(body.close_at).toISOString()
        : null;
    examPatch.close_at = nextCloseAt;
  }

  if (
    nextOpenAt &&
    nextCloseAt &&
    new Date(nextCloseAt) <= new Date(nextOpenAt)
  ) {
    return NextResponse.json(
      { error: "Thời gian đóng đề phải sau thời gian mở đề." },
      { status: 400 },
    );
  }

  if (body.enable_proctoring !== undefined) {
    examPatch.enable_proctoring = Boolean(body.enable_proctoring);
  }

  if (body.max_tab_switches !== undefined) {
    if (
      body.max_tab_switches === null ||
      body.max_tab_switches === "" ||
      Number(body.max_tab_switches) === 0
    ) {
      examPatch.max_tab_switches = null;
    } else {
      const mts = Number(body.max_tab_switches);
      if (!Number.isInteger(mts) || mts < 0) {
        return NextResponse.json(
          {
            error:
              "Số lần rời tab tối đa phải là số nguyên dương (hoặc để trống / 0 = chỉ cảnh báo).",
          },
          { status: 400 },
        );
      }
      examPatch.max_tab_switches = mts;
    }
  }

  let nextVisibilityMode = existingExam.answer_visibility_mode as AnswerVisibilityMode;
  if (body.answer_visibility_mode !== undefined) {
    if (
      !VALID_ANSWER_VISIBILITY.has(
        body.answer_visibility_mode as AnswerVisibilityMode,
      )
    ) {
      return NextResponse.json(
        { error: "Chế độ quyền xem đáp án không hợp lệ." },
        { status: 400 },
      );
    }
    nextVisibilityMode = body.answer_visibility_mode as AnswerVisibilityMode;
    examPatch.answer_visibility_mode = nextVisibilityMode;
  }

  let nextAfterAttempts = existingExam.answer_visibility_after_attempts;
  if (body.answer_visibility_after_attempts !== undefined) {
    if (
      body.answer_visibility_after_attempts === null ||
      body.answer_visibility_after_attempts === ""
    ) {
      nextAfterAttempts = null;
    } else {
      const parsedN = Number(body.answer_visibility_after_attempts);
      if (!Number.isInteger(parsedN) || parsedN < 1) {
        return NextResponse.json(
          {
            error:
              "Số lượt hoàn thành tối thiểu phải là số nguyên dương (≥ 1).",
          },
          { status: 400 },
        );
      }
      nextAfterAttempts = parsedN;
    }
    examPatch.answer_visibility_after_attempts = nextAfterAttempts;
  }

  if (nextVisibilityMode === "after_n_attempts") {
    if (
      nextAfterAttempts === null ||
      !Number.isInteger(nextAfterAttempts) ||
      nextAfterAttempts < 1
    ) {
      return NextResponse.json(
        {
          error:
            "Vui lòng nhập số lượt làm bài tối thiểu (>= 1) khi chọn mở đáp án sau n lượt.",
        },
        { status: 400 },
      );
    }
    examPatch.answer_visibility_after_attempts = nextAfterAttempts;
  } else if (
    body.answer_visibility_mode !== undefined ||
    body.answer_visibility_after_attempts !== undefined
  ) {
    examPatch.answer_visibility_after_attempts = null;
  }

  if (body.scoring_config !== undefined) {
    examPatch.scoring_config = body.scoring_config as unknown as NonNullable<Json>;
  }

  // Sync questions with bulk upsert / insert / delete while preserving existing question UUIDs
  if (hasQuestionsPatch && Array.isArray(body.questions)) {
    const existingIds = new Set(
      (existingQuestionsRes.data ?? []).map((q) => q.id),
    );
    const keptIds = new Set<string>();
    const rowsToUpsert: Array<{
      id: string;
      exam_id: string;
      order_index: number;
      part_type: QuestionPartType;
      max_points: number;
      topic_code: string | null;
      difficulty: DifficultyLevel | null;
      id6_code: string | null;
      stem: string;
      image_url: string | null;
      options: Json | null;
      correct_answer: string | null;
      raw_solution: string | null;
      solution_steps: NonNullable<Json>;
    }> = [];
    const rowsToInsert: Array<{
      exam_id: string;
      order_index: number;
      part_type: QuestionPartType;
      max_points: number;
      topic_code: string | null;
      difficulty: DifficultyLevel | null;
      id6_code: string | null;
      stem: string;
      image_url: string | null;
      options: Json | null;
      correct_answer: string | null;
      raw_solution: string | null;
      solution_steps: NonNullable<Json>;
    }> = [];
    let totalPoints = 0;

    for (let i = 0; i < body.questions.length; i++) {
      const q = body.questions[i];
      const partType: QuestionPartType = VALID_PARTS.has(
        q.part_type as QuestionPartType,
      )
        ? (q.part_type as QuestionPartType)
        : "mcq";

      const rawMax = Number(q.max_points);
      const maxPoints =
        Number.isFinite(rawMax) && rawMax >= 0 && rawMax <= 10 ? rawMax : 0.25;
      totalPoints += maxPoints;

      const { id6Code, topicCode, difficulty } = normalizeCodeFields(q);
      const steps = normalizeSolutionSteps(q.solution_steps);

      const rowData = {
        exam_id: id,
        order_index: i,
        part_type: partType,
        max_points: Number(maxPoints.toFixed(2)),
        topic_code: topicCode,
        difficulty,
        id6_code: id6Code,
        stem: typeof q.stem === "string" ? q.stem : "",
        image_url:
          typeof q.image_url === "string" && q.image_url.trim()
            ? q.image_url.trim()
            : null,
        options: (q.options ?? null) as Json | null,
        correct_answer:
          typeof q.correct_answer === "string" && q.correct_answer.trim()
            ? q.correct_answer.trim()
            : null,
        raw_solution:
          typeof q.raw_solution === "string" && q.raw_solution.trim()
            ? q.raw_solution
            : null,
        solution_steps: steps as unknown as NonNullable<Json>,
      };

      if (q.id && isUuid(q.id) && existingIds.has(q.id)) {
        keptIds.add(q.id);
        rowsToUpsert.push({ id: q.id, ...rowData });
      } else {
        rowsToInsert.push(rowData);
      }
    }

    const toDelete = [...existingIds].filter((qid) => !keptIds.has(qid));
    const [upsertRes, insertRes, deleteRes] = await Promise.all([
      rowsToUpsert.length > 0
        ? admin
            .from("exam_questions")
            .upsert(rowsToUpsert, { onConflict: "id" })
        : Promise.resolve({ error: null }),
      rowsToInsert.length > 0
        ? admin.from("exam_questions").insert(rowsToInsert)
        : Promise.resolve({ error: null }),
      toDelete.length > 0
        ? admin
            .from("exam_questions")
            .delete()
            .eq("exam_id", id)
            .in("id", toDelete)
        : Promise.resolve({ error: null }),
    ]);

    if (upsertRes.error) {
      return NextResponse.json(
        { error: "Lỗi cập nhật danh sách câu hỏi." },
        { status: 500 },
      );
    }
    if (insertRes.error) {
      return NextResponse.json(
        { error: "Lỗi thêm mới câu hỏi." },
        { status: 500 },
      );
    }
    if (deleteRes.error) {
      return NextResponse.json(
        { error: "Không thể xóa câu hỏi đã bỏ." },
        { status: 500 },
      );
    }

    const currentScoring =
      (examPatch.scoring_config as ScoringConfig | undefined) ??
      (existingExam.scoring_config as ScoringConfig) ??
      {};
    examPatch.scoring_config = {
      ...currentScoring,
      total_points: Number(totalPoints.toFixed(2)),
    } as unknown as NonNullable<Json>;
  }

  let updatedExam = existingExam;
  const [examUpdateRes, questionsRes] = await Promise.all([
    Object.keys(examPatch).length > 0
      ? admin
          .from("mock_exams")
          .update(examPatch)
          .eq("id", id)
          .select("*")
          .single()
      : Promise.resolve({ data: existingExam, error: null }),
    admin
      .from("exam_questions")
      .select("*")
      .eq("exam_id", id)
      .order("order_index", { ascending: true }),
  ]);

  if (examUpdateRes.error || !examUpdateRes.data) {
    return NextResponse.json(
      { error: "Không thể cập nhật thông tin đề thi." },
      { status: 500 },
    );
  }
  updatedExam = examUpdateRes.data;

  return NextResponse.json({
    exam: updatedExam,
    questions: questionsRes.data ?? [],
  });
}

export async function DELETE(_request: Request, context: RouteContext) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return NextResponse.json(
      { error: "Mã đề thi không hợp lệ." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();

  // Best-effort cleanup of essay submission images in Storage
  const { data: subs } = await admin
    .from("exam_submissions")
    .select("id")
    .eq("exam_id", id);
  const subIds = (subs ?? []).map((s) => s.id);
  if (subIds.length > 0) {
    const { data: imgs } = await admin
      .from("essay_images")
      .select("storage_path")
      .in("submission_id", subIds);
    const paths = (imgs ?? []).map((img) => img.storage_path).filter(Boolean);
    for (let i = 0; i < paths.length; i += 100) {
      await admin.storage
        .from("essay-submissions")
        .remove(paths.slice(i, i + 100));
    }
  }

  const { error } = await admin.from("mock_exams").delete().eq("id", id);
  if (error) {
    return NextResponse.json(
      { error: "Không thể xóa đề thi thử." },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true });
}
