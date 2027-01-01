import { NextResponse } from "next/server";
import { requireTeacher } from "../_auth";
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

interface QuestionInput {
  orderIndex?: number;
  partType?: string;
  maxPoints?: number;
  topicCode?: string | null;
  difficulty?: string | null;
  id6Code?: string | null;
  stem?: string;
  imageUrl?: string | null;
  options?: Json | null;
  correctAnswer?: string | null;
  rawSolution?: string | null;
  solutionSteps?: Array<SolutionStep | string>;
}

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const OPTIONS_MODE_LIMIT = 1000;

function parsePositiveInt(raw: string | null, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : fallback;
}

function escapeIlikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export async function GET(request: Request) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const mode = url.searchParams.get("mode")?.trim() || "";
  const admin = createAdminClient();

  // Lightweight options list for dropdowns (e.g. SubmissionsTab filter)
  if (mode === "options") {
    const { data, error } = await admin
      .from("mock_exams")
      .select("id, title, grade, status")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(OPTIONS_MODE_LIMIT);

    if (error) {
      return NextResponse.json(
        { error: "Không thể tải danh sách đề thi." },
        { status: 500 },
      );
    }

    return NextResponse.json({ exams: data ?? [] });
  }

  const statusParam = url.searchParams.get("status")?.trim() || "";
  const gradeParam = url.searchParams.get("grade")?.trim() || "";
  const searchRaw = url.searchParams.get("q")?.trim().slice(0, 120) || "";
  const page = parsePositiveInt(url.searchParams.get("page"), 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    parsePositiveInt(url.searchParams.get("pageSize"), DEFAULT_PAGE_SIZE),
  );

  const requestedStatuses = statusParam
    ? [
        ...new Set(
          statusParam
            .split(",")
            .map((s) => s.trim())
            .filter((s): s is ExamStatus => VALID_STATUSES.has(s as ExamStatus)),
        ),
      ]
    : [];

  const gradeNum =
    gradeParam === "10" || gradeParam === "11" || gradeParam === "12"
      ? Number(gradeParam)
      : null;

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = admin
    .from("mock_exams")
    .select(
      "id, title, source_filename, grade, duration_minutes, status, max_attempts, open_at, close_at, enable_proctoring, max_tab_switches, answer_visibility_mode, answer_visibility_after_attempts, scoring_config, created_by, created_at, published_at, updated_at",
      { count: "exact" },
    )
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to);

  if (requestedStatuses.length === 1) {
    query = query.eq("status", requestedStatuses[0]);
  } else if (requestedStatuses.length > 1) {
    query = query.in("status", requestedStatuses);
  }

  if (gradeNum !== null) {
    query = query.eq("grade", gradeNum);
  }

  if (searchRaw) {
    query = query.ilike("title", `%${escapeIlikePattern(searchRaw)}%`);
  }

  const [
    { data: exams, error: examsError, count: totalCount },
    { data: statusCountRows, error: countsError },
  ] = await Promise.all([query, admin.rpc("get_exam_status_counts")]);

  if (examsError) {
    return NextResponse.json(
      { error: "Không thể tải danh sách đề thi thử." },
      { status: 500 },
    );
  }

  if (countsError) {
    console.error("[exams] get_exam_status_counts error:", countsError);
  }

  const examList = exams ?? [];
  const total = totalCount ?? 0;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);

  const countRow = statusCountRows?.[0];
  const draftCount = Number(countRow?.draft_count ?? 0);
  const publishedCount = Number(countRow?.published_count ?? 0);
  const closedCount = Number(countRow?.closed_count ?? 0);
  const allCount = Number(
    countRow?.total_count ?? draftCount + publishedCount + closedCount,
  );

  const aggMap = new Map<
    string,
    {
      q_total: number;
      q_mcq: number;
      q_true_false: number;
      q_short_answer: number;
      q_essay: number;
      total_points: number;
      sub_total: number;
      sub_pending_essay: number;
      sub_graded: number;
      avg_score: number | null;
      warning_count: number;
    }
  >();

  // Short-circuit: skip RPC when the current page has 0 exams
  if (examList.length > 0) {
    const examIds = examList.map((e) => e.id);
    const { data: aggRows, error: aggError } = await admin.rpc(
      "get_exam_list_aggregates",
      { p_exam_ids: examIds },
    );

    if (aggError) {
      console.error("[exams] get_exam_list_aggregates error:", aggError);
      return NextResponse.json(
        { error: "Không thể tải thống kê tổng hợp của danh sách đề thi." },
        { status: 500 },
      );
    }

    for (const row of aggRows ?? []) {
      const subGraded = Number(row.sub_graded ?? 0);
      const rawPoints = Number(row.total_points ?? 0);
      const rawAvg =
        subGraded > 0 && row.avg_score !== null && row.avg_score !== undefined
          ? Number(row.avg_score)
          : null;

      aggMap.set(row.exam_id, {
        q_total: Number(row.q_total ?? 0),
        q_mcq: Number(row.q_mcq ?? 0),
        q_true_false: Number(row.q_true_false ?? 0),
        q_short_answer: Number(row.q_short_answer ?? 0),
        q_essay: Number(row.q_essay ?? 0),
        total_points: Number.isFinite(rawPoints) ? rawPoints : 0,
        sub_total: Number(row.sub_total ?? 0),
        sub_pending_essay: Number(row.sub_pending_essay ?? 0),
        sub_graded: subGraded,
        avg_score: rawAvg !== null && Number.isFinite(rawAvg) ? rawAvg : null,
        warning_count: Number(row.warning_count ?? 0),
      });
    }
  }

  return NextResponse.json({
    exams: examList.map((exam) => {
      const agg = aggMap.get(exam.id);
      return {
        ...exam,
        question_counts: {
          total: agg?.q_total ?? 0,
          mcq: agg?.q_mcq ?? 0,
          true_false: agg?.q_true_false ?? 0,
          short_answer: agg?.q_short_answer ?? 0,
          essay: agg?.q_essay ?? 0,
          totalPoints: agg?.total_points ?? 0,
        },
        submission_counts: {
          total: agg?.sub_total ?? 0,
          pending_essay: agg?.sub_pending_essay ?? 0,
          graded: agg?.sub_graded ?? 0,
          avg_score: agg?.avg_score ?? null,
          warning_count: agg?.warning_count ?? 0,
        },
      };
    }),
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
    },
    counts: {
      draft: draftCount,
      published: publishedCount,
      closed: closedCount,
      published_or_closed: publishedCount + closedCount,
      all: allCount,
    },
  });
}

