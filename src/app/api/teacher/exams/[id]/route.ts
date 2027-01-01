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
} from "@/types/database";

type RouteContext = { params: Promise<{ id: string }> };

const MOCK_EXAM_SELECT_COLUMNS =
  "id, title, source_filename, grade, duration_minutes, status, max_attempts, open_at, close_at, enable_proctoring, max_tab_switches, answer_visibility_mode, answer_visibility_after_attempts, scoring_config, created_by, published_at, created_at, updated_at";

const EXAM_QUESTION_SELECT_COLUMNS =
  "id, exam_id, order_index, part_type, max_points, topic_code, difficulty, id6_code, stem, image_url, options, correct_answer, raw_solution, solution_steps, created_at";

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

interface NormalizedQuestionPayload {
  id: string | null;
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
}

function parseOptionalIsoDate(
  value: unknown,
): { ok: true; iso: string | null } | { ok: false } {
  if (value === null || value === "") {
    return { ok: true, iso: null };
  }
  if (typeof value !== "string") {
    return { ok: false };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { ok: true, iso: null };
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return { ok: false };
  }
  return { ok: true, iso: parsed.toISOString() };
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
      admin
        .from("mock_exams")
        .select(MOCK_EXAM_SELECT_COLUMNS)
        .eq("id", id)
        .maybeSingle(),
      admin
        .from("exam_questions")
        .select(EXAM_QUESTION_SELECT_COLUMNS)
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

  const hasQuestionsPatch = Array.isArray(body.questions);
  const examPatch: Record<string, Json | undefined> = {};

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

  let parsedOpenAt: string | null | undefined;
  if (body.open_at !== undefined) {
    const parsed = parseOptionalIsoDate(body.open_at);
    if (!parsed.ok) {
      return NextResponse.json(
        { error: "Thời gian mở đề không hợp lệ." },
        { status: 400 },
      );
    }
    parsedOpenAt = parsed.iso;
    examPatch.open_at = parsed.iso;
  }

  let parsedCloseAt: string | null | undefined;
  if (body.close_at !== undefined) {
    const parsed = parseOptionalIsoDate(body.close_at);
    if (!parsed.ok) {
      return NextResponse.json(
        { error: "Thời gian đóng đề không hợp lệ." },
        { status: 400 },
      );
    }
    parsedCloseAt = parsed.iso;
    examPatch.close_at = parsed.iso;
  }

  if (
    parsedOpenAt &&
    parsedCloseAt &&
    new Date(parsedCloseAt) <= new Date(parsedOpenAt)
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

  let parsedVisibilityMode: AnswerVisibilityMode | undefined;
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
    parsedVisibilityMode = body.answer_visibility_mode as AnswerVisibilityMode;
    examPatch.answer_visibility_mode = parsedVisibilityMode;
  }

  let parsedAfterAttempts: number | null | undefined;
  if (body.answer_visibility_after_attempts !== undefined) {
    if (
      body.answer_visibility_after_attempts === null ||
      body.answer_visibility_after_attempts === ""
    ) {
      parsedAfterAttempts = null;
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
      parsedAfterAttempts = parsedN;
    }
    examPatch.answer_visibility_after_attempts = parsedAfterAttempts;
  }

  if (
    parsedVisibilityMode === "after_n_attempts" &&
    parsedAfterAttempts !== undefined &&
    (parsedAfterAttempts === null || parsedAfterAttempts < 1)
  ) {
    return NextResponse.json(
      {
        error:
          "Vui lòng nhập số lượt làm bài tối thiểu (>= 1) khi chọn mở đáp án sau n lượt.",
      },
      { status: 400 },
    );
  }

  if (body.scoring_config !== undefined) {
    if (
      !body.scoring_config ||
      typeof body.scoring_config !== "object" ||
      Array.isArray(body.scoring_config)
    ) {
      return NextResponse.json(
        { error: "Cấu hình thang điểm không hợp lệ." },
        { status: 400 },
      );
    }
    examPatch.scoring_config = body.scoring_config as unknown as NonNullable<Json>;
  }

  let normalizedQuestions: NormalizedQuestionPayload[] = [];
  if (hasQuestionsPatch && Array.isArray(body.questions)) {
    const seenIds = new Set<string>();
    normalizedQuestions = [];

    for (let i = 0; i < body.questions.length; i++) {
      const q = body.questions[i];
      if (!q || typeof q !== "object") {
        return NextResponse.json(
          { error: "Danh sách câu hỏi gửi lên không hợp lệ." },
          { status: 400 },
        );
      }

      let questionId: string | null = null;
      if (typeof q.id === "string" && q.id.trim()) {
        const trimmedId = q.id.trim();
        if (isUuid(trimmedId)) {
          const lowerId = trimmedId.toLowerCase();
          if (seenIds.has(lowerId)) {
            return NextResponse.json(
              {
                error:
                  "Danh sách câu hỏi gửi lên không hợp lệ hoặc bị trùng mã câu hỏi.",
              },
              { status: 400 },
            );
          }
          seenIds.add(lowerId);
          questionId = trimmedId;
        }
      }

      const partType: QuestionPartType = VALID_PARTS.has(
        q.part_type as QuestionPartType,
      )
        ? (q.part_type as QuestionPartType)
        : "mcq";

      const rawMax = Number(q.max_points);
      const maxPoints =
        Number.isFinite(rawMax) && rawMax >= 0 && rawMax <= 10 ? rawMax : 0.25;

      const { id6Code, topicCode, difficulty } = normalizeCodeFields(q);
      const steps = normalizeSolutionSteps(q.solution_steps);

      normalizedQuestions.push({
        id: questionId,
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
      });
    }
  }

  const admin = createAdminClient();
  const { data: rpcRows, error: rpcError } = await admin.rpc(
    "sync_exam_with_questions_atomic",
    {
      p_exam_id: id,
      p_exam_patch: examPatch as unknown as Json,
      p_sync_questions: hasQuestionsPatch,
      p_questions: (hasQuestionsPatch ? normalizedQuestions : []) as unknown as Json,
    },
  );

  if (rpcError) {
    const code = rpcError.code ?? "";
    const msg = rpcError.message ?? "";

    if (code === "P0010" || msg.includes("EXAM_NOT_FOUND")) {
      return NextResponse.json(
        { error: "Không tìm thấy đề thi thử." },
        { status: 404 },
      );
    }

    if (
      code === "P0011" ||
      msg.includes("EXAM_HAS_SUBMISSIONS_CANNOT_DELETE_QUESTIONS")
    ) {
      return NextResponse.json(
        {
          error:
            "Đề thi đã có học sinh nộp bài nên không thể xóa câu hỏi hiện hữu (tránh mất dữ liệu bài làm và ảnh tự luận). Bạn vẫn có thể sửa nội dung câu hỏi hoặc cập nhật lịch/trạng thái đề.",
        },
        { status: 409 },
      );
    }

    if (
      code === "P0012" ||
      msg.includes("EXAM_HAS_SUBMISSIONS_CANNOT_CHANGE_PART_TYPE")
    ) {
      return NextResponse.json(
        {
          error:
            "Đề thi đã có học sinh nộp bài nên không thể đổi dạng câu hỏi hiện hữu (trắc nghiệm / đúng-sai / trả lời ngắn / tự luận).",
        },
        { status: 409 },
      );
    }

    if (
      code === "P0013" ||
      msg.includes("EXAM_HAS_SUBMISSIONS_CANNOT_ADD_QUESTIONS")
    ) {
      return NextResponse.json(
        {
          error:
            "Đề thi đã có học sinh nộp bài nên không thể thêm câu hỏi mới (tránh làm lệch tổng điểm thang 10 và thống kê các bài đã nộp).",
        },
        { status: 409 },
      );
    }

    if (
      code === "P0014" ||
      msg.includes("EXAM_HAS_SUBMISSIONS_CANNOT_REORDER_QUESTIONS")
    ) {
      return NextResponse.json(
        {
          error:
            "Đề thi đã có học sinh nộp bài nên không thể thay đổi thứ tự các câu hỏi hiện hữu.",
        },
        { status: 409 },
      );
    }

    if (code === "P0015" || msg.includes("INVALID_EXAM_SCHEDULE")) {
      return NextResponse.json(
        { error: "Thời gian đóng đề phải sau thời gian mở đề." },
        { status: 400 },
      );
    }

    if (code === "P0016" || msg.includes("INVALID_ANSWER_VISIBILITY")) {
      return NextResponse.json(
        {
          error:
            "Vui lòng nhập số lượt làm bài tối thiểu (>= 1) khi chọn mở đáp án sau n lượt.",
        },
        { status: 400 },
      );
    }

    if (code === "P0017" || msg.includes("INVALID_QUESTIONS_PAYLOAD")) {
      return NextResponse.json(
        {
          error:
            "Danh sách câu hỏi gửi lên không hợp lệ hoặc bị trùng mã câu hỏi.",
        },
        { status: 400 },
      );
    }

    console.error(
      "[teacher/exams/patch] sync_exam_with_questions_atomic error:",
      rpcError,
    );
    return NextResponse.json(
      { error: "Không thể cập nhật thông tin đề thi." },
      { status: 500 },
    );
  }

  const synced = Array.isArray(rpcRows) ? rpcRows[0] : null;
  if (!synced?.exam) {
    return NextResponse.json(
      { error: "Không thể cập nhật thông tin đề thi." },
      { status: 500 },
    );
  }

  if (hasQuestionsPatch) {
    return NextResponse.json({
      exam: synced.exam,
      questions: Array.isArray(synced.questions) ? synced.questions : [],
    });
  }

  return NextResponse.json({
    exam: synced.exam,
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
