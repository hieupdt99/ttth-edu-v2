import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizeSolutionSteps } from "@/lib/latex/steps";
import type { EssayGradeItem } from "@/types/database";
import { isValidUuid, requireStudent } from "../../_auth";
import {
  gradeMcq,
  gradeShortAnswer,
  gradeTrueFalse,
  toFullTrueFalseOptions,
  toMcqOptions,
  toStudentSafeTrueFalseOptions,
} from "../../_grading";

export const dynamic = "force-dynamic";

const SIGNED_URL_EXPIRES_SECONDS = 3600;

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireStudent();
  if (!auth.ok) return auth.response;

  const { id: submissionId } = await context.params;
  if (!isValidUuid(submissionId)) {
    return NextResponse.json(
      { error: "Mã bài nộp không hợp lệ." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();

  const { data: submission, error: subError } = await admin
    .from("exam_submissions")
    .select(
      "id, exam_id, student_id, attempt_number, status, answers, auto_score, essay_score, total_score, essay_grades, tab_switch_count, total_away_seconds, auto_submit_reason, essay_images_cleaned, started_at, submitted_at, graded_at",
    )
    .eq("id", submissionId)
    .maybeSingle();

  if (subError || !submission) {
    return NextResponse.json(
      { error: "Không tìm thấy bài làm." },
      { status: 404 },
    );
  }

  // CHỈ chủ sở hữu bài nộp mới được xem đáp án và lời giải
  if (submission.student_id !== auth.user.id) {
    return NextResponse.json(
      { error: "Bạn không có quyền xem bài làm này." },
      { status: 403 },
    );
  }

  // Bước 1: Tải thông tin đề, số lượt đã nộp và ảnh tự luận trước để xác định answersRevealed
  const [
    { data: exam },
    { data: rawImages },
    { count: usedAttemptsCount },
  ] = await Promise.all([
    admin
      .from("mock_exams")
      .select(
        "id, title, grade, duration_minutes, status, close_at, max_attempts, answer_visibility_mode, answer_visibility_after_attempts, scoring_config, enable_proctoring",
      )
      .eq("id", submission.exam_id)
      .maybeSingle(),
    admin
      .from("essay_images")
      .select(
        "id, submission_id, question_id, storage_path, file_size_bytes, order_index, created_at",
      )
      .eq("submission_id", submissionId)
      .order("order_index", { ascending: true }),
    admin
      .from("exam_submissions")
      .select("id", { count: "exact", head: true })
      .eq("exam_id", submission.exam_id)
      .eq("student_id", auth.user.id),
  ]);

  if (!exam) {
    return NextResponse.json(
      { error: "Không thể tải chi tiết đề thi của bài nộp." },
      { status: 500 },
    );
  }

  const nowMs = Date.now();
  const isClosedByTime = exam.close_at
    ? nowMs >= new Date(exam.close_at).getTime()
    : false;
  const isExamClosed = exam.status === "closed" || isClosedByTime;
  const submittedCount = usedAttemptsCount ?? 0;
  const visibilityMode = exam.answer_visibility_mode ?? "after_close";

  let answersRevealed = false;
  let answersHiddenReason: string | null = null;

  if (visibilityMode === "after_submit") {
    answersRevealed = true;
  } else if (visibilityMode === "after_n_attempts") {
    const requiredAttempts = Math.max(
      1,
      exam.answer_visibility_after_attempts ?? 1,
    );
    answersRevealed = isExamClosed || submittedCount >= requiredAttempts;
    if (!answersRevealed) {
      answersHiddenReason = `Đáp án và lời giải sẽ được mở sau khi bạn hoàn thành đủ ${requiredAttempts} lượt làm bài (hiện tại: ${submittedCount}/${requiredAttempts} lượt) hoặc sau khi đề thi đóng.`;
    }
  } else {
    // Default: 'after_close'
    answersRevealed = isExamClosed;
    if (!answersRevealed) {
      answersHiddenReason =
        "Đáp án chi tiết và lời giải sẽ được mở sau khi đề thi đóng hoặc hết thời gian làm bài.";
    }
  }

  // Bước 2: Chỉ truy vấn correct_answer, raw_solution, solution_steps khi answersRevealed === true;
  // chạy song song với tạo Signed URL ảnh tự luận để không tăng độ trễ.
  type SubmissionQuestionRow = {
    id: string;
    exam_id: string;
    order_index: number;
    part_type: string;
    max_points: number;
    topic_code: string | null;
    difficulty: string | null;
    id6_code: string | null;
    stem: string;
    image_url: string | null;
    options: unknown;
    correct_answer: string | null;
    raw_solution: string | null;
    solution_steps: unknown;
  };

  const imageRows = rawImages ?? [];

  const [questionsResult, signedBatchResult] = await Promise.all([
    answersRevealed
      ? admin
          .from("exam_questions")
          .select(
            "id, exam_id, order_index, part_type, max_points, topic_code, difficulty, id6_code, stem, image_url, options, correct_answer, raw_solution, solution_steps",
          )
          .eq("exam_id", submission.exam_id)
          .order("order_index", { ascending: true })
          .then(({ data, error }) => ({
            rows: (data ?? []) as SubmissionQuestionRow[],
            error,
          }))
      : admin
          .from("exam_questions")
          .select(
            "id, exam_id, order_index, part_type, max_points, topic_code, difficulty, id6_code, stem, image_url, options",
          )
          .eq("exam_id", submission.exam_id)
          .order("order_index", { ascending: true })
          .then(({ data, error }) => ({
            rows: (data ?? []).map((row) => ({
              ...row,
              correct_answer: null,
              raw_solution: null,
              solution_steps: [],
            })) as SubmissionQuestionRow[],
            error,
          })),
    !submission.essay_images_cleaned && imageRows.length > 0
      ? admin.storage
          .from("essay-submissions")
          .createSignedUrls(
            imageRows.map((img) => img.storage_path),
            SIGNED_URL_EXPIRES_SECONDS,
          )
      : Promise.resolve({ data: null }),
  ]);

  if (questionsResult.error) {
    return NextResponse.json(
      { error: "Không thể tải chi tiết đề thi của bài nộp." },
      { status: 500 },
    );
  }

  const rawQuestions = questionsResult.rows;

  const signedUrlMap = new Map<string, string>();
  if (signedBatchResult.data) {
    for (const item of signedBatchResult.data) {
      if (item.path && item.signedUrl) {
        signedUrlMap.set(item.path, item.signedUrl);
      }
    }
  }

  const answersMap =
    submission.answers &&
    typeof submission.answers === "object" &&
    !Array.isArray(submission.answers)
      ? (submission.answers as Record<string, unknown>)
      : {};

  const essayGradesMap =
    submission.essay_grades &&
    typeof submission.essay_grades === "object" &&
    !Array.isArray(submission.essay_grades)
      ? (submission.essay_grades as Record<string, unknown>)
      : {};

  const questions = rawQuestions.map((q) => {
    const maxPoints = Number(q.max_points);
    const studentRawAnswer = answersMap[q.id];
    const solutionSteps = answersRevealed
      ? normalizeSolutionSteps(q.solution_steps)
      : [];

    if (q.part_type === "mcq") {
      const graded = gradeMcq(studentRawAnswer, q.correct_answer, maxPoints);
      return {
        id: q.id,
        order_index: q.order_index,
        part_type: q.part_type as "mcq",
        max_points: maxPoints,
        topic_code: q.topic_code,
        difficulty: q.difficulty,
        id6_code: q.id6_code,
        stem: q.stem,
        image_url: q.image_url,
        options: toMcqOptions(q.options),
        correct_answer: answersRevealed ? graded.normalizedCorrect : null,
        student_answer: graded.normalizedStudent,
        earned_score: answersRevealed ? graded.score : null,
        is_correct: answersRevealed ? graded.isCorrect : null,
        is_answered: graded.normalizedStudent !== null,
        raw_solution: answersRevealed ? q.raw_solution : null,
        solution_steps: answersRevealed ? solutionSteps : [],
      };
    }

    if (q.part_type === "true_false") {
      const tfOptions = toFullTrueFalseOptions(q.options);
      const graded = gradeTrueFalse(studentRawAnswer, tfOptions, maxPoints);
      const isAnswered = Object.keys(graded.sanitizedAnswer).length > 0;
      return {
        id: q.id,
        order_index: q.order_index,
        part_type: q.part_type as "true_false",
        max_points: maxPoints,
        topic_code: q.topic_code,
        difficulty: q.difficulty,
        id6_code: q.id6_code,
        stem: q.stem,
        image_url: q.image_url,
        options: answersRevealed
          ? tfOptions
          : toStudentSafeTrueFalseOptions(q.options),
        correct_answer: null,
        student_answer: graded.sanitizedAnswer,
        earned_score: answersRevealed ? graded.score : null,
        is_correct: answersRevealed ? graded.isFullyCorrect : null,
        is_answered: isAnswered,
        true_false_correct_count: answersRevealed
          ? graded.correctCount
          : undefined,
        true_false_total_count: graded.totalCount,
        true_false_details: answersRevealed ? graded.items : undefined,
        raw_solution: answersRevealed ? q.raw_solution : null,
        solution_steps: answersRevealed ? solutionSteps : [],
      };
    }

    if (q.part_type === "short_answer") {
      const graded = gradeShortAnswer(
        studentRawAnswer,
        q.correct_answer,
        maxPoints,
      );
      return {
        id: q.id,
        order_index: q.order_index,
        part_type: q.part_type as "short_answer",
        max_points: maxPoints,
        topic_code: q.topic_code,
        difficulty: q.difficulty,
        id6_code: q.id6_code,
        stem: q.stem,
        image_url: q.image_url,
        options: null,
        correct_answer: answersRevealed ? graded.normalizedCorrect : null,
        student_answer: graded.normalizedStudent || null,
        earned_score: answersRevealed ? graded.score : null,
        is_correct: answersRevealed ? graded.isCorrect : null,
        is_answered: Boolean(graded.normalizedStudent),
        raw_solution: answersRevealed ? q.raw_solution : null,
        solution_steps: answersRevealed ? solutionSteps : [],
      };
    }

    // essay
    const rawGrade = essayGradesMap[q.id];
    const gradeObj =
      rawGrade && typeof rawGrade === "object" && !Array.isArray(rawGrade)
        ? (rawGrade as Partial<EssayGradeItem>)
        : null;
    const isGraded =
      submission.status === "graded" ||
      (gradeObj !== null && typeof gradeObj.score === "number");
    const teacherScore =
      gradeObj && typeof gradeObj.score === "number"
        ? Number(gradeObj.score)
        : null;
    const teacherFeedback =
      gradeObj && typeof gradeObj.feedback === "string"
        ? gradeObj.feedback
        : null;

    const qImages = imageRows
      .filter((img) => img.question_id === q.id)
      .map((img) => ({
        id: img.id,
        question_id: img.question_id,
        file_size_bytes: img.file_size_bytes,
        order_index: img.order_index,
        signed_url: submission.essay_images_cleaned
          ? null
          : (signedUrlMap.get(img.storage_path) ?? null),
      }));

    return {
      id: q.id,
      order_index: q.order_index,
      part_type: q.part_type as "essay",
      max_points: maxPoints,
      topic_code: q.topic_code,
      difficulty: q.difficulty,
      id6_code: q.id6_code,
      stem: q.stem,
      image_url: q.image_url,
      options: null,
      correct_answer: null,
      student_answer: null,
      earned_score: teacherScore,
      is_correct:
        isGraded && teacherScore !== null ? teacherScore >= maxPoints : null,
      is_answered: qImages.length > 0,
      teacher_feedback: teacherFeedback,
      essay_images: qImages,
      raw_solution: answersRevealed ? q.raw_solution : null,
      solution_steps: answersRevealed ? solutionSteps : [],
    };
  });

  return NextResponse.json({
    answers_revealed: answersRevealed,
    answers_hidden_reason: answersHiddenReason,
    submission: {
      id: submission.id,
      exam_id: submission.exam_id,
      attempt_number: submission.attempt_number,
      status: submission.status,
      auto_score: Number(submission.auto_score),
      essay_score: Number(submission.essay_score),
      total_score: Number(submission.total_score),
      tab_switch_count: submission.tab_switch_count,
      total_away_seconds: submission.total_away_seconds,
      auto_submit_reason: submission.auto_submit_reason ?? null,
      essay_images_cleaned: submission.essay_images_cleaned,
      started_at: submission.started_at,
      submitted_at: submission.submitted_at,
      graded_at: submission.graded_at,
    },
    exam,
    questions,
    student: {
      id: auth.user.id,
      fullName: auth.profile.full_name,
      username: auth.profile.username,
      className: auth.className,
      grade: auth.grade,
    },
  });
}
