import { NextResponse } from "next/server";
import { isUuid, requireTeacher } from "../../../_auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { DIFFICULTY_LABELS, findLessonByCode } from "@/lib/curriculum/kntt";
import type {
  DifficultyLevel,
  EssayGradeItem,
  ExamQuestionRow,
  TrueFalseOption,
} from "@/types/database";

type RouteContext = { params: Promise<{ id: string }> };

function normalizeShortAnswer(value: string): string {
  return value.trim().replace(/\s+/g, "").replace(/,/g, ".").toLowerCase();
}

function computeQuestionEarned(
  question: ExamQuestionRow,
  answers: Record<string, unknown>,
  essayGrades: Record<string, EssayGradeItem>,
): number | null {
  const maxPts = Number(question.max_points ?? 0);
  if (question.part_type === "mcq") {
    const ans = answers[question.id];
    if (typeof ans !== "string" || !question.correct_answer) return 0;
    return ans.trim().toUpperCase() === question.correct_answer.trim().toUpperCase()
      ? maxPts
      : 0;
  }

  if (question.part_type === "true_false") {
    const options = Array.isArray(question.options)
      ? (question.options as unknown as TrueFalseOption[])
      : [];
    const stuMap = answers[question.id];
    if (!stuMap || typeof stuMap !== "object" || options.length === 0) return 0;
    let right = 0;
    for (const opt of options) {
      const stuVal = (stuMap as Record<string, unknown>)[opt.id];
      if (typeof stuVal === "boolean" && stuVal === opt.answer) {
        right += 1;
      }
    }
    const factor =
      right === 4 ? 1 : right === 3 ? 0.5 : right === 2 ? 0.25 : right === 1 ? 0.1 : 0;
    return Number((maxPts * factor).toFixed(4));
  }

  if (question.part_type === "short_answer") {
    const ans = answers[question.id];
    if (typeof ans !== "string" || !question.correct_answer) return 0;
    const normStu = normalizeShortAnswer(ans);
    const normRef = normalizeShortAnswer(question.correct_answer);
    if (!normStu) return 0;
    if (normStu === normRef) return maxPts;
    const numStu = Number(normStu);
    const numRef = Number(normRef);
    if (
      Number.isFinite(numStu) &&
      Number.isFinite(numRef) &&
      Math.abs(numStu - numRef) <= 1e-6
    ) {
      return maxPts;
    }
    return 0;
  }

  // essay
  const gradeItem = essayGrades[question.id];
  if (!gradeItem || typeof gradeItem.score !== "number") return null;
  return Math.max(0, Math.min(maxPts, gradeItem.score));
}

