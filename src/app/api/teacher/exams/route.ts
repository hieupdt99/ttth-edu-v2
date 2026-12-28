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

export async function GET(request: Request) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const statusFilter = url.searchParams.get("status")?.trim() || "";

  const admin = createAdminClient();
  let query = admin
    .from("mock_exams")
    .select(
      "id, title, source_filename, grade, duration_minutes, status, max_attempts, open_at, close_at, enable_proctoring, max_tab_switches, answer_visibility_mode, answer_visibility_after_attempts, scoring_config, created_by, created_at, published_at",
    )
    .order("created_at", { ascending: false });

  if (VALID_STATUSES.has(statusFilter as ExamStatus)) {
    query = query.eq("status", statusFilter);
  }

  const [{ data: exams, error: examsError }, { data: questions }, { data: subs }] =
    await Promise.all([
      query,
      admin.from("exam_questions").select("exam_id, part_type, max_points"),
      admin
        .from("exam_submissions")
        .select("exam_id, status, total_score, tab_switch_count"),
    ]);

  if (examsError) {
    return NextResponse.json(
      { error: "Không thể tải danh sách đề thi thử." },
      { status: 500 },
    );
  }

  const qStats = new Map<
    string,
    {
      total: number;
      mcq: number;
      true_false: number;
      short_answer: number;
      essay: number;
      totalPoints: number;
    }
  >();
  for (const q of questions ?? []) {
    const cur = qStats.get(q.exam_id) ?? {
      total: 0,
      mcq: 0,
      true_false: 0,
      short_answer: 0,
      essay: 0,
      totalPoints: 0,
    };
    cur.total += 1;
    if (q.part_type === "mcq") cur.mcq += 1;
    else if (q.part_type === "true_false") cur.true_false += 1;
    else if (q.part_type === "short_answer") cur.short_answer += 1;
    else if (q.part_type === "essay") cur.essay += 1;
    cur.totalPoints += Number(q.max_points ?? 0);
    qStats.set(q.exam_id, cur);
  }

  const sStats = new Map<
    string,
    {
      total: number;
      pending_essay: number;
      graded: number;
      scoreSum: number;
      warningCount: number;
    }
  >();
  for (const s of subs ?? []) {
    const cur = sStats.get(s.exam_id) ?? {
      total: 0,
      pending_essay: 0,
      graded: 0,
      scoreSum: 0,
      warningCount: 0,
    };
    cur.total += 1;
    if (s.status === "pending_essay") cur.pending_essay += 1;
    else if (s.status === "graded") {
      cur.graded += 1;
      cur.scoreSum += Number(s.total_score ?? 0);
    }
    if ((s.tab_switch_count ?? 0) > 0) cur.warningCount += 1;
    sStats.set(s.exam_id, cur);
  }

  return NextResponse.json({
    exams: (exams ?? []).map((exam) => {
      const qc = qStats.get(exam.id) ?? {
        total: 0,
        mcq: 0,
        true_false: 0,
        short_answer: 0,
        essay: 0,
        totalPoints: 0,
      };
      const sc = sStats.get(exam.id) ?? {
        total: 0,
        pending_essay: 0,
        graded: 0,
        scoreSum: 0,
        warningCount: 0,
      };
      return {
        ...exam,
        question_counts: qc,
        submission_counts: {
          total: sc.total,
          pending_essay: sc.pending_essay,
          graded: sc.graded,
          avg_score: sc.graded > 0 ? Number((sc.scoreSum / sc.graded).toFixed(2)) : null,
          warning_count: sc.warningCount,
        },
      };
    }),
  });
}

function normalizeQuestionPayload(
  q: QuestionInput,
  fallbackIndex: number,
  examId: string,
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
    exam_id: examId,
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
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu đề thi không hợp lệ." },
      { status: 400 },
    );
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
  const { data: exam, error: examError } = await admin
    .from("mock_exams")
    .insert({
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
      scoring_config: scoringConfig as unknown as NonNullable<Json>,
      created_by: auth.user.id,
      published_at: status === "published" ? new Date().toISOString() : null,
    })
    .select("*")
    .single();

  if (examError || !exam) {
    return NextResponse.json(
      { error: "Không thể lưu đề thi mới." },
      { status: 500 },
    );
  }

  if (questionsInput.length > 0) {
    const rows = questionsInput.map((q, idx) =>
      normalizeQuestionPayload(q, idx, exam.id),
    );
    const { error: qError } = await admin.from("exam_questions").insert(rows);
    if (qError) {
      await admin.from("mock_exams").delete().eq("id", exam.id);
      return NextResponse.json(
        { error: "Không thể lưu danh sách câu hỏi cho đề thi." },
        { status: 500 },
      );
    }
  }

  return NextResponse.json({ exam }, { status: 201 });
}
