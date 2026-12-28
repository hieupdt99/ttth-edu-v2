import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { AutoSubmitReason, FocusLogItem, Json } from "@/types/database";
import { isValidUuid, requireStudent } from "../../../_auth";
import {
  gradeMcq,
  gradeShortAnswer,
  gradeTrueFalse,
  round2,
  toFullTrueFalseOptions,
} from "../../../_grading";

export const dynamic = "force-dynamic";

const CLOSE_GRACE_MS = 60_000;
const DURATION_GRACE_MS = 90_000;
const MAX_FOCUS_LOGS = 200;
const MAX_ESSAY_IMAGES = 100;

interface IncomingEssayImage {
  questionId: string;
  storagePath: string;
  fileSizeBytes?: number;
  orderIndex?: number;
}

interface SubmitPayload {
  answers?: Record<string, unknown>;
  essayImages?: IncomingEssayImage[];
  startedAt?: string;
  idempotencyKey?: string;
  tabSwitchCount?: number;
  totalAwaySeconds?: number;
  focusLogs?: unknown[];
  autoSubmitReason?: unknown;
}

function sanitizeFocusLogs(raw: unknown): FocusLogItem[] {
  if (!Array.isArray(raw)) return [];
  const logs: FocusLogItem[] = [];
  for (const item of raw.slice(0, MAX_FOCUS_LOGS)) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const leftAt =
      typeof obj.leftAt === "string" && !Number.isNaN(Date.parse(obj.leftAt))
        ? new Date(obj.leftAt).toISOString()
        : null;
    const returnedAt =
      typeof obj.returnedAt === "string" &&
      !Number.isNaN(Date.parse(obj.returnedAt))
        ? new Date(obj.returnedAt).toISOString()
        : null;
    const awaySeconds =
      typeof obj.awaySeconds === "number" && Number.isFinite(obj.awaySeconds)
        ? Math.max(0, Math.round(obj.awaySeconds))
        : 0;
    if (leftAt && returnedAt && awaySeconds >= 3) {
      logs.push({ leftAt, returnedAt, awaySeconds });
    }
  }
  return logs;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireStudent();
  if (!auth.ok) return auth.response;

  const { id: examId } = await context.params;
  if (!isValidUuid(examId)) {
    return NextResponse.json(
      { error: "Mã đề thi không hợp lệ." },
      { status: 400 },
    );
  }

  let body: SubmitPayload;
  try {
    body = (await request.json()) as SubmitPayload;
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu nộp bài không hợp lệ." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();

  const rawIdempotencyKey =
    typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
  const idempotencyKey =
    rawIdempotencyKey.length >= 8 && rawIdempotencyKey.length <= 128
      ? rawIdempotencyKey
      : null;

  // Idempotent retry check BEFORE window/max_attempts checks so network retries return the saved submission
  if (idempotencyKey) {
    const { data: existingByKey } = await admin
      .from("exam_submissions")
      .select("id, status, auto_score, total_score")
      .eq("exam_id", examId)
      .eq("student_id", auth.user.id)
      .eq("client_submission_key", idempotencyKey)
      .maybeSingle();

    if (existingByKey) {
      return NextResponse.json({
        submissionId: existingByKey.id,
        status: existingByKey.status,
        autoScore: Number(existingByKey.auto_score),
        totalScore: Number(existingByKey.total_score),
        deduplicated: true,
      });
    }
  }

  const { data: exam, error: examError } = await admin
    .from("mock_exams")
    .select(
      "id, title, grade, duration_minutes, status, max_attempts, open_at, close_at, enable_proctoring",
    )
    .eq("id", examId)
    .maybeSingle();

  if (examError || !exam) {
    return NextResponse.json(
      { error: "Không tìm thấy đề thi thử." },
      { status: 404 },
    );
  }

  if (exam.status !== "published") {
    return NextResponse.json(
      { error: "Đề thi hiện không còn mở để nộp bài." },
      { status: 403 },
    );
  }

  if (exam.grade !== auth.grade) {
    return NextResponse.json(
      { error: "Đề thi này không thuộc khối lớp của bạn." },
      { status: 403 },
    );
  }

  const now = new Date();
  if (exam.open_at && now < new Date(exam.open_at)) {
    return NextResponse.json(
      { error: "Đề thi chưa đến giờ mở." },
      { status: 403 },
    );
  }

  if (
    exam.close_at &&
    now.getTime() > new Date(exam.close_at).getTime() + CLOSE_GRACE_MS
  ) {
    return NextResponse.json(
      { error: "Đã quá thời gian nộp bài cho đề thi này." },
      { status: 403 },
    );
  }

  const [
    { data: existingSubs, error: subsError },
    { data: questions, error: questionsError },
  ] = await Promise.all([
    admin
      .from("exam_submissions")
      .select("attempt_number")
      .eq("exam_id", examId)
      .eq("student_id", auth.user.id),
    admin
      .from("exam_questions")
      .select("id, order_index, part_type, max_points, options, correct_answer")
      .eq("exam_id", examId)
      .order("order_index", { ascending: true }),
  ]);

  if (subsError) {
    return NextResponse.json(
      { error: "Không thể kiểm tra số lượt làm bài." },
      { status: 500 },
    );
  }

  if (questionsError || !questions) {
    return NextResponse.json(
      { error: "Không thể tải dữ liệu chấm điểm." },
      { status: 500 },
    );
  }

  const usedAttempts = existingSubs?.length ?? 0;
  if (exam.max_attempts !== null && usedAttempts >= exam.max_attempts) {
    return NextResponse.json(
      { error: "Bạn đã sử dụng hết số lượt làm bài cho phép." },
      { status: 403 },
    );
  }

  const maxAttemptNumber = (existingSubs ?? []).reduce(
    (max, row) => Math.max(max, row.attempt_number),
    0,
  );
  const nextAttemptNumber = maxAttemptNumber + 1;

  // Lấy mốc bắt đầu authoritative từ server (chống sửa startedAt ở client)
  const { data: attemptSession, error: sessionError } = await admin
    .from("exam_attempt_sessions")
    .select("id, started_at, submitted_at")
    .eq("exam_id", examId)
    .eq("student_id", auth.user.id)
    .eq("attempt_number", nextAttemptNumber)
    .is("submitted_at", null)
    .maybeSingle();

  if (sessionError) {
    return NextResponse.json(
      { error: "Không thể xác thực phiên làm bài." },
      { status: 500 },
    );
  }

  if (!attemptSession) {
    return NextResponse.json(
      {
        error:
          "Phiên làm bài chưa được khởi tạo hợp lệ. Vui lòng tải lại đề thi.",
      },
      { status: 400 },
    );
  }

  const authoritativeStartedAt = new Date(attemptSession.started_at);
  const durationDeadlineMs =
    authoritativeStartedAt.getTime() +
    exam.duration_minutes * 60_000 +
    DURATION_GRACE_MS;
  if (now.getTime() > durationDeadlineMs) {
    return NextResponse.json(
      { error: "Đã quá thời gian làm bài cho phép của đề thi này." },
      { status: 403 },
    );
  }

  const rawAnswers =
    body.answers &&
    typeof body.answers === "object" &&
    !Array.isArray(body.answers)
      ? body.answers
      : {};

  const sanitizedAnswers: Record<string, Json> = {};
  let autoScore = 0;
  let hasEssay = false;
  const essayQuestionIds = new Set<string>();

  for (const q of questions) {
    const maxPoints = Number(q.max_points);
    const rawAns = rawAnswers[q.id];

    if (q.part_type === "mcq") {
      const graded = gradeMcq(rawAns, q.correct_answer, maxPoints);
      if (graded.normalizedStudent !== null) {
        sanitizedAnswers[q.id] = graded.normalizedStudent;
      }
      autoScore += graded.score;
    } else if (q.part_type === "true_false") {
      const tfOptions = toFullTrueFalseOptions(q.options);
      const graded = gradeTrueFalse(rawAns, tfOptions, maxPoints);
      if (Object.keys(graded.sanitizedAnswer).length > 0) {
        sanitizedAnswers[q.id] = graded.sanitizedAnswer;
      }
      autoScore += graded.score;
    } else if (q.part_type === "short_answer") {
      const graded = gradeShortAnswer(rawAns, q.correct_answer, maxPoints);
      if (graded.normalizedStudent) {
        sanitizedAnswers[q.id] = graded.normalizedStudent;
      }
      autoScore += graded.score;
    } else if (q.part_type === "essay") {
      hasEssay = true;
      essayQuestionIds.add(q.id);
    }
  }

  autoScore = round2(autoScore);

  // Kiểm tra bảo mật đường dẫn ảnh tự luận
  const rawEssayImages = Array.isArray(body.essayImages) ? body.essayImages : [];
  if (rawEssayImages.length > MAX_ESSAY_IMAGES) {
    return NextResponse.json(
      { error: "Số lượng ảnh tự luận vượt quá giới hạn cho phép." },
      { status: 400 },
    );
  }

  const requiredPrefix = `${examId}/${auth.user.id}/`;
  const validatedImages: Array<{
    question_id: string;
    storage_path: string;
    file_size_bytes: number;
    order_index: number;
  }> = [];

  for (let i = 0; i < rawEssayImages.length; i += 1) {
    const img = rawEssayImages[i];
    if (!img || typeof img !== "object") {
      return NextResponse.json(
        { error: "Thông tin ảnh tự luận không hợp lệ." },
        { status: 400 },
      );
    }

    const questionId =
      typeof img.questionId === "string" ? img.questionId.trim() : "";
    const storagePath =
      typeof img.storagePath === "string" ? img.storagePath.trim() : "";

    if (!essayQuestionIds.has(questionId)) {
      return NextResponse.json(
        { error: "Ảnh tự luận tham chiếu câu hỏi không hợp lệ." },
        { status: 400 },
      );
    }

    if (
      !storagePath.startsWith(requiredPrefix) ||
      storagePath.includes("..") ||
      storagePath.includes("\\")
    ) {
      return NextResponse.json(
        { error: "Đường dẫn ảnh tự luận không hợp lệ." },
        { status: 400 },
      );
    }

    const fileSizeBytes =
      typeof img.fileSizeBytes === "number" &&
      Number.isFinite(img.fileSizeBytes) &&
      img.fileSizeBytes >= 0
        ? Math.min(Math.round(img.fileSizeBytes), 5_242_880)
        : 0;

    const orderIndex =
      typeof img.orderIndex === "number" &&
      Number.isFinite(img.orderIndex) &&
      img.orderIndex >= 0
        ? Math.round(img.orderIndex)
        : i;

    validatedImages.push({
      question_id: questionId,
      storage_path: storagePath,
      file_size_bytes: fileSizeBytes,
      order_index: orderIndex,
    });
  }

  const startedAtIso = authoritativeStartedAt.toISOString();

  const focusLogs = exam.enable_proctoring
    ? sanitizeFocusLogs(body.focusLogs)
    : [];
  const computedTabSwitch = focusLogs.length;
  const computedAwaySeconds = focusLogs.reduce(
    (sum, log) => sum + log.awaySeconds,
    0,
  );

  const tabSwitchCount = exam.enable_proctoring
    ? Math.max(
        computedTabSwitch,
        typeof body.tabSwitchCount === "number" &&
          Number.isFinite(body.tabSwitchCount)
          ? Math.max(0, Math.round(body.tabSwitchCount))
          : 0,
      )
    : 0;

  const totalAwaySeconds = exam.enable_proctoring
    ? Math.max(
        computedAwaySeconds,
        typeof body.totalAwaySeconds === "number" &&
          Number.isFinite(body.totalAwaySeconds)
          ? Math.max(0, Math.round(body.totalAwaySeconds))
          : 0,
      )
    : 0;

  const autoSubmitReason: AutoSubmitReason | null =
    body.autoSubmitReason === "time_up" ||
    body.autoSubmitReason === "tab_switch_limit"
      ? body.autoSubmitReason
      : null;

  const status = hasEssay ? "pending_essay" : "graded";
  const gradedAt = hasEssay ? null : now.toISOString();

  const { data: submission, error: insertError } = await admin
    .from("exam_submissions")
    .insert({
      exam_id: examId,
      student_id: auth.user.id,
      attempt_number: nextAttemptNumber,
      client_submission_key: idempotencyKey,
      status,
      answers: sanitizedAnswers,
      auto_score: autoScore,
      essay_score: 0,
      total_score: autoScore,
      essay_grades: {},
      tab_switch_count: tabSwitchCount,
      total_away_seconds: totalAwaySeconds,
      auto_submit_reason: autoSubmitReason,
      focus_logs: focusLogs as unknown as NonNullable<Json>,
      essay_images_cleaned: false,
      started_at: startedAtIso,
      submitted_at: now.toISOString(),
      graded_at: gradedAt,
    })
    .select("id, status, auto_score, total_score")
    .single();

  if (insertError || !submission) {
    if (insertError?.code === "23505") {
      if (idempotencyKey) {
        const { data: existingByKey } = await admin
          .from("exam_submissions")
          .select("id, status, auto_score, total_score")
          .eq("exam_id", examId)
          .eq("student_id", auth.user.id)
          .eq("client_submission_key", idempotencyKey)
          .maybeSingle();

        if (existingByKey) {
          return NextResponse.json({
            submissionId: existingByKey.id,
            status: existingByKey.status,
            autoScore: Number(existingByKey.auto_score),
            totalScore: Number(existingByKey.total_score),
            deduplicated: true,
          });
        }
      }
      return NextResponse.json(
        {
          error:
            "Bài nộp của lượt này đã được ghi nhận. Vui lòng kiểm tra lại danh sách bài đã làm.",
        },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: "Không thể lưu bài nộp. Vui lòng thử lại." },
      { status: 500 },
    );
  }

  // Đánh dấu phiên làm bài đã nộp
  await admin
    .from("exam_attempt_sessions")
    .update({ submitted_at: now.toISOString() })
    .eq("id", attemptSession.id);

  if (validatedImages.length > 0) {
    const { error: imagesError } = await admin.from("essay_images").insert(
      validatedImages.map((img) => ({
        submission_id: submission.id,
        question_id: img.question_id,
        storage_path: img.storage_path,
        file_size_bytes: img.file_size_bytes,
        order_index: img.order_index,
      })),
    );

    if (imagesError) {
      return NextResponse.json(
        {
          submissionId: submission.id,
          status: submission.status,
          autoScore: Number(submission.auto_score),
          totalScore: Number(submission.total_score),
          warning:
            "Đã lưu điểm bài làm nhưng một số ảnh tự luận chưa gắn được vào bài nộp.",
        },
        { status: 201 },
      );
    }
  }

  return NextResponse.json({
    submissionId: submission.id,
    status: submission.status,
    autoScore: Number(submission.auto_score),
    totalScore: Number(submission.total_score),
  });
}
