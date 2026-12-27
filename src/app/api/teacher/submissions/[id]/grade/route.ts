import { NextResponse } from "next/server";
import { isUuid, requireTeacher } from "../../../_auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { EssayGradeDraft, EssayGradeItem, Json } from "@/types/database";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return NextResponse.json(
      { error: "Mã bài nộp không hợp lệ." },
      { status: 400 },
    );
  }

  let body: {
    essayGrades?: Record<
      string,
      { score?: unknown; feedback?: unknown; aiDraft?: EssayGradeDraft }
    >;
    markGraded?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu chấm điểm không hợp lệ." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  const { data: submission, error: subError } = await admin
    .from("exam_submissions")
    .select("id, exam_id, auto_score, essay_grades")
    .eq("id", id)
    .maybeSingle();

  if (subError || !submission) {
    return NextResponse.json(
      { error: "Không tìm thấy bài nộp." },
      { status: 404 },
    );
  }

  const { data: essayQuestions, error: qError } = await admin
    .from("exam_questions")
    .select("id, max_points")
    .eq("exam_id", submission.exam_id)
    .eq("part_type", "essay");

  if (qError) {
    return NextResponse.json(
      { error: "Không thể xác minh biểu điểm tự luận." },
      { status: 500 },
    );
  }

  const existingGrades =
    submission.essay_grades && typeof submission.essay_grades === "object"
      ? (submission.essay_grades as unknown as Record<string, EssayGradeItem>)
      : {};

  const incoming = body.essayGrades ?? {};
  const nextGrades: Record<string, EssayGradeItem> = { ...existingGrades };
  let essayScore = 0;

  for (const q of essayQuestions ?? []) {
    const maxPts = Number(q.max_points ?? 0);
    const input = incoming[q.id];
    const rawScore = input !== undefined ? Number(input.score) : Number(existingGrades[q.id]?.score ?? 0);
    const clampedScore = Number.isFinite(rawScore)
      ? Number(Math.max(0, Math.min(maxPts, rawScore)).toFixed(2))
      : 0;
    const feedback =
      input !== undefined && typeof input.feedback === "string"
        ? input.feedback.trim()
        : (existingGrades[q.id]?.feedback ?? "");

    nextGrades[q.id] = {
      score: clampedScore,
      feedback,
      ...(input?.aiDraft
        ? { aiDraft: input.aiDraft }
        : existingGrades[q.id]?.aiDraft
          ? { aiDraft: existingGrades[q.id].aiDraft }
          : {}),
    };
    essayScore += clampedScore;
  }

  const finalEssayScore = Number(essayScore.toFixed(2));
  const autoScore = Number(submission.auto_score ?? 0);
  const totalScore = Number((autoScore + finalEssayScore).toFixed(2));
  const markGraded = body.markGraded !== false;

  const { data: updated, error: updError } = await admin
    .from("exam_submissions")
    .update({
      essay_grades: nextGrades as unknown as NonNullable<Json>,
      essay_score: finalEssayScore,
      total_score: totalScore,
      status: markGraded ? "graded" : "pending_essay",
      graded_at: markGraded ? new Date().toISOString() : null,
    })
    .eq("id", id)
    .select("id, status, auto_score, essay_score, total_score, essay_grades, graded_at")
    .single();

  if (updError || !updated) {
    return NextResponse.json(
      { error: "Không thể lưu điểm tự luận." },
      { status: 500 },
    );
  }

  return NextResponse.json({
    submission: {
      id: updated.id,
      status: updated.status,
      auto_score: Number(updated.auto_score ?? 0),
      essay_score: Number(updated.essay_score ?? 0),
      total_score: Number(updated.total_score ?? 0),
      essay_grades: updated.essay_grades,
      graded_at: updated.graded_at,
    },
  });
}