export async function GET(_request: Request, context: RouteContext) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return NextResponse.json(
      { error: "Mã đề thi không hợp lệ." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  const [
    { data: exam, error: examError },
    { data: questions },
    { data: submissions },
  ] = await Promise.all([
    admin.from("mock_exams").select("*").eq("id", id).maybeSingle(),
    admin
      .from("exam_questions")
      .select("*")
      .eq("exam_id", id)
      .order("order_index", { ascending: true }),
    admin
      .from("exam_submissions")
      .select(
        "*, profiles(id, full_name, username, classes(id, name, grade))",
      )
      .eq("exam_id", id)
      .order("submitted_at", { ascending: false }),
  ]);

  if (examError || !exam) {
    return NextResponse.json(
      { error: "Không tìm thấy đề thi thử." },
      { status: 404 },
    );
  }

  const qList = questions ?? [];
  const subList = submissions ?? [];

  const uniqueStudents = new Set(subList.map((s) => s.student_id)).size;
  const gradedSubs = subList.filter((s) => s.status === "graded");
  const pendingCount = subList.filter((s) => s.status === "pending_essay").length;

  const scores = gradedSubs
    .map((s) => Number(s.total_score ?? 0))
    .sort((a, b) => a - b);
  const avgScore =
    scores.length > 0
      ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2))
      : null;
  const minScore = scores.length > 0 ? scores[0] : null;
  const maxScore = scores.length > 0 ? scores[scores.length - 1] : null;
  const medianScore =
    scores.length > 0
      ? scores.length % 2 === 1
        ? scores[Math.floor(scores.length / 2)]
        : Number(
            (
              (scores[scores.length / 2 - 1] + scores[scores.length / 2]) /
              2
            ).toFixed(2),
          )
      : null;

  const buckets = [
    { label: "0 – <2", min: 0, max: 2, count: 0 },
    { label: "2 – <4", min: 2, max: 4, count: 0 },
    { label: "4 – <5", min: 4, max: 5, count: 0 },
    { label: "5 – <6.5", min: 5, max: 6.5, count: 0 },
    { label: "6.5 – <8", min: 6.5, max: 8, count: 0 },
    { label: "8 – <9", min: 8, max: 9, count: 0 },
    { label: "9 – 10", min: 9, max: 10.01, count: 0 },
  ];
  for (const s of scores) {
    const b = buckets.find((bucket) => s >= bucket.min && s < bucket.max);
    if (b) b.count += 1;
    else if (s >= 10) buckets[buckets.length - 1].count += 1;
  }

  // Topic & difficulty breakdown across all submitted answers
  const topicAgg = new Map<
    string,
    {
      topicCode: string;
      lessonTitle: string;
      chapterTitle: string;
      grade: number | null;
      questionCount: number;
      earnedSum: number;
      maxSum: number;
      attempts: number;
    }
  >();

  const diffAgg = new Map<
    DifficultyLevel,
    {
      difficulty: DifficultyLevel;
      label: string;
      questionCount: number;
      earnedSum: number;
      maxSum: number;
      attempts: number;
    }
  >([
    ["B", { difficulty: "B", label: DIFFICULTY_LABELS.B, questionCount: 0, earnedSum: 0, maxSum: 0, attempts: 0 }],
    ["H", { difficulty: "H", label: DIFFICULTY_LABELS.H, questionCount: 0, earnedSum: 0, maxSum: 0, attempts: 0 }],
    ["V", { difficulty: "V", label: DIFFICULTY_LABELS.V, questionCount: 0, earnedSum: 0, maxSum: 0, attempts: 0 }],
  ]);

  const seenTopicQuestions = new Set<string>();
  const seenDiffQuestions = new Set<string>();

  for (const q of qList) {
    const code = q.topic_code?.toUpperCase() || "UNCLASSIFIED";
    if (!seenTopicQuestions.has(q.id)) {
      seenTopicQuestions.add(q.id);
      const lesson = code !== "UNCLASSIFIED" ? findLessonByCode(code) : null;
      const cur = topicAgg.get(code) ?? {
        topicCode: code,
        lessonTitle: lesson?.title ?? "Chưa phân loại bài học",
        chapterTitle: lesson
          ? `Chương ${lesson.chapterRoman}: ${lesson.chapterTitle}`
          : "Chưa gắn mã 6 ký tự",
        grade: lesson?.grade ?? null,
        questionCount: 0,
        earnedSum: 0,
        maxSum: 0,
        attempts: 0,
      };
      cur.questionCount += 1;
      topicAgg.set(code, cur);
    }

    if (
      q.difficulty &&
      (q.difficulty === "B" || q.difficulty === "H" || q.difficulty === "V") &&
      !seenDiffQuestions.has(q.id)
    ) {
      seenDiffQuestions.add(q.id);
      const d = diffAgg.get(q.difficulty);
      if (d) d.questionCount += 1;
    }

    const maxPts = Number(q.max_points ?? 0);
    for (const sub of subList) {
      const answers =
        sub.answers && typeof sub.answers === "object"
          ? (sub.answers as Record<string, unknown>)
          : {};
      const essayGrades =
        sub.essay_grades && typeof sub.essay_grades === "object"
          ? (sub.essay_grades as unknown as Record<string, EssayGradeItem>)
          : {};

      const earned = computeQuestionEarned(q, answers, essayGrades);
      if (earned === null) continue;

      const tEntry = topicAgg.get(code);
      if (tEntry) {
        tEntry.earnedSum += earned;
        tEntry.maxSum += maxPts;
        tEntry.attempts += 1;
      }

      if (
        q.difficulty &&
        (q.difficulty === "B" || q.difficulty === "H" || q.difficulty === "V")
      ) {
        const dEntry = diffAgg.get(q.difficulty);
        if (dEntry) {
          dEntry.earnedSum += earned;
          dEntry.maxSum += maxPts;
          dEntry.attempts += 1;
        }
      }
    }
  }

  const topics = [...topicAgg.values()]
    .map((t) => ({
      ...t,
      accuracyPct:
        t.maxSum > 0 ? Number(((t.earnedSum / t.maxSum) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => a.accuracyPct - b.accuracyPct);

  const difficulties = [...diffAgg.values()].map((d) => ({
    ...d,
    accuracyPct:
      d.maxSum > 0 ? Number(((d.earnedSum / d.maxSum) * 100).toFixed(1)) : 0,
  }));

  const mappedSubs = subList.map((s) => {
    const profRaw = s.profiles as unknown;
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

    return {
      id: s.id,
      student_id: s.student_id,
      student_name: pObj?.full_name ?? "Học sinh",
      username: pObj?.username ?? "",
      class_name: cObj?.name ?? "",
      attempt_number: s.attempt_number,
      status: s.status,
      auto_score: Number(s.auto_score ?? 0),
      essay_score: Number(s.essay_score ?? 0),
      total_score: Number(s.total_score ?? 0),
      tab_switch_count: s.tab_switch_count ?? 0,
      total_away_seconds: s.total_away_seconds ?? 0,
      submitted_at: s.submitted_at,
      graded_at: s.graded_at,
    };
  });

  const proctoringWarnings = mappedSubs.filter((s) => s.tab_switch_count > 0);

  return NextResponse.json({
    exam: {
      id: exam.id,
      title: exam.title,
      grade: exam.grade,
      duration_minutes: exam.duration_minutes,
      status: exam.status,
      enable_proctoring: exam.enable_proctoring,
    },
    summary: {
      totalSubmissions: subList.length,
      uniqueStudents,
      gradedCount: gradedSubs.length,
      pendingCount,
      avgScore,
      minScore,
      maxScore,
      medianScore,
      proctoringWarningCount: proctoringWarnings.length,
    },
    buckets,
    topics,
    difficulties,
    proctoringWarnings,
    submissions: mappedSubs,
  });
}
