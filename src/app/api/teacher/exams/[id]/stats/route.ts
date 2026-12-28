import { NextResponse } from "next/server";
import { isUuid, requireTeacher } from "../../../_auth";
import {
  buildScoreBuckets10,
  buildTopWeakTopics,
  computeDurationSeconds,
  computeExamMaxPoints,
  computeMedian,
  evaluateQuestionAttempt,
  extractTopicCode5,
  normalizeToTen,
  type WeakTopicEntry,
} from "../../../_analytics";
import { createAdminClient } from "@/lib/supabase/admin";
import { DIFFICULTY_LABELS, findLessonByCode } from "@/lib/curriculum/kntt";
import type {
  DifficultyLevel,
  EssayGradeItem,
  SubmissionStatus,
} from "@/types/database";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const ACTIVE_SESSION_GRACE_MS = 120_000;

export async function GET(request: Request, context: RouteContext) {
  try {
    const auth = await requireTeacher();
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    if (!isUuid(id)) {
      return NextResponse.json(
        { error: "Mã đề thi không hợp lệ." },
        { status: 400 },
      );
    }

    const url = new URL(request.url);
    const mode = url.searchParams.get("mode");
    const admin = createAdminClient();

  // Lightweight polling mode for the 30s "Đang làm bài" live monitor:
  // NEVER pulls exam_questions, answers, focus_logs, or essay_grades.
  if (mode === "active") {
    const [
      { data: exam, error: examError },
      { data: openSessions },
      { data: submittedKeysRows },
    ] = await Promise.all([
      admin
        .from("mock_exams")
        .select("id, status, duration_minutes, close_at")
        .eq("id", id)
        .maybeSingle(),
      admin
        .from("exam_attempt_sessions")
        .select(
          "id, student_id, attempt_number, started_at, profiles(id, full_name, username, classes(id, name, grade))",
        )
        .eq("exam_id", id)
        .is("submitted_at", null)
        .order("started_at", { ascending: false }),
      admin
        .from("exam_submissions")
        .select("student_id, attempt_number")
        .eq("exam_id", id),
    ]);

    if (examError || !exam) {
      return NextResponse.json(
        { error: "Không tìm thấy đề thi thử." },
        { status: 404 },
      );
    }

    const now = new Date();
    const nowMs = now.getTime();
    const submittedAttemptKeys = new Set(
      (submittedKeysRows ?? []).map((s) => `${s.student_id}:${s.attempt_number}`),
    );
    const closeMs = exam.close_at ? Date.parse(exam.close_at) : null;
    const durationLimitMs = exam.duration_minutes * 60_000;

    const activeSessions =
      exam.status !== "published" ||
      (closeMs !== null && nowMs > closeMs + ACTIVE_SESSION_GRACE_MS)
        ? []
        : (openSessions ?? [])
            .filter((sess) => {
              if (
                submittedAttemptKeys.has(
                  `${sess.student_id}:${sess.attempt_number}`,
                )
              ) {
                return false;
              }
              const startedMs = Date.parse(sess.started_at);
              if (!Number.isFinite(startedMs)) return false;
              return (
                nowMs - startedMs <= durationLimitMs + ACTIVE_SESSION_GRACE_MS
              );
            })
            .map((sess) => {
              const profRaw = sess.profiles as unknown;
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

              const startedMs = Date.parse(sess.started_at);
              const elapsedSeconds = Math.max(
                0,
                Math.round((nowMs - startedMs) / 1000),
              );
              const remainingSeconds = Math.max(
                0,
                Math.round((durationLimitMs - (nowMs - startedMs)) / 1000),
              );

              return {
                id: sess.id,
                student_id: sess.student_id,
                student_name: pObj?.full_name ?? "Học sinh",
                username: pObj?.username ?? "",
                class_name: cObj?.name ?? "Chưa phân lớp",
                attempt_number: sess.attempt_number,
                started_at: sess.started_at,
                elapsed_seconds: elapsedSeconds,
                remaining_seconds: remainingSeconds,
                tab_switch_count: 0,
              };
            });

    return NextResponse.json({
      activeSessions,
      serverNow: now.toISOString(),
    });
  }

    const [
      { data: exam, error: examError },
      { data: questions, error: qError },
      { data: submissions, error: subsError },
      { data: openSessionsRaw, error: sessionsError },
    ] = await Promise.all([
      admin
        .from("mock_exams")
        .select(
          "id, title, grade, duration_minutes, status, enable_proctoring, max_tab_switches, answer_visibility_mode, answer_visibility_after_attempts, max_attempts, open_at, close_at, scoring_config",
        )
        .eq("id", id)
        .maybeSingle(),
      admin
        .from("exam_questions")
        .select(
          "id, order_index, part_type, max_points, topic_code, difficulty, id6_code, options, correct_answer",
        )
        .eq("exam_id", id)
        .order("order_index", { ascending: true }),
      admin
        .from("exam_submissions")
        .select(
          "id, student_id, attempt_number, status, answers, auto_score, essay_score, total_score, essay_grades, tab_switch_count, total_away_seconds, started_at, submitted_at, graded_at, profiles(id, full_name, username, class_id, classes(id, name, grade))",
        )
        .eq("exam_id", id)
        .order("submitted_at", { ascending: false }),
      admin
        .from("exam_attempt_sessions")
        .select(
          "id, exam_id, student_id, attempt_number, started_at, profiles(id, full_name, username, classes(id, name, grade))",
        )
        .eq("exam_id", id)
        .is("submitted_at", null)
        .order("started_at", { ascending: false }),
    ]);

    if (examError) {
      console.error("[stats] examError:", examError);
      return NextResponse.json(
        { error: "Lỗi cơ sở dữ liệu khi tải thông tin đề thi thử." },
        { status: 500 },
      );
    }

    if (!exam) {
      return NextResponse.json(
        { error: "Không tìm thấy đề thi thử." },
        { status: 404 },
      );
    }

    if (qError) {
      console.error("[stats] qError:", qError);
      return NextResponse.json(
        { error: "Lỗi cơ sở dữ liệu khi tải danh sách câu hỏi." },
        { status: 500 },
      );
    }

    if (subsError) {
      console.error("[stats] subsError:", subsError);
      return NextResponse.json(
        { error: "Lỗi cơ sở dữ liệu khi tải danh sách bài nộp." },
        { status: 500 },
      );
    }

    if (sessionsError) {
      console.warn("[stats] sessionsError (fallback to empty):", sessionsError);
    }
    const openSessions = sessionsError ? [] : (openSessionsRaw ?? []);

  const qList = questions ?? [];
  const subList = submissions ?? [];

  const questionCounts = {
    total: qList.length,
    mcq: 0,
    true_false: 0,
    short_answer: 0,
    essay: 0,
    totalPoints: computeExamMaxPoints(
      qList.map((q) => ({ max_points: Number(q.max_points ?? 0) })),
      exam.scoring_config,
    ),
  };
  for (const q of qList) {
    if (q.part_type === "mcq") questionCounts.mcq += 1;
    else if (q.part_type === "true_false") questionCounts.true_false += 1;
    else if (q.part_type === "short_answer") questionCounts.short_answer += 1;
    else if (q.part_type === "essay") questionCounts.essay += 1;
  }

  const examMaxPoints = questionCounts.totalPoints;
  const uniqueStudents = new Set(subList.map((s) => s.student_id)).size;
  const gradedSubs = subList.filter((s) => s.status === "graded");
  const pendingCount = subList.filter((s) => s.status === "pending_essay").length;

  const scores10Sorted = subList
    .map((s) => normalizeToTen(Number(s.total_score ?? 0), examMaxPoints))
    .sort((a, b) => a - b);

  const avgScore =
    scores10Sorted.length > 0
      ? Number(
          (
            scores10Sorted.reduce((sum, val) => sum + val, 0) /
            scores10Sorted.length
          ).toFixed(2),
        )
      : null;
  const minScore = scores10Sorted.length > 0 ? scores10Sorted[0] : null;
  const maxScore =
    scores10Sorted.length > 0
      ? scores10Sorted[scores10Sorted.length - 1]
      : null;
  const medianScore = computeMedian(scores10Sorted);
  const passCount = scores10Sorted.filter((s) => s >= 5).length;
  const passRatePct =
    scores10Sorted.length > 0
      ? Number(((passCount / scores10Sorted.length) * 100).toFixed(1))
      : 0;
  const goodCount = scores10Sorted.filter((s) => s >= 8).length;
  const goodRatePct =
    scores10Sorted.length > 0
      ? Number(((goodCount / scores10Sorted.length) * 100).toFixed(1))
      : 0;

  const buckets = buildScoreBuckets10(scores10Sorted);

  // Topic & difficulty breakdown across all submitted answers
  const weakEntries: WeakTopicEntry[] = [];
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
    [
      "B",
      {
        difficulty: "B",
        label: DIFFICULTY_LABELS.B,
        questionCount: 0,
        earnedSum: 0,
        maxSum: 0,
        attempts: 0,
      },
    ],
    [
      "H",
      {
        difficulty: "H",
        label: DIFFICULTY_LABELS.H,
        questionCount: 0,
        earnedSum: 0,
        maxSum: 0,
        attempts: 0,
      },
    ],
    [
      "V",
      {
        difficulty: "V",
        label: DIFFICULTY_LABELS.V,
        questionCount: 0,
        earnedSum: 0,
        maxSum: 0,
        attempts: 0,
      },
    ],
  ]);

  const seenTopicQuestions = new Set<string>();
  const seenDiffQuestions = new Set<string>();

  for (const q of qList) {
    const code5 = extractTopicCode5(q);
    const topicKey = code5 ?? "UNCLASSIFIED";

    if (!seenTopicQuestions.has(q.id)) {
      seenTopicQuestions.add(q.id);
      const lesson = code5 ? findLessonByCode(code5) : null;
      const cur = topicAgg.get(topicKey) ?? {
        topicCode: topicKey,
        lessonTitle: lesson
          ? `Bài ${lesson.lessonNumber}: ${lesson.title}`
          : "Chưa phân loại bài học",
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
      topicAgg.set(topicKey, cur);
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

    const qInput = {
      id: q.id,
      order_index: q.order_index,
      part_type: q.part_type,
      max_points: Number(q.max_points ?? 0),
      topic_code: q.topic_code,
      id6_code: q.id6_code,
      options: q.options,
      correct_answer: q.correct_answer,
    };

    for (const sub of subList) {
      const answers =
        sub.answers &&
        typeof sub.answers === "object" &&
        !Array.isArray(sub.answers)
          ? (sub.answers as Record<string, unknown>)
          : {};
      const essayGrades =
        sub.essay_grades &&
        typeof sub.essay_grades === "object" &&
        !Array.isArray(sub.essay_grades)
          ? (sub.essay_grades as unknown as Record<string, EssayGradeItem>)
          : {};

      const evaluated = evaluateQuestionAttempt(qInput, answers, essayGrades);
      if (!evaluated) continue;

      if (code5) {
        weakEntries.push({
          topicCode: code5,
          questionNumber: q.order_index + 1,
          isWrong: evaluated.isWrong,
        });
      }

      const tEntry = topicAgg.get(topicKey);
      if (tEntry) {
        tEntry.earnedSum += evaluated.earned;
        tEntry.maxSum += evaluated.maxPoints;
        tEntry.attempts += 1;
      }

      if (
        q.difficulty &&
        (q.difficulty === "B" || q.difficulty === "H" || q.difficulty === "V")
      ) {
        const dEntry = diffAgg.get(q.difficulty);
        if (dEntry) {
          dEntry.earnedSum += evaluated.earned;
          dEntry.maxSum += evaluated.maxPoints;
          dEntry.attempts += 1;
        }
      }
    }
  }

  const topWeakTopics = buildTopWeakTopics(weakEntries, 5);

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
            class_id: string | null;
            classes?: unknown;
          })
        : null;
    const clsRaw = pObj?.classes;
    const cls = Array.isArray(clsRaw) ? clsRaw[0] : clsRaw;
    const cObj =
      cls && typeof cls === "object" && "name" in cls
        ? (cls as { id: string; name: string; grade: number })
        : null;

    const totalScore = Number(s.total_score ?? 0);
    return {
      id: s.id,
      student_id: s.student_id,
      student_name: pObj?.full_name ?? "Học sinh",
      username: pObj?.username ?? "",
      class_id: cObj?.id ?? pObj?.class_id ?? null,
      class_name: cObj?.name ?? "Chưa phân lớp",
      attempt_number: s.attempt_number,
      status: s.status as SubmissionStatus,
      auto_score: Number(s.auto_score ?? 0),
      essay_score: Number(s.essay_score ?? 0),
      total_score: totalScore,
      score10: normalizeToTen(totalScore, examMaxPoints),
      duration_seconds: computeDurationSeconds(s.started_at, s.submitted_at),
      tab_switch_count: s.tab_switch_count ?? 0,
      total_away_seconds: s.total_away_seconds ?? 0,
      started_at: s.started_at,
      submitted_at: s.submitted_at,
      graded_at: s.graded_at,
    };
  });

  // Active ("Đang làm bài") sessions filtering
  const now = new Date();
  const nowMs = now.getTime();
  const submittedAttemptKeys = new Set(
    subList.map((s) => `${s.student_id}:${s.attempt_number}`),
  );
  const closeMs = exam.close_at ? Date.parse(exam.close_at) : null;
  const durationLimitMs = exam.duration_minutes * 60_000;

  const activeSessions =
    exam.status !== "published" ||
    (closeMs !== null && nowMs > closeMs + ACTIVE_SESSION_GRACE_MS)
      ? []
      : (openSessions ?? [])
          .filter((sess) => {
            if (submittedAttemptKeys.has(`${sess.student_id}:${sess.attempt_number}`)) {
              return false;
            }
            const startedMs = Date.parse(sess.started_at);
            if (!Number.isFinite(startedMs)) return false;
            return nowMs - startedMs <= durationLimitMs + ACTIVE_SESSION_GRACE_MS;
          })
          .map((sess) => {
            const profRaw = sess.profiles as unknown;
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

            const startedMs = Date.parse(sess.started_at);
            const elapsedSeconds = Math.max(
              0,
              Math.round((nowMs - startedMs) / 1000),
            );
            const remainingSeconds = Math.max(
              0,
              Math.round((durationLimitMs - (nowMs - startedMs)) / 1000),
            );

            return {
              id: sess.id,
              student_id: sess.student_id,
              student_name: pObj?.full_name ?? "Học sinh",
              username: pObj?.username ?? "",
              class_name: cObj?.name ?? "Chưa phân lớp",
              attempt_number: sess.attempt_number,
              started_at: sess.started_at,
              elapsed_seconds: elapsedSeconds,
              remaining_seconds: remainingSeconds,
              tab_switch_count: 0,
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
      max_tab_switches: exam.max_tab_switches ?? null,
      answer_visibility_mode: exam.answer_visibility_mode ?? "after_close",
      answer_visibility_after_attempts:
        exam.answer_visibility_after_attempts ?? null,
      max_attempts: exam.max_attempts,
      open_at: exam.open_at,
      close_at: exam.close_at,
      question_counts: questionCounts,
    },
    summary: {
      totalSubmissions: subList.length,
      uniqueStudents,
      gradedCount: gradedSubs.length,
      pendingCount,
      avgScore: Number.isFinite(avgScore) ? avgScore : null,
      minScore: Number.isFinite(minScore) ? minScore : null,
      maxScore: Number.isFinite(maxScore) ? maxScore : null,
      medianScore: Number.isFinite(medianScore) ? medianScore : null,
      passCount,
      passRatePct: Number.isFinite(passRatePct) ? passRatePct : 0,
      goodCount,
      goodRatePct: Number.isFinite(goodRatePct) ? goodRatePct : 0,
      proctoringWarningCount: proctoringWarnings.length,
    },
    buckets,
    topWeakTopics,
    topics,
    difficulties,
    activeSessions,
    proctoringWarnings,
    submissions: mappedSubs,
    serverNow: now.toISOString(),
  });
  } catch (err) {
    console.error("[stats] Unexpected error:", err);
    return NextResponse.json(
      { error: "Đã xảy ra lỗi khi tải thống kê đề thi. Vui lòng thử lại." },
      { status: 500 },
    );
  }
}
