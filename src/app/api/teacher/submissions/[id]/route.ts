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
      "id, exam_id, student_id, attempt_number, status, answers, auto_score, essay_score, total_score, essay_grades, tab_switch_count, total_away_seconds, auto_submit_reason, focus_logs, essay_images_cleaned, started_at, submitted_at, graded_at, profiles(id, full_name, username, classes(id, name, grade)), mock_exams(id, title, grade, duration_minutes, enable_proctoring, max_tab_switches, scoring_config)",
    )
    .eq("id", id)
    .maybeSingle();

  if (subError || !submission) {
    return NextResponse.json(
      { error: "Không tìm thấy bài nộp." },
      { status: 404 },
    );
  }

  const [
    { data: questions },
    { data: images },
    { data: examSubmissionsList },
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
      .select("id, status")
      .eq("exam_id", submission.exam_id)
      .order("submitted_at", { ascending: true }),
  ]);

  const orderedSubs = examSubmissionsList ?? [];
  const currentIdx = orderedSubs.findIndex((s) => s.id === id);
  const prevSubmissionId = currentIdx > 0 ? orderedSubs[currentIdx - 1].id : null;
  const nextSubmissionId =
    currentIdx >= 0 && currentIdx < orderedSubs.length - 1
      ? orderedSubs[currentIdx + 1].id
      : null;
  const pendingRemainingCount = orderedSubs.filter(
    (s) => s.status === "pending_essay",
  ).length;
  const nextPendingSubmissionId =
    orderedSubs.find((s) => s.status === "pending_essay" && s.id !== id)?.id ??
    null;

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
    submissionIndex: currentIdx >= 0 ? currentIdx + 1 : 0,
    totalExamSubmissions: orderedSubs.length,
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
  const { data: existing, error: fetchError } = await admin
    .from("exam_submissions")
    .select("id, exam_id, student_id, attempt_number")
    .eq("id", id)
    .maybeSingle();

  if (fetchError || !existing) {
    return NextResponse.json(
      { error: "Không tìm thấy bài nộp để xóa." },
      { status: 404 },
    );
  }

  // Best-effort cleanup of private essay images in Storage
  const { data: imgs } = await admin
    .from("essay_images")
    .select("storage_path")
    .eq("submission_id", id);
  const paths = (imgs ?? []).map((img) => img.storage_path).filter(Boolean);
  if (paths.length > 0) {
    await admin.storage.from("essay-submissions").remove(paths);
  }

  const { error: deleteError } = await admin
    .from("exam_submissions")
    .delete()
    .eq("id", id);

  if (deleteError) {
    return NextResponse.json(
      { error: "Không thể xóa bài nộp." },
      { status: 500 },
    );
  }

  // Remove matching attempt session so future retakes do not collide
  await admin
    .from("exam_attempt_sessions")
    .delete()
    .eq("exam_id", existing.exam_id)
    .eq("student_id", existing.student_id)
    .eq("attempt_number", existing.attempt_number);

  return NextResponse.json({ ok: true });
}