const CLIENT_REQUEST_KEY_REGEX = /^[A-Za-z0-9_-]{8,128}$/;

function normalizeQuestionPayload(
  q: QuestionInput,
  fallbackIndex: number,
) {
  const partType: QuestionPartType = VALID_PARTS.has(
    q.partType as QuestionPartType,
  )
    ? (q.partType as QuestionPartType)
    : "mcq";

  const defaultMax =
    partType === "mcq"
      ? 0.25
      : partType === "true_false"
        ? 1
        : partType === "short_answer"
          ? 0.5
          : 1;

  const rawMax = Number(q.maxPoints);
  const maxPoints =
    Number.isFinite(rawMax) && rawMax >= 0 && rawMax <= 10 ? rawMax : defaultMax;

  let id6Code: string | null = null;
  let topicCode: string | null = null;
  let difficulty: DifficultyLevel | null = null;

  const candidateId6 = (q.id6Code ?? "").trim().toUpperCase();
  if (candidateId6 && validateId6(candidateId6)) {
    const parsed = parseId6(candidateId6);
    if (parsed) {
      id6Code = parsed.id6;
      topicCode = parsed.topicCode;
      difficulty = parsed.difficulty;
    }
  } else {
    const rawTopic = (q.topicCode ?? "").trim().toUpperCase();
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

  const steps = normalizeSolutionSteps(q.solutionSteps);

  return {
    order_index:
      typeof q.orderIndex === "number" && Number.isFinite(q.orderIndex)
        ? q.orderIndex
        : fallbackIndex,
    part_type: partType,
    max_points: Number(maxPoints.toFixed(2)),
    topic_code: topicCode,
    difficulty,
    id6_code: id6Code,
    stem: typeof q.stem === "string" ? q.stem : "",
    image_url:
      typeof q.imageUrl === "string" && q.imageUrl.trim()
        ? q.imageUrl.trim()
        : null,
    options: (q.options ?? null) as Json | null,
    correct_answer:
      typeof q.correctAnswer === "string" && q.correctAnswer.trim()
        ? q.correctAnswer.trim()
        : null,
    raw_solution:
      typeof q.rawSolution === "string" && q.rawSolution.trim()
        ? q.rawSolution
        : null,
    solution_steps: steps as unknown as NonNullable<Json>,
  };
}

export async function POST(request: Request) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  let body: {
    title?: unknown;
    sourceFilename?: unknown;
    grade?: unknown;
    durationMinutes?: unknown;
    status?: unknown;
    maxAttempts?: unknown;
    openAt?: unknown;
    closeAt?: unknown;
    enableProctoring?: unknown;
    maxTabSwitches?: unknown;
    answerVisibilityMode?: unknown;
    answerVisibilityAfterAttempts?: unknown;
    scoringConfig?: ScoringConfig;
    questions?: QuestionInput[];
    clientRequestKey?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu đề thi không hợp lệ." },
      { status: 400 },
    );
  }

  let clientRequestKey: string | null = null;
  if (
    body.clientRequestKey !== undefined &&
    body.clientRequestKey !== null &&
    body.clientRequestKey !== ""
  ) {
    if (typeof body.clientRequestKey !== "string") {
      return NextResponse.json(
        { error: "Mã chống tạo trùng đề thi không hợp lệ." },
        { status: 400 },
      );
    }
    const trimmedKey = body.clientRequestKey.trim();
    if (!CLIENT_REQUEST_KEY_REGEX.test(trimmedKey)) {
      return NextResponse.json(
        { error: "Mã chống tạo trùng đề thi không đúng định dạng." },
        { status: 400 },
      );
    }
    clientRequestKey = trimmedKey;
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const gradeNum = Number(body.grade);
  const durationMinutes = Number(body.durationMinutes ?? 90);
  const status: ExamStatus = VALID_STATUSES.has(body.status as ExamStatus)
    ? (body.status as ExamStatus)
    : "draft";

  if (!title || title.length > 200) {
    return NextResponse.json(
      { error: "Tiêu đề đề thi phải từ 1 đến 200 ký tự." },
      { status: 400 },
    );
  }

  if (gradeNum !== 10 && gradeNum !== 11 && gradeNum !== 12) {
    return NextResponse.json(
      { error: "Khối lớp phải là 10, 11 hoặc 12." },
      { status: 400 },
    );
  }

  if (
    !Number.isFinite(durationMinutes) ||
    durationMinutes < 1 ||
    durationMinutes > 360
  ) {
    return NextResponse.json(
      { error: "Thời gian làm bài phải từ 1 đến 360 phút." },
      { status: 400 },
    );
  }

  let maxAttempts: number | null = null;
  if (
    body.maxAttempts !== null &&
    body.maxAttempts !== undefined &&
    body.maxAttempts !== ""
  ) {
    const parsedAttempts = Number(body.maxAttempts);
    if (!Number.isInteger(parsedAttempts) || parsedAttempts < 1) {
      return NextResponse.json(
        { error: "Số lượt làm tối đa phải là số nguyên dương hoặc để trống." },
        { status: 400 },
      );
    }
    maxAttempts = parsedAttempts;
  }

  const openAt =
    typeof body.openAt === "string" && body.openAt.trim()
      ? new Date(body.openAt).toISOString()
      : null;
  const closeAt =
    typeof body.closeAt === "string" && body.closeAt.trim()
      ? new Date(body.closeAt).toISOString()
      : null;

  if (openAt && closeAt && new Date(closeAt) <= new Date(openAt)) {
    return NextResponse.json(
      { error: "Thời gian đóng đề phải sau thời gian mở đề." },
      { status: 400 },
    );
  }

  let maxTabSwitches: number | null = null;
  if (
    body.maxTabSwitches !== null &&
    body.maxTabSwitches !== undefined &&
    body.maxTabSwitches !== ""
  ) {
    const parsedMaxTab = Number(body.maxTabSwitches);
    if (!Number.isInteger(parsedMaxTab) || parsedMaxTab < 0) {
      return NextResponse.json(
        {
          error:
            "Số lần rời tab tối đa phải là số nguyên dương (hoặc để trống / 0 = chỉ cảnh báo).",
        },
        { status: 400 },
      );
    }
    maxTabSwitches = parsedMaxTab === 0 ? null : parsedMaxTab;
  }

  let answerVisibilityMode: AnswerVisibilityMode = "after_close";
  if (
    body.answerVisibilityMode !== undefined &&
    body.answerVisibilityMode !== null &&
    body.answerVisibilityMode !== ""
  ) {
    if (
      !VALID_ANSWER_VISIBILITY.has(
        body.answerVisibilityMode as AnswerVisibilityMode,
      )
    ) {
      return NextResponse.json(
        { error: "Chế độ quyền xem đáp án không hợp lệ." },
        { status: 400 },
      );
    }
    answerVisibilityMode = body.answerVisibilityMode as AnswerVisibilityMode;
  }

  let answerVisibilityAfterAttempts: number | null = null;
  if (answerVisibilityMode === "after_n_attempts") {
    const parsedN = Number(body.answerVisibilityAfterAttempts);
    if (!Number.isInteger(parsedN) || parsedN < 1) {
      return NextResponse.json(
        {
          error:
            "Vui lòng nhập số lượt hoàn thành tối thiểu (số nguyên ≥ 1) khi chọn mở đáp án sau n lượt.",
        },
        { status: 400 },
      );
    }
    answerVisibilityAfterAttempts = parsedN;
  }

  const questionsInput = Array.isArray(body.questions) ? body.questions : [];
  const scoringConfig: ScoringConfig = body.scoringConfig ?? {
    mcq_points_per_question: 0.25,
    true_false_points_per_question: 1,
    short_answer_points_per_question: 0.5,
    total_points: Number(
      questionsInput
        .reduce((sum, q) => sum + (Number(q.maxPoints) || 0), 0)
        .toFixed(2),
    ),
  };

  const admin = createAdminClient();
  const normalizedQuestions = questionsInput.map((q, idx) =>
    normalizeQuestionPayload(q, idx),
  );

  const examPayload = {
    title,
    source_filename:
      typeof body.sourceFilename === "string" && body.sourceFilename.trim()
        ? body.sourceFilename.trim()
        : null,
    grade: gradeNum,
    duration_minutes: Math.round(durationMinutes),
    status,
    max_attempts: maxAttempts,
    open_at: openAt,
    close_at: closeAt,
    enable_proctoring: Boolean(body.enableProctoring),
    max_tab_switches: maxTabSwitches,
    answer_visibility_mode: answerVisibilityMode,
    answer_visibility_after_attempts: answerVisibilityAfterAttempts,
    scoring_config: scoringConfig,
    created_by: auth.user.id,
    published_at: status === "published" ? new Date().toISOString() : null,
  };

  const { data: rpcRows, error: rpcError } = await admin.rpc(
    "create_exam_with_questions_atomic",
    {
      p_exam: examPayload as unknown as NonNullable<Json>,
      p_questions: normalizedQuestions as unknown as NonNullable<Json>,
      p_client_request_key: clientRequestKey,
    },
  );

  if (rpcError) {
    const code = rpcError.code ?? "";
    const msg = rpcError.message ?? "";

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
            "Vui lòng nhập số lượt hoàn thành tối thiểu (số nguyên ≥ 1) khi chọn mở đáp án sau n lượt.",
        },
        { status: 400 },
      );
    }
    if (
      code === "P0017" ||
      code === "P0020" ||
      msg.includes("INVALID_EXAM_PAYLOAD") ||
      msg.includes("INVALID_EXAM_TITLE") ||
      msg.includes("INVALID_QUESTIONS_PAYLOAD")
    ) {
      return NextResponse.json(
        { error: "Dữ liệu đề thi hoặc câu hỏi không hợp lệ." },
        { status: 400 },
      );
    }
    if (code === "23505" && clientRequestKey) {
      const { data: existingExam } = await admin
        .from("mock_exams")
        .select("id, title, status, grade, created_at")
        .eq("client_request_key", clientRequestKey)
        .maybeSingle();

      if (existingExam) {
        return NextResponse.json(
          { exam: existingExam, deduplicated: true },
          { status: 200 },
        );
      }
    }

    console.error("[exams/create] create_exam_with_questions_atomic error:", rpcError);
    return NextResponse.json(
      { error: "Không thể lưu đề thi mới." },
      { status: 500 },
    );
  }

  const saved = Array.isArray(rpcRows) ? rpcRows[0] : null;
  if (!saved?.id) {
    return NextResponse.json(
      { error: "Không thể lưu đề thi mới." },
      { status: 500 },
    );
  }

  const exam = {
    id: saved.id,
    title: saved.title,
    status: saved.status,
    grade: saved.grade,
    created_at: saved.created_at,
  };

  return NextResponse.json(
    { exam, deduplicated: Boolean(saved.deduplicated) },
    { status: saved.deduplicated ? 200 : 201 },
  );
}
