import { NextResponse } from "next/server";
import { isUuid, requireTeacher } from "../../../_auth";
import {
  buildTopWeakTopics,
  computeDurationSeconds,
  computeExamMaxPoints,
  evaluateQuestionAttempt,
  extractTopicCode5,
  formatDateShortVN,
  normalizeToTen,
  type AnalyticsQuestionInput,
  type WeakTopicEntry,
} from "../../../_analytics";
import { createAdminClient } from "@/lib/supabase/admin";
import type { EssayGradeItem, SubmissionStatus } from "@/types/database";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };
type TimeRange = "7d" | "30d" | "all";

function parseRange(raw: string | null): TimeRange {
  if (raw === "7d" || raw === "30d") return raw;
  return "all";
}

export async function GET(request: Request, context: RouteContext) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return NextResponse.json(
      { error: "Mã học sinh không hợp lệ." },
      { status: 400 },
    );
  }

  const url = new URL(request.url);
  const range = parseRange(url.searchParams.get("range"));

  const admin = createAdminClient();
  const { data: studentRow, error: studentError } = await admin
    .from("profiles")
    .select(
      "id, full_name, username, role, class_id, is_locked, created_at, classes(id, name, grade)",
    )
    .eq("id", id)
    .maybeSingle();

  if (studentError || !studentRow || studentRow.role !== "student") {
    return NextResponse.json(
      { error: "Không tìm thấy học sinh." },
      { status: 404 },
    );
  }

  let subQuery = admin
    .from("exam_submissions")
    .select(
      "id, exam_id, attempt_number, status, answers, auto_score, essay_score, total_score, essay_grades, tab_switch_count, total_away_seconds, started_at, submitted_at, graded_at, mock_exams(id, title, grade, duration_minutes, scoring_config)",
    )
    .eq("student_id", id)
    .order("submitted_at", { ascending: false });

  if (range !== "all") {
    const days = range === "7d" ? 7 : 30;
    const cutoffIso = new Date(
      Date.now() - days * 24 * 60 * 60 * 1000,
    ).toISOString();
    subQuery = subQuery.gte("submitted_at", cutoffIso);
  }

  const { data: rawSubs, error: subsError } = await subQuery;
  if (subsError) {
    return NextResponse.json(
      { error: "Không thể tải lịch sử làm bài của học sinh." },
      { status: 500 },
    );
  }

  const subList = rawSubs ?? [];
  const examIds = [...new Set(subList.map((s) => s.exam_id))];

  const questionsByExam = new Map<string, AnalyticsQuestionInput[]>();
  if (examIds.length > 0) {
    const { data: questionRows, error: qError } = await admin
      .from("exam_questions")
      .select(
        "id, exam_id, order_index, part_type, max_points, topic_code, id6_code, options, correct_answer",
      )
      .in("exam_id", examIds)
      .order("order_index", { ascending: true });

    if (qError) {
      return NextResponse.json(
        { error: "Không thể tải dữ liệu câu hỏi để thống kê." },
        { status: 500 },
      );
    }

    for (const q of questionRows ?? []) {
      const list = questionsByExam.get(q.exam_id) ?? [];
      list.push({
        id: q.id,
        order_index: q.order_index,
        part_type: q.part_type,
        max_points: Number(q.max_points ?? 0),
        topic_code: q.topic_code,
        id6_code: q.id6_code,
        options: q.options,
        correct_answer: q.correct_answer,
      });
      questionsByExam.set(q.exam_id, list);
    }
  }

  const weakEntries: WeakTopicEntry[] = [];

  const mappedSubmissions = subList.map((sub) => {
    const examRaw = sub.mock_exams as unknown;
    const examObj = Array.isArray(examRaw) ? examRaw[0] : examRaw;
    const eObj =
      examObj && typeof examObj === "object" && "id" in examObj
        ? (examObj as {
            id: string;
            title: string;
            grade: number;
            duration_minutes: number;
            scoring_config: unknown;
          })
        : null;

    const qList = questionsByExam.get(sub.exam_id) ?? [];
    const maxScore = computeExamMaxPoints(qList, eObj?.scoring_config);
    const totalScore = Number(sub.total_score ?? 0);
    const score10 = normalizeToTen(totalScore, maxScore);
    const hasEssay = qList.some((q) => q.part_type === "essay");

    const answers =
      sub.answers && typeof sub.answers === "object" && !Array.isArray(sub.answers)
        ? (sub.answers as Record<string, unknown>)
        : {};
    const essayGrades =
      sub.essay_grades &&
      typeof sub.essay_grades === "object" &&
      !Array.isArray(sub.essay_grades)
        ? (sub.essay_grades as unknown as Record<string, EssayGradeItem>)
        : {};

    for (const q of qList) {
      const code5 = extractTopicCode5(q);
      if (!code5) continue;
      const evaluated = evaluateQuestionAttempt(q, answers, essayGrades);
      if (!evaluated) continue;
      weakEntries.push({
        topicCode: code5,
        questionNumber: q.order_index + 1,
        isWrong: evaluated.isWrong,
      });
    }

    return {
      id: sub.id,
      exam_id: sub.exam_id,
      exam_title: eObj?.title ?? "Đề thi thử",
      exam_grade: eObj?.grade ?? null,
      attempt_number: sub.attempt_number,
      status: sub.status as SubmissionStatus,
      has_essay: hasEssay,
      auto_score: Number(sub.auto_score ?? 0),
      essay_score: Number(sub.essay_score ?? 0),
      total_score: totalScore,
      max_score: maxScore,
      score10,
      duration_seconds: computeDurationSeconds(sub.started_at, sub.submitted_at),
      tab_switch_count: sub.tab_switch_count ?? 0,
      total_away_seconds: sub.total_away_seconds ?? 0,
      started_at: sub.started_at,
      submitted_at: sub.submitted_at,
      graded_at: sub.graded_at,
    };
  });

  const scores10 = mappedSubmissions.map((s) => s.score10);
  const totalAttempts = mappedSubmissions.length;
  const avgScore10 =
    totalAttempts > 0
      ? Number(
          (scores10.reduce((sum, val) => sum + val, 0) / totalAttempts).toFixed(2),
        )
      : null;
  const maxScore10 =
    totalAttempts > 0 ? Math.max(...scores10) : null;
  const minScore10 =
    totalAttempts > 0 ? Math.min(...scores10) : null;
  const passCount = scores10.filter((s) => s >= 5).length;
  const passRatePct =
    totalAttempts > 0
      ? Number(((passCount / totalAttempts) * 100).toFixed(1))
      : null;

  const progressPoints = [...mappedSubmissions]
    .sort(
      (a, b) =>
        new Date(a.submitted_at).getTime() - new Date(b.submitted_at).getTime(),
    )
    .map((s) => ({
      submissionId: s.id,
      examId: s.exam_id,
      examTitle: s.exam_title,
      submittedAt: s.submitted_at,
      dateLabel: formatDateShortVN(s.submitted_at),
      score10: s.score10,
      rawScore: s.total_score,
      maxScore: s.max_score,
      status: s.status,
    }));

  const topWeakTopics = buildTopWeakTopics(weakEntries, 5);

  const clsRaw = studentRow.classes as unknown;
  const cls = Array.isArray(clsRaw) ? clsRaw[0] : clsRaw;
  const classObj =
    cls && typeof cls === "object" && "id" in cls
      ? (cls as { id: string; name: string; grade: number })
      : null;

  return NextResponse.json({
    student: {
      id: studentRow.id,
      full_name: studentRow.full_name,
      username: studentRow.username,
      class_id: studentRow.class_id,
      is_locked: studentRow.is_locked,
      created_at: studentRow.created_at,
      class: classObj,
    },
    range,
    kpi: {
      totalAttempts,
      avgScore10,
      maxScore10,
      minScore10,
      passCount,
      passRatePct,
    },
    progressPoints,
    topWeakTopics,
    submissions: mappedSubmissions,
  });
}
