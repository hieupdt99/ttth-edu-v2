import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { StudentSafeQuestion } from "@/types/database";
import { isValidUuid, requireStudent } from "../../_auth";
import { toMcqOptions, toStudentSafeTrueFalseOptions } from "../../_grading";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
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

  const admin = createAdminClient();

  const { data: exam, error: examError } = await admin
    .from("mock_exams")
    .select(
      "id, title, grade, duration_minutes, status, max_attempts, open_at, close_at, enable_proctoring, max_tab_switches, answer_visibility_mode, answer_visibility_after_attempts",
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
      { error: "Đề thi hiện không ở trạng thái mở." },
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

  if (exam.close_at && now > new Date(exam.close_at)) {
    return NextResponse.json(
      { error: "Đề thi đã đóng." },
      { status: 403 },
    );
  }

  // Fetch submissions count, attempt sessions, and safe questions in parallel
  const [
    { data: existingSubs, error: subsError },
    { data: existingSessions, error: sessionsError },
    { data: rawQuestions, error: questionsError },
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
      .order("attempt_number", { ascending: true }),
    admin
      .from("exam_questions")
      .select(
        "id, exam_id, order_index, part_type, max_points, stem, image_url, options, created_at",
      )
      .eq("exam_id", examId)
      .order("order_index", { ascending: true }),
  ]);

  if (subsError) {
    return NextResponse.json(
      { error: "Không thể kiểm tra số lượt làm bài." },
      { status: 500 },
    );
  }

  if (sessionsError) {
    return NextResponse.json(
      { error: "Không thể khởi tạo phiên làm bài." },
      { status: 500 },
    );
  }

  if (questionsError) {
    return NextResponse.json(
      { error: "Không thể tải danh sách câu hỏi của đề thi." },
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

  const submittedAttemptSet = new Set(
    (existingSubs ?? []).map((row) => row.attempt_number),
  );
  const allSessions = existingSessions ?? [];

  // Nếu có phiên mở mồ côi đã có bài nộp tương ứng (dữ liệu cũ), chốt lại submitted_at
  const staleOpenSessionIds = allSessions
    .filter(
      (sess) =>
        sess.submitted_at === null &&
        submittedAttemptSet.has(sess.attempt_number),
    )
    .map((sess) => sess.id);

  if (staleOpenSessionIds.length > 0) {
    await admin
      .from("exam_attempt_sessions")
      .update({ submitted_at: now.toISOString() })
      .in("id", staleOpenSessionIds);
  }

  // Ưu tiên tái sử dụng phiên làm bài đang mở hợp lệ (chưa có bài nộp cùng attempt_number)
  const validOpenSessions = allSessions.filter(
    (sess) =>
      sess.submitted_at === null &&
      !submittedAttemptSet.has(sess.attempt_number),
  );
  const activeOpenSession =
    validOpenSessions.length > 0
      ? validOpenSessions[validOpenSessions.length - 1]
      : null;

  let activeAttemptNumber: number;
  let attemptStartedAt = now.toISOString();

  if (activeOpenSession) {
    activeAttemptNumber = activeOpenSession.attempt_number;
    attemptStartedAt = activeOpenSession.started_at;
  } else {
    // Tính số lượt mới lớn hơn mọi bài nộp VÀ mọi phiên cũ (kể cả phiên submitted_at != null bị sót)
    // để đảm bảo tuyệt đối không đụng unique (exam_id, student_id, attempt_number) hay kẹt lỗi 400 lúc nộp.
    const maxSubAttempt = (existingSubs ?? []).reduce(
      (max, row) => Math.max(max, row.attempt_number),
      0,
    );
    const maxSessionAttempt = allSessions.reduce(
      (max, row) => Math.max(max, row.attempt_number),
      0,
    );
    activeAttemptNumber = Math.max(maxSubAttempt, maxSessionAttempt) + 1;

    const { data: insertedSession, error: insertSessionError } = await admin
      .from("exam_attempt_sessions")
      .insert({
        exam_id: examId,
        student_id: auth.user.id,
        attempt_number: activeAttemptNumber,
        started_at: now.toISOString(),
      })
      .select("attempt_number, started_at")
      .single();

    if (insertSessionError) {
      if (insertSessionError.code === "23505") {
        const { data: raceSession } = await admin
          .from("exam_attempt_sessions")
          .select("attempt_number, started_at")
          .eq("exam_id", examId)
          .eq("student_id", auth.user.id)
          .is("submitted_at", null)
          .order("attempt_number", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (!raceSession) {
          return NextResponse.json(
            { error: "Không thể khởi tạo phiên làm bài. Vui lòng thử lại." },
            { status: 500 },
          );
        }
        activeAttemptNumber = raceSession.attempt_number;
        attemptStartedAt = raceSession.started_at;
      } else {
        return NextResponse.json(
          { error: "Không thể khởi tạo phiên làm bài." },
          { status: 500 },
        );
      }
    } else if (insertedSession?.started_at) {
      activeAttemptNumber = insertedSession.attempt_number;
      attemptStartedAt = insertedSession.started_at;
    }
  }

  const nextAttemptNumber = activeAttemptNumber;

  const safeQuestions: StudentSafeQuestion[] = (rawQuestions ?? []).map(
    (q) => {
      let safeOptions: StudentSafeQuestion["options"] = null;
      if (q.part_type === "mcq") {
        safeOptions = toMcqOptions(q.options);
      } else if (q.part_type === "true_false") {
        safeOptions = toStudentSafeTrueFalseOptions(q.options);
      }

      return {
        id: q.id,
        exam_id: q.exam_id,
        order_index: q.order_index,
        part_type: q.part_type,
        max_points: Number(q.max_points),
        stem: q.stem,
        image_url: q.image_url,
        options: safeOptions,
        created_at: q.created_at,
      };
    },
  );

  return NextResponse.json({
    exam,
    questions: safeQuestions,
    usedAttempts,
    attemptNumber: nextAttemptNumber,
    attemptStartedAt,
    student: {
      id: auth.user.id,
      fullName: auth.profile.full_name,
      username: auth.profile.username,
      className: auth.className,
      grade: auth.grade,
    },
    serverNow: now.toISOString(),
  });
}
