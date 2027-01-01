import { NextResponse } from "next/server";
import { runWithConcurrency } from "@/lib/async-pool";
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
const MAX_ESSAY_FILE_BYTES = 5_242_880;
const MAX_ORDER_INDEX = 1_000;
const MAX_SHORT_ANSWER_LENGTH = 200;
const MAX_SHORT_ANSWER_RAW_LENGTH = 500;
const MAX_PROCTORING_METRIC = 100_000;
const ESSAY_FILENAME_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|jpeg|png)$/i;
const ALLOWED_ESSAY_MIME_TYPES = new Set([
  "image/webp",
  "image/jpeg",
  "image/png",
]);
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9_-]{8,128}$/;

function clampProctoringMetric(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.min(MAX_PROCTORING_METRIC, Math.max(0, Math.round(value)));
}

function parseNonNegativeNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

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
    const awaySeconds = clampProctoringMetric(obj.awaySeconds);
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
  if (!IDEMPOTENCY_KEY_REGEX.test(rawIdempotencyKey)) {
    return NextResponse.json(
      {
        error:
          "Thiếu hoặc sai định dạng mã xác thực chống nộp trùng. Vui lòng tải lại trang phòng thi và thử nộp lại.",
      },
      { status: 400 },
    );
  }
  const idempotencyKey = rawIdempotencyKey;

  // Idempotent retry check BEFORE window/max_attempts checks so network retries return the saved submission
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
    { data: openSessions, error: sessionError },
    { data: questions, error: questionsError },
  ] = await Promise.all([
    admin
      .from("exam_submissions")
      .select("attempt_number")
      .eq("exam_id", examId)
      .eq("student_id", auth.user.id),
    admin
      .from("exam_attempt_sessions")
      .select("id, attempt_number, started_at, submitted_at")
      .eq("exam_id", examId)
      .eq("student_id", auth.user.id)
      .is("submitted_at", null)
      .order("attempt_number", { ascending: false }),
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

  if (sessionError) {
    return NextResponse.json(
      { error: "Không thể xác thực phiên làm bài." },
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

  // Lấy phiên làm bài đang mở hợp lệ (chưa có bài nộp cùng attempt_number),
  // đảm bảo vẫn nộp được nếu GV vừa xóa lượt nộp cũ hơn trong lúc HS đang thi lượt hiện tại.
  const submittedAttemptSet = new Set(
    (existingSubs ?? []).map((row) => row.attempt_number),
  );
  const attemptSession =
    (openSessions ?? []).find(
      (sess) => !submittedAttemptSet.has(sess.attempt_number),
    ) ?? null;

  if (!attemptSession) {
    return NextResponse.json(
      {
        error:
          "Phiên làm bài chưa được khởi tạo hợp lệ. Vui lòng tải lại đề thi.",
      },
      { status: 400 },
    );
  }

  const targetAttemptNumber = attemptSession.attempt_number;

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
      if (
        typeof rawAns === "string" &&
        (rawAns.length > MAX_SHORT_ANSWER_RAW_LENGTH ||
          rawAns.trim().length > MAX_SHORT_ANSWER_LENGTH)
      ) {
        return NextResponse.json(
          {
            error: `Đáp án trả lời ngắn vượt quá độ dài tối đa ${MAX_SHORT_ANSWER_LENGTH} ký tự.`,
          },
          { status: 400 },
        );
      }
      const graded = gradeShortAnswer(rawAns, q.correct_answer, maxPoints);
      if (graded.normalizedStudent.length > MAX_SHORT_ANSWER_LENGTH) {
        return NextResponse.json(
          {
            error: `Đáp án trả lời ngắn vượt quá độ dài tối đa ${MAX_SHORT_ANSWER_LENGTH} ký tự.`,
          },
          { status: 400 },
        );
      }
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

  // Kiểm tra bảo mật đường dẫn, trùng lặp, tái sử dụng và kích thước thật trên Storage của ảnh tự luận
  const rawEssayImages = Array.isArray(body.essayImages) ? body.essayImages : [];
  if (rawEssayImages.length > MAX_ESSAY_IMAGES) {
    return NextResponse.json(
      { error: "Số lượng ảnh tự luận vượt quá giới hạn cho phép." },
      { status: 400 },
    );
  }

  const canonicalExamId = exam.id;
  const seenStoragePaths = new Set<string>();
  const candidateImages: Array<{
    question_id: string;
    storage_path: string;
    filename: string;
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

    const expectedPrefix = `${canonicalExamId}/${auth.user.id}/${questionId}/`;
    if (
      !storagePath.startsWith(expectedPrefix) ||
      storagePath.includes("..") ||
      storagePath.includes("\\")
    ) {
      return NextResponse.json(
        { error: "Đường dẫn ảnh tự luận không hợp lệ." },
        { status: 400 },
      );
    }

    const filename = storagePath.slice(expectedPrefix.length);
    if (
      !filename ||
      filename.includes("/") ||
      !ESSAY_FILENAME_REGEX.test(filename)
    ) {
      return NextResponse.json(
        { error: "Tên tệp ảnh tự luận không đúng định dạng cho phép." },
        { status: 400 },
      );
    }

    // Loại bỏ đường dẫn trùng lặp trong cùng request
    if (seenStoragePaths.has(storagePath)) {
      continue;
    }
    seenStoragePaths.add(storagePath);

    const orderIndex =
      typeof img.orderIndex === "number" &&
      Number.isFinite(img.orderIndex) &&
      img.orderIndex >= 0
        ? Math.min(Math.round(img.orderIndex), MAX_ORDER_INDEX)
        : candidateImages.length;

    candidateImages.push({
      question_id: questionId,
      storage_path: storagePath,
      filename,
      order_index: orderIndex,
    });
  }

  const validatedImages: Array<{
    question_id: string;
    storage_path: string;
    file_size_bytes: number;
    order_index: number;
  }> = [];

  if (candidateImages.length > 0) {
    // 1. Chặn tái sử dụng ảnh đã thuộc bài nộp trước
    const candidatePaths = candidateImages.map((img) => img.storage_path);
    const { data: existingImages, error: existingImgError } = await admin
      .from("essay_images")
      .select("storage_path")
      .in("storage_path", candidatePaths);

    if (existingImgError) {
      return NextResponse.json(
        { error: "Không thể xác thực danh sách ảnh tự luận." },
        { status: 500 },
      );
    }

    if ((existingImages ?? []).length > 0) {
      return NextResponse.json(
        {
          error:
            "Một số ảnh tự luận đã được sử dụng ở lượt nộp trước. Vui lòng chụp hoặc tải lại ảnh mới.",
        },
        { status: 400 },
      );
    }

    // 2. Đối chiếu tồn tại & đọc kích thước thật từ Storage theo từng câu tự luận
    const byQuestion = new Map<string, typeof candidateImages>();
    for (const item of candidateImages) {
      const list = byQuestion.get(item.question_id);
      if (list) {
        list.push(item);
      } else {
        byQuestion.set(item.question_id, [item]);
      }
    }

    const verifiedSizeMap = new Map<string, number>();
    let storageValidationFailure: { status: 400 | 500; error: string } | null =
      null;

    await runWithConcurrency(
      Array.from(byQuestion.entries()),
      4,
      async ([questionId, items]) => {
        if (storageValidationFailure) return;

        const folder = `${canonicalExamId}/${auth.user.id}/${questionId}`;
        const fileMap = new Map<
          string,
          { size: number | null; mimetype: string | null }
        >();

        for (let page = 0; page < 5; page += 1) {
          const { data: listed, error: listError } = await admin.storage
            .from("essay-submissions")
            .list(folder, { limit: 1000, offset: page * 1000 });

          if (listError) {
            storageValidationFailure = {
              status: 500,
              error:
                "Không thể xác minh ảnh tự luận trên hệ thống lưu trữ. Vui lòng thử nộp lại.",
            };
            return;
          }

          const entries = listed ?? [];
          for (const entry of entries) {
            if (!entry.id) continue; // bỏ qua thư mục ảo
            const meta =
              entry.metadata && typeof entry.metadata === "object"
                ? (entry.metadata as Record<string, unknown>)
                : null;
            const size =
              parseNonNegativeNumber(meta?.size) ??
              parseNonNegativeNumber(meta?.contentLength);
            const mimetype =
              typeof meta?.mimetype === "string" ? meta.mimetype : null;
            fileMap.set(entry.name, { size, mimetype });
          }

          if (entries.length < 1000) break;
        }

        for (const candidate of items) {
          if (storageValidationFailure) return;
          const listedObj = fileMap.get(candidate.filename);
          if (!listedObj) {
            storageValidationFailure = {
              status: 400,
              error:
                "Một số ảnh tự luận không tồn tại trên hệ thống lưu trữ. Vui lòng kiểm tra và tải lại ảnh trước khi nộp.",
            };
            return;
          }

          let realSize = listedObj.size;
          let mimetype = listedObj.mimetype;

          if (realSize === null) {
            const { data: infoData, error: infoError } = await admin.storage
              .from("essay-submissions")
              .info(candidate.storage_path);
            if (infoError || !infoData) {
              storageValidationFailure = {
                status: 400,
                error:
                  "Không thể đọc thông tin tệp ảnh tự luận trên hệ thống lưu trữ.",
              };
              return;
            }
            const infoMeta =
              infoData.metadata && typeof infoData.metadata === "object"
                ? (infoData.metadata as Record<string, unknown>)
                : null;
            realSize =
              parseNonNegativeNumber(infoData.size) ??
              parseNonNegativeNumber(infoMeta?.size) ??
              parseNonNegativeNumber(infoMeta?.contentLength);
            if (!mimetype) {
              mimetype =
                typeof infoData.contentType === "string"
                  ? infoData.contentType
                  : typeof infoMeta?.mimetype === "string"
                    ? infoMeta.mimetype
                    : null;
            }
          }

          if (
            mimetype &&
            !ALLOWED_ESSAY_MIME_TYPES.has(mimetype.trim().toLowerCase())
          ) {
            storageValidationFailure = {
              status: 400,
              error: "Định dạng tệp ảnh tự luận không hợp lệ.",
            };
            return;
          }

          if (realSize === null || realSize > MAX_ESSAY_FILE_BYTES) {
            storageValidationFailure = {
              status: 400,
              error: "Dung lượng ảnh tự luận không hợp lệ hoặc vượt quá 5 MB.",
            };
            return;
          }

          verifiedSizeMap.set(candidate.storage_path, Math.round(realSize));
        }
      },
    );

    if (storageValidationFailure !== null) {
      const failure: { status: 400 | 500; error: string } =
        storageValidationFailure;
      return NextResponse.json(
        { error: failure.error },
        { status: failure.status },
      );
    }

    for (const candidate of candidateImages) {
      const verifiedSize = verifiedSizeMap.get(candidate.storage_path);
      if (verifiedSize === undefined) {
        return NextResponse.json(
          { error: "Không thể xác minh kích thước tệp ảnh tự luận." },
          { status: 400 },
        );
      }
      validatedImages.push({
        question_id: candidate.question_id,
        storage_path: candidate.storage_path,
        file_size_bytes: verifiedSize,
        order_index: candidate.order_index,
      });
    }
  }

  const focusLogs = exam.enable_proctoring
    ? sanitizeFocusLogs(body.focusLogs)
    : [];
  const computedTabSwitch = Math.min(MAX_PROCTORING_METRIC, focusLogs.length);
  const computedAwaySeconds = Math.min(
    MAX_PROCTORING_METRIC,
    focusLogs.reduce((sum, log) => sum + log.awaySeconds, 0),
  );

  const tabSwitchCount = exam.enable_proctoring
    ? Math.min(
        MAX_PROCTORING_METRIC,
        Math.max(computedTabSwitch, clampProctoringMetric(body.tabSwitchCount)),
      )
    : 0;

  const totalAwaySeconds = exam.enable_proctoring
    ? Math.min(
        MAX_PROCTORING_METRIC,
        Math.max(
          computedAwaySeconds,
          clampProctoringMetric(body.totalAwaySeconds),
        ),
      )
    : 0;

  const autoSubmitReason: AutoSubmitReason | null =
    body.autoSubmitReason === "time_up" ||
    body.autoSubmitReason === "tab_switch_limit"
      ? body.autoSubmitReason
      : null;

  const status = hasEssay ? "pending_essay" : "graded";
  const gradedAt = hasEssay ? null : now.toISOString();

  // Gom toàn bộ thao tác ghi DB (exam_submissions + essay_images + exam_attempt_sessions)
  // vào 1 Postgres RPC transaction nguyên tử duy nhất (có FOR UPDATE & idempotency lock).
  const { data: rpcRows, error: rpcError } = await admin.rpc(
    "submit_exam_attempt_atomic",
    {
      p_exam_id: examId,
      p_student_id: auth.user.id,
      p_session_id: attemptSession.id,
      p_attempt_number: targetAttemptNumber,
      p_client_submission_key: idempotencyKey,
      p_status: status,
      p_answers: sanitizedAnswers as unknown as NonNullable<Json>,
      p_auto_score: autoScore,
      p_tab_switch_count: tabSwitchCount,
      p_total_away_seconds: totalAwaySeconds,
      p_auto_submit_reason: autoSubmitReason,
      p_focus_logs: focusLogs as unknown as NonNullable<Json>,
      p_submitted_at: now.toISOString(),
      p_graded_at: gradedAt,
      p_has_essay_questions: hasEssay,
      p_essay_images: validatedImages as unknown as NonNullable<Json>,
      p_close_grace_seconds: Math.round(CLOSE_GRACE_MS / 1000),
      p_duration_grace_seconds: Math.round(DURATION_GRACE_MS / 1000),
    },
  );

  if (rpcError) {
    const code = rpcError.code ?? "";
    const msg = rpcError.message ?? "";

    if (code === "P0001" || msg.includes("SESSION_NOT_FOUND")) {
      return NextResponse.json(
        {
          error:
            "Phiên làm bài chưa được khởi tạo hợp lệ. Vui lòng tải lại đề thi.",
        },
        { status: 400 },
      );
    }

    if (code === "P0002" || msg.includes("SESSION_ALREADY_SUBMITTED")) {
      return NextResponse.json(
        {
          error:
            "Bài nộp của lượt này đã được ghi nhận. Vui lòng kiểm tra lại danh sách bài đã làm.",
        },
        { status: 409 },
      );
    }

    if (code === "P0003" || msg.includes("DURATION_EXCEEDED")) {
      return NextResponse.json(
        { error: "Đã quá thời gian làm bài cho phép của đề thi này." },
        { status: 403 },
      );
    }

    if (code === "P0004" || msg.includes("MAX_ATTEMPTS_EXCEEDED")) {
      return NextResponse.json(
        { error: "Bạn đã sử dụng hết số lượt làm bài cho phép." },
        { status: 403 },
      );
    }

    if (code === "P0006" || msg.includes("EXAM_NOT_PUBLISHED")) {
      return NextResponse.json(
        { error: "Đề thi hiện không còn mở để nộp bài." },
        { status: 403 },
      );
    }

    if (code === "P0007" || msg.includes("EXAM_NOT_OPEN")) {
      return NextResponse.json(
        { error: "Đề thi chưa đến giờ mở." },
        { status: 403 },
      );
    }

    if (code === "P0008" || msg.includes("EXAM_CLOSED")) {
      return NextResponse.json(
        { error: "Đã quá thời gian nộp bài cho đề thi này." },
        { status: 403 },
      );
    }

    if (code === "23505") {
      if (msg.includes("essay_images_storage_path_uidx")) {
        return NextResponse.json(
          {
            error:
              "Một số ảnh tự luận đã được sử dụng ở lượt nộp trước. Vui lòng chụp hoặc tải lại ảnh mới.",
          },
          { status: 400 },
        );
      }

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

    console.error("[student/submit] submit_exam_attempt_atomic error:", rpcError);
    return NextResponse.json(
      { error: "Không thể lưu bài nộp. Vui lòng thử lại." },
      { status: 500 },
    );
  }

  const saved = Array.isArray(rpcRows) ? rpcRows[0] : null;
  if (!saved?.submission_id) {
    return NextResponse.json(
      { error: "Không thể lưu bài nộp. Vui lòng thử lại." },
      { status: 500 },
    );
  }

  return NextResponse.json({
    submissionId: saved.submission_id,
    status: saved.status,
    autoScore: Number(saved.auto_score),
    totalScore: Number(saved.total_score),
    ...(saved.deduplicated ? { deduplicated: true } : {}),
  });
}
