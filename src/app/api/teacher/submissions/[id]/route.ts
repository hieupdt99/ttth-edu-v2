import { NextResponse } from "next/server";
import { isUuid, requireTeacher } from "../../_auth";
import {
  computeDurationSeconds,
  computeExamMaxPoints,
  normalizeToTen,
} from "../../_analytics";
import { createAdminClient } from "@/lib/supabase/admin";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: RouteContext) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return NextResponse.json(
      { error: "Mã bài nộp không hợp lệ." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  const { data: submission, error: subError } = await admin
    .from("exam_submissions")
    .select(
      "id, exam_id, student_id, attempt_number, status, answers, auto_score, essay_score, total_score, essay_grades, tab_switch_count, total_away_seconds, auto_submit_reason, focus_logs, essay_images_cleaned, started_at, submitted_at, graded_at, updated_at, profiles(id, full_name, username, classes(id, name, grade)), mock_exams(id, title, grade, duration_minutes, enable_proctoring, max_tab_switches, scoring_config)",
    )
    .eq("id", id)
    .maybeSingle();

  if (subError || !submission) {
    return NextResponse.json(
      { error: "Không tìm thấy bài nộp." },
      { status: 404 },
    );
  }

  const submittedAtQuoted = `"${submission.submitted_at}"`;
  const idQuoted = `"${id}"`;
  const beforeFilter = `submitted_at.lt.${submittedAtQuoted},and(submitted_at.eq.${submittedAtQuoted},id.lt.${idQuoted})`;
  const afterFilter = `submitted_at.gt.${submittedAtQuoted},and(submitted_at.eq.${submittedAtQuoted},id.gt.${idQuoted})`;

  const [
    { data: questions },
    { data: images },
    { data: prevSubRow },
    { data: nextSubRow },
    { data: nextPendingAfterRow },
    { data: firstPendingOtherRow },
    { count: pendingRemainingCountRaw },
    { count: totalExamSubmissionsRaw },
    { count: precedingCountRaw },
  ] = await Promise.all([
    admin
      .from("exam_questions")
      .select(
        "id, exam_id, order_index, part_type, max_points, topic_code, difficulty, id6_code, stem, image_url, options, correct_answer, raw_solution, solution_steps",
      )
      .eq("exam_id", submission.exam_id)
      .order("order_index", { ascending: true }),
    admin
      .from("essay_images")
      .select(
        "id, submission_id, question_id, storage_path, file_size_bytes, order_index, created_at",
      )
      .eq("submission_id", id)
      .order("order_index", { ascending: true }),
    admin
      .from("exam_submissions")
      .select("id")
      .eq("exam_id", submission.exam_id)
      .or(beforeFilter)
      .order("submitted_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from("exam_submissions")
      .select("id")
      .eq("exam_id", submission.exam_id)
      .or(afterFilter)
      .order("submitted_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle(),
    admin
      .from("exam_submissions")
      .select("id")
      .eq("exam_id", submission.exam_id)
      .eq("status", "pending_essay")
      .or(afterFilter)
      .order("submitted_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle(),
    admin
      .from("exam_submissions")
      .select("id")
      .eq("exam_id", submission.exam_id)
      .eq("status", "pending_essay")
      .neq("id", id)
      .order("submitted_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle(),
    admin
      .from("exam_submissions")
      .select("id", { count: "exact", head: true })
      .eq("exam_id", submission.exam_id)
      .eq("status", "pending_essay"),
    admin
      .from("exam_submissions")
      .select("id", { count: "exact", head: true })
      .eq("exam_id", submission.exam_id),
    admin
      .from("exam_submissions")
      .select("id", { count: "exact", head: true })
      .eq("exam_id", submission.exam_id)
      .or(beforeFilter),
  ]);

  const prevSubmissionId = prevSubRow?.id ?? null;
  const nextSubmissionId = nextSubRow?.id ?? null;
  const pendingRemainingCount = pendingRemainingCountRaw ?? 0;
  const nextPendingSubmissionId =
    nextPendingAfterRow?.id ?? firstPendingOtherRow?.id ?? null;
  const totalExamSubmissions = totalExamSubmissionsRaw ?? 0;
  const submissionIndex =
    totalExamSubmissions > 0 ? (precedingCountRaw ?? 0) + 1 : 0;

  // Create Signed URLs in 1 batched call (1 hour) for private essay-submissions bucket
  const imageList = images ?? [];
  const signedMap = new Map<string, string>();
  if (imageList.length > 0) {
    const { data: signedBatch } = await admin.storage
      .from("essay-submissions")
      .createSignedUrls(
        imageList.map((img) => img.storage_path),
        3600,
      );
    for (const item of signedBatch ?? []) {
      if (item.path && item.signedUrl) {
        signedMap.set(item.path, item.signedUrl);
      }
    }
  }
  const signedImages = imageList.map((img) => ({
    ...img,
    signed_url: signedMap.get(img.storage_path) ?? null,
  }));

  const profRaw = submission.profiles as unknown;
  const prof = Array.isArray(profRaw) ? profRaw[0] : profRaw;
  const pObj =
    prof && typeof prof === "object"
      ? (prof as {
          id: string;
          full_name: string;
          username: string | null;
          classes?: unknown;
        })
      : null;
  const clsRaw = pObj?.classes;
  const cls = Array.isArray(clsRaw) ? clsRaw[0] : clsRaw;
  const cObj =
    cls && typeof cls === "object" && "name" in cls
      ? (cls as { id: string; name: string; grade: number })
      : null;

  const examRaw = submission.mock_exams as unknown;
  const examObj = Array.isArray(examRaw) ? examRaw[0] : examRaw;
  const eObj =
    examObj && typeof examObj === "object" && "id" in examObj
      ? (examObj as {
          id: string;
          title: string;
          grade: number;
          duration_minutes: number;
          enable_proctoring: boolean;
          max_tab_switches?: number | null;
          scoring_config?: unknown;
        })
      : null;

  const qList = questions ?? [];
  const examMaxPoints = computeExamMaxPoints(
    qList.map((q) => ({ max_points: Number(q.max_points ?? 0) })),
    eObj?.scoring_config,
  );
  const totalScoreNum = Number(submission.total_score ?? 0);
  const score10 = normalizeToTen(totalScoreNum, examMaxPoints);
  const durationSeconds = computeDurationSeconds(
    submission.started_at,
    submission.submitted_at,
  );

  return NextResponse.json({
    submission: {
      id: submission.id,
      exam_id: submission.exam_id,
      student_id: submission.student_id,
      attempt_number: submission.attempt_number,
      status: submission.status,
      answers: submission.answers,
      auto_score: Number(submission.auto_score ?? 0),
      essay_score: Number(submission.essay_score ?? 0),
      total_score: totalScoreNum,
      essay_grades: submission.essay_grades,
      tab_switch_count: submission.tab_switch_count ?? 0,
      total_away_seconds: submission.total_away_seconds ?? 0,
      auto_submit_reason: submission.auto_submit_reason ?? null,
      focus_logs: submission.focus_logs,
      essay_images_cleaned: submission.essay_images_cleaned,
      started_at: submission.started_at,
      submitted_at: submission.submitted_at,
      graded_at: submission.graded_at,
      updated_at: submission.updated_at,
      student: {
        id: pObj?.id ?? submission.student_id,
        full_name: pObj?.full_name ?? "Học sinh",
        username: pObj?.username ?? "",
        class_name: cObj?.name ?? "Chưa phân lớp",
      },
      exam: eObj
        ? {
            id: eObj.id,
            title: eObj.title,
            grade: eObj.grade,
            duration_minutes: eObj.duration_minutes,
            enable_proctoring: eObj.enable_proctoring,
            max_tab_switches: eObj.max_tab_switches ?? null,
          }
        : null,
    },
    questions: qList,
    essayImages: signedImages,
    nextPendingSubmissionId,
    pendingRemainingCount,
    prevSubmissionId,
    nextSubmissionId,
    examMaxPoints,
    score10,
    durationSeconds,
    submissionIndex,
    totalExamSubmissions,
  });
}

export async function DELETE(_request: Request, context: RouteContext) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return NextResponse.json(
      { error: "Mã bài nộp không hợp lệ." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();

  // Xóa nguyên tử trong DB trước (exam_submissions + essay_images cascade + exam_attempt_sessions)
  const { data: rpcRows, error: rpcError } = await admin.rpc(
    "delete_submission_atomic",
    {
      p_submission_id: id,
    },
  );

  if (rpcError) {
    console.error("[teacher/submissions/delete] delete_submission_atomic error:", rpcError);
    return NextResponse.json(
      { error: "Không thể xóa bài nộp." },
      { status: 500 },
    );
  }

  const deletedRow = Array.isArray(rpcRows) ? rpcRows[0] : null;
  if (!deletedRow?.deleted) {
    return NextResponse.json(
      { error: "Không tìm thấy bài nộp để xóa." },
      { status: 404 },
    );
  }

  // CHỈ xóa file ảnh trên Supabase Storage SAU KHI DB transaction đã commit thành công
  const paths = (deletedRow.storage_paths ?? []).filter(
    (p): p is string => typeof p === "string" && p.length > 0,
  );
  let storageFailedCount = 0;

  for (let i = 0; i < paths.length; i += 100) {
    const chunk = paths.slice(i, i + 100);
    let removeError = (
      await admin.storage.from("essay-submissions").remove(chunk)
    ).error;

    if (removeError) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      removeError = (
        await admin.storage.from("essay-submissions").remove(chunk)
      ).error;
    }

    if (removeError) {
      console.error(
        "[teacher/submissions/delete] Failed to remove storage chunk after DB commit:",
        { submissionId: id, count: chunk.length, error: removeError },
      );
      storageFailedCount += chunk.length;
    }
  }

  return NextResponse.json({
    ok: true,
    ...(storageFailedCount > 0
      ? {
          storageWarning: `Đã xóa bài nộp nhưng có ${storageFailedCount} tệp ảnh trên Storage gặp lỗi mạng tạm thời; có thể dọn sau qua mục Tệp ảnh mồ côi.`,
        }
      : {}),
  });
}
