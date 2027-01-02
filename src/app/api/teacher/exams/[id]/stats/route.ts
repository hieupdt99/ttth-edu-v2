import { NextResponse } from "next/server";
import { isUuid, requireTeacher } from "../../../_auth";
import {
  computeExamMaxPoints,
  createWeakTopicAccumulator,
  evaluateQuestionAttempt,
  extractTopicCode5,
  type AnalyticsQuestionInput,
  type ScoreBucket10,
} from "../../../_analytics";
import { createAdminClient } from "@/lib/supabase/admin";
import { DIFFICULTY_LABELS, findLessonByCode } from "@/lib/curriculum/kntt";
import type {
  DifficultyLevel,
  EssayGradeItem,
  Json,
  SubmissionStatus,
} from "@/types/database";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };
type ExamSortKey = "student_name" | "score_desc" | "score_asc" | "newest";

const ACTIVE_SESSION_GRACE_MS = 120_000;
const ACTIVE_SESSION_GRACE_SECONDS = Math.round(ACTIVE_SESSION_GRACE_MS / 1000);
const DEFAULT_SUBMISSIONS_PAGE_SIZE = 30;
const MAX_SUBMISSIONS_PAGE_SIZE = 100;
const SUB_SCAN_BATCH_SIZE = 200;
const MAX_SUB_SCAN_BATCHES = 100;
const QUESTION_KEYSET_BATCH_SIZE = 500;

const VALID_SORT_KEYS = new Set<ExamSortKey>([
  "student_name",
  "score_desc",
  "score_asc",
  "newest",
]);

function parsePositiveInt(raw: string | null, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : fallback;
}

function parseNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

interface RawActiveSessionRow {
  id: string;
  student_id: string;
  student_name: string;
  username: string;
  class_name: string;
  attempt_number: number;
  started_at: string;
}

function mapActiveSessionRows(
  rows: RawActiveSessionRow[],
  nowMs: number,
  durationLimitMs: number,
) {
  return rows
    .filter((sess) => Number.isFinite(Date.parse(sess.started_at)))
    .map((sess) => {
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
        student_name: sess.student_name || "Học sinh",
        username: sess.username || "",
        class_name: sess.class_name || "Chưa phân lớp",
        attempt_number: sess.attempt_number,
        started_at: sess.started_at,
        elapsed_seconds: elapsedSeconds,
        remaining_seconds: remainingSeconds,
        tab_switch_count: 0,
      };
    });
}

interface RawExamSubmissionItem {
  id?: unknown;
  student_id?: unknown;
  student_name?: unknown;
  username?: unknown;
  class_id?: unknown;
  class_name?: unknown;
  attempt_number?: unknown;
  status?: unknown;
  auto_score?: unknown;
  essay_score?: unknown;
  total_score?: unknown;
  score10?: unknown;
  duration_seconds?: unknown;
  tab_switch_count?: unknown;
  total_away_seconds?: unknown;
  started_at?: unknown;
  submitted_at?: unknown;
  graded_at?: unknown;
}

function normalizeExamSubmissionPageItems(rawItems: Json | null | undefined) {
  const arr = Array.isArray(rawItems) ? (rawItems as RawExamSubmissionItem[]) : [];
  return arr.map((item) => ({
    id: String(item.id ?? ""),
    student_id: String(item.student_id ?? ""),
    student_name:
      typeof item.student_name === "string" && item.student_name
        ? item.student_name
        : "Học sinh",
    username: typeof item.username === "string" ? item.username : "",
    class_id:
      typeof item.class_id === "string" && item.class_id ? item.class_id : null,
    class_name:
      typeof item.class_name === "string" && item.class_name
        ? item.class_name
        : "Chưa phân lớp",
    attempt_number: Number(item.attempt_number ?? 1),
    status: (item.status === "pending_essay"
      ? "pending_essay"
      : "graded") as SubmissionStatus,
    auto_score: Number(item.auto_score ?? 0),
    essay_score: Number(item.essay_score ?? 0),
    total_score: Number(item.total_score ?? 0),
    score10: Number(item.score10 ?? 0),
    duration_seconds: Math.max(0, Number(item.duration_seconds ?? 0)),
    tab_switch_count: Number(item.tab_switch_count ?? 0),
    total_away_seconds: Number(item.total_away_seconds ?? 0),
    started_at: String(item.started_at ?? ""),
    submitted_at: String(item.submitted_at ?? ""),
    graded_at:
      typeof item.graded_at === "string" && item.graded_at
        ? item.graded_at
        : null,
  }));
}

interface ExamQuestionStatsRow extends AnalyticsQuestionInput {
  difficulty: string | null;
}

async function fetchAllExamQuestionsSorted(
  admin: ReturnType<typeof createAdminClient>,
  examId: string,
): Promise<ExamQuestionStatsRow[]> {
  const collected: ExamQuestionStatsRow[] = [];
  let lastQId: string | null = null;

  for (let iter = 0; iter < 50; iter += 1) {
    let qQuery = admin
      .from("exam_questions")
      .select(
        "id, order_index, part_type, max_points, topic_code, difficulty, id6_code, options, correct_answer",
      )
      .eq("exam_id", examId)
      .order("id", { ascending: true })
      .limit(QUESTION_KEYSET_BATCH_SIZE);

    if (lastQId) {
      qQuery = qQuery.gt("id", lastQId);
    }

    const { data, error } = await qQuery;
    if (error) throw error;

    const batch = data ?? [];
    for (const q of batch) {
      collected.push({
        id: q.id,
        order_index: q.order_index,
        part_type: q.part_type,
        max_points: Number(q.max_points ?? 0),
        topic_code: q.topic_code,
        difficulty: q.difficulty,
        id6_code: q.id6_code,
        options: q.options,
        correct_answer: q.correct_answer,
      });
    }

    if (batch.length < QUESTION_KEYSET_BATCH_SIZE) break;
    lastQId = batch[batch.length - 1].id;
  }

  collected.sort(
    (a, b) => a.order_index - b.order_index || a.id.localeCompare(b.id),
  );
  return collected;
}

function buildBucketsFromSummary(
  row: {
    bucket_0_2: number;
    bucket_2_4: number;
    bucket_4_5: number;
    bucket_5_6_5: number;
    bucket_6_5_8: number;
    bucket_8_9: number;
    bucket_9_10: number;
  } | null,
  totalSubmissions: number,
): ScoreBucket10[] {
  const defs: Array<{
    key: string;
    label: string;
    min: number;
    max: number;
    isPass: boolean;
    count: number;
  }> = [
    {
      key: "0-2",
      label: "0–2",
      min: 0,
      max: 2,
      isPass: false,
      count: Number(row?.bucket_0_2 ?? 0),
    },
    {
      key: "2-4",
      label: "2–4",
      min: 2,
      max: 4,
      isPass: false,
      count: Number(row?.bucket_2_4 ?? 0),
    },
    {
      key: "4-5",
      label: "4–5",
      min: 4,
      max: 5,
      isPass: false,
      count: Number(row?.bucket_4_5 ?? 0),
    },
    {
      key: "5-6.5",
      label: "5–6.5",
      min: 5,
      max: 6.5,
      isPass: true,
      count: Number(row?.bucket_5_6_5 ?? 0),
    },
    {
      key: "6.5-8",
      label: "6.5–8",
      min: 6.5,
      max: 8,
      isPass: true,
      count: Number(row?.bucket_6_5_8 ?? 0),
    },
    {
      key: "8-9",
      label: "8–9",
      min: 8,
      max: 9,
      isPass: true,
      count: Number(row?.bucket_8_9 ?? 0),
    },
    {
      key: "9-10",
      label: "9–10",
      min: 9,
      max: 10,
      isPass: true,
      count: Number(row?.bucket_9_10 ?? 0),
    },
  ];

  return defs.map((d) => ({
    key: d.key,
    label: d.label,
    min: d.min,
    max: d.max,
    count: d.count,
    pct:
      totalSubmissions > 0
        ? Number(((d.count / totalSubmissions) * 100).toFixed(1))
        : 0,
    isPass: d.isPass,
  }));
}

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
    const mode = url.searchParams.get("mode")?.trim() || "";
    const admin = createAdminClient();

    // -------------------------------------------------------------------------
    // Nhánh 1 (GIỮ NGUYÊN DB-4): Polling nhẹ 30s cho danh sách "Đang làm bài"
    // -------------------------------------------------------------------------
    if (mode === "active") {
      const { data: exam, error: examError } = await admin
        .from("mock_exams")
        .select("id, status, duration_minutes, close_at")
        .eq("id", id)
        .maybeSingle();

      if (examError) {
        console.error("[stats?mode=active] examError:", examError);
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

      const now = new Date();
      const nowIso = now.toISOString();
      const nowMs = now.getTime();
      const closeMs = exam.close_at ? Date.parse(exam.close_at) : null;
      const durationLimitMs = exam.duration_minutes * 60_000;

      if (
        exam.status !== "published" ||
        (closeMs !== null && nowMs > closeMs + ACTIVE_SESSION_GRACE_MS)
      ) {
        return NextResponse.json({
          activeSessions: [],
          serverNow: nowIso,
        });
      }

      const { data: sessionRows, error: sessionsRpcError } = await admin.rpc(
        "get_active_exam_sessions",
        {
          p_exam_id: id,
          p_now: nowIso,
          p_grace_seconds: ACTIVE_SESSION_GRACE_SECONDS,
        },
      );

      if (sessionsRpcError) {
        console.error(
          "[stats?mode=active] get_active_exam_sessions error:",
          sessionsRpcError,
        );
        return NextResponse.json(
          { error: "Không thể tải danh sách học sinh đang làm bài." },
          { status: 500 },
        );
      }

      const activeSessions = mapActiveSessionRows(
        sessionRows ?? [],
        nowMs,
        durationLimitMs,
      );

      return NextResponse.json({
        activeSessions,
        serverNow: nowIso,
      });
    }

    // -------------------------------------------------------------------------
    // Nhánh 2 (DB-6): Phân trang, lọc & sắp xếp server-side cho bảng bài nộp
    // -------------------------------------------------------------------------
    if (mode === "submissions") {
      const onlyPending = url.searchParams.get("onlyPending") === "true";
      const classId = url.searchParams.get("classId")?.trim() || "all";
      const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
      const rawSort = url.searchParams.get("sort")?.trim() || "student_name";
      const sort: ExamSortKey = VALID_SORT_KEYS.has(rawSort as ExamSortKey)
        ? (rawSort as ExamSortKey)
        : "student_name";
      const page = parsePositiveInt(url.searchParams.get("page"), 1);
      const pageSize = Math.min(
        MAX_SUBMISSIONS_PAGE_SIZE,
        parsePositiveInt(
          url.searchParams.get("pageSize"),
          DEFAULT_SUBMISSIONS_PAGE_SIZE,
        ),
      );

      const [examRes, pageRes] = await Promise.all([
        admin.from("mock_exams").select("id").eq("id", id).maybeSingle(),
        admin.rpc("get_exam_submissions_page", {
          p_exam_id: id,
          p_only_pending: onlyPending,
          p_class_filter: classId || "all",
          p_search: q,
          p_sort: sort,
          p_page: page,
          p_page_size: pageSize,
        }),
      ]);

      if (examRes.error) {
        console.error("[stats?mode=submissions] examError:", examRes.error);
        return NextResponse.json(
          { error: "Lỗi cơ sở dữ liệu khi tải thông tin đề thi thử." },
          { status: 500 },
        );
      }

      if (!examRes.data) {
        return NextResponse.json(
          { error: "Không tìm thấy đề thi thử." },
          { status: 404 },
        );
      }

      if (pageRes.error) {
        console.error(
          "[stats?mode=submissions] get_exam_submissions_page error:",
          pageRes.error,
        );
        return NextResponse.json(
          { error: "Không thể tải danh sách bài nộp của đề thi." },
          { status: 500 },
        );
      }

      const row = Array.isArray(pageRes.data) ? pageRes.data[0] : null;
      const total = Number(row?.total_count ?? 0);
      const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
      const submissions = normalizeExamSubmissionPageItems(row?.items);

      return NextResponse.json({
        submissions,
        pagination: {
          page,
          pageSize,
          total,
          totalPages,
        },
      });
    }

    // -------------------------------------------------------------------------
    // Nhánh 3 (DB-6): Full Stats — SQL RPC cho KPI/median/phổ điểm/lớp +
    //                 Keyset chunked scan trên Node cho topWeakTopics/topics/difficulties
    // -------------------------------------------------------------------------
    const now = new Date();
    const nowIso = now.toISOString();
    const nowMs = now.getTime();

    const [
      { data: exam, error: examError },
      qList,
      { data: summaryRows, error: summaryError },
      { data: classCountRows, error: classCountError },
      { data: sessionRows, error: sessionsRpcError },
    ] = await Promise.all([
      admin
        .from("mock_exams")
        .select(
          "id, title, grade, duration_minutes, status, enable_proctoring, max_tab_switches, answer_visibility_mode, answer_visibility_after_attempts, max_attempts, open_at, close_at, scoring_config",
        )
        .eq("id", id)
        .maybeSingle(),
      fetchAllExamQuestionsSorted(admin, id),
      admin.rpc("get_exam_full_stats_summary", { p_exam_id: id }),
      admin.rpc("get_exam_submission_class_counts", { p_exam_id: id }),
      admin.rpc("get_active_exam_sessions", {
        p_exam_id: id,
        p_now: nowIso,
        p_grace_seconds: ACTIVE_SESSION_GRACE_SECONDS,
      }),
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

    if (summaryError) {
      console.error("[stats] get_exam_full_stats_summary error:", summaryError);
      return NextResponse.json(
        { error: "Lỗi cơ sở dữ liệu khi tổng hợp thống kê đề thi." },
        { status: 500 },
      );
    }

    if (classCountError) {
      console.warn(
        "[stats] get_exam_submission_class_counts error (fallback empty):",
        classCountError,
      );
    }

    if (sessionsRpcError) {
      console.warn(
        "[stats] get_active_exam_sessions error (fallback empty):",
        sessionsRpcError,
      );
    }

    const questionCounts = {
      total: qList.length,
      mcq: 0,
      true_false: 0,
      short_answer: 0,
      essay: 0,
      totalPoints: computeExamMaxPoints(
        qList.map((q) => ({ max_points: q.max_points })),
        exam.scoring_config,
      ),
    };
    for (const q of qList) {
      if (q.part_type === "mcq") questionCounts.mcq += 1;
      else if (q.part_type === "true_false") questionCounts.true_false += 1;
      else if (q.part_type === "short_answer") questionCounts.short_answer += 1;
      else if (q.part_type === "essay") questionCounts.essay += 1;
    }

    const summaryRow = Array.isArray(summaryRows) ? summaryRows[0] : null;
    const totalSubmissions = Number(summaryRow?.total_submissions ?? 0);
    const avgScore = parseNullableNumber(summaryRow?.avg_score);
    const minScore = parseNullableNumber(summaryRow?.min_score);
    const maxScore = parseNullableNumber(summaryRow?.max_score);
    const medianScore = parseNullableNumber(summaryRow?.median_score);
    const passCount = Number(summaryRow?.pass_count ?? 0);
    const passRatePct = Number(summaryRow?.pass_rate_pct ?? 0);
    const goodCount = Number(summaryRow?.good_count ?? 0);
    const goodRatePct = Number(summaryRow?.good_rate_pct ?? 0);

    const summary = {
      totalSubmissions,
      uniqueStudents: Number(summaryRow?.unique_students ?? 0),
      gradedCount: Number(summaryRow?.graded_count ?? 0),
      pendingCount: Number(summaryRow?.pending_count ?? 0),
      avgScore,
      minScore,
      maxScore,
      medianScore,
      passCount,
      passRatePct: Number.isFinite(passRatePct) ? passRatePct : 0,
      goodCount,
      goodRatePct: Number.isFinite(goodRatePct) ? goodRatePct : 0,
      proctoringWarningCount: Number(summaryRow?.proctoring_warning_count ?? 0),
    };

    const buckets = buildBucketsFromSummary(summaryRow, totalSubmissions);

    const classOptions = (classCountError ? [] : (classCountRows ?? [])).map(
      (c) => ({
        class_id: c.class_id ?? null,
        class_name: c.class_name || "Chưa phân lớp",
        submission_count: Number(c.submission_count ?? 0),
      }),
    );

    const closeMs = exam.close_at ? Date.parse(exam.close_at) : null;
    const durationLimitMs = exam.duration_minutes * 60_000;
    const activeSessions =
      exam.status !== "published" ||
      (closeMs !== null && nowMs > closeMs + ACTIVE_SESSION_GRACE_MS) ||
      sessionsRpcError
        ? []
        : mapActiveSessionRows(sessionRows ?? [], nowMs, durationLimitMs);

    // Khởi tạo bảng tổng hợp chủ đề & mức độ (kể cả khi 0 bài nộp)
    const weakAcc = createWeakTopicAccumulator();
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

    const qMeta = qList.map((q, idx) => {
      const code5 = extractTopicCode5(q);
      const topicKey = code5 ?? "UNCLASSIFIED";
      const lesson = code5 ? findLessonByCode(code5) : null;
      const curTopic = topicAgg.get(topicKey) ?? {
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
      curTopic.questionCount += 1;
      topicAgg.set(topicKey, curTopic);

      const difficulty: DifficultyLevel | null =
        q.difficulty === "B" || q.difficulty === "H" || q.difficulty === "V"
          ? q.difficulty
          : null;
      if (difficulty) {
        const dEntry = diffAgg.get(difficulty);
        if (dEntry) dEntry.questionCount += 1;
      }

      return {
        q,
        code5,
        topicKey,
        difficulty,
        questionNumber: idx + 1,
      };
    });

    // Short-circuit khi đề có 0 bài nộp; khi có bài nộp -> keyset scan theo lô 200 bài
    if (totalSubmissions > 0 && qMeta.length > 0) {
      let lastSubId: string | null = null;

      for (let batchIdx = 0; batchIdx < MAX_SUB_SCAN_BATCHES; batchIdx += 1) {
        let scanQuery = admin
          .from("exam_submissions")
          .select("id, answers, essay_grades")
          .eq("exam_id", id)
          .order("id", { ascending: true })
          .limit(SUB_SCAN_BATCH_SIZE);

        if (lastSubId) {
          scanQuery = scanQuery.gt("id", lastSubId);
        }

        const { data: subBatch, error: scanError } = await scanQuery;
        if (scanError) {
          console.error("[stats] keyset scan error:", scanError);
          return NextResponse.json(
            { error: "Lỗi cơ sở dữ liệu khi phân tích câu sai của đề thi." },
            { status: 500 },
          );
        }

        const rows = subBatch ?? [];
        if (rows.length === 0) break;

        for (const sub of rows) {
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

          for (const meta of qMeta) {
            const evaluated = evaluateQuestionAttempt(
              meta.q,
              answers,
              essayGrades,
            );
            if (!evaluated) continue;

            if (meta.code5) {
              weakAcc.add(meta.code5, meta.questionNumber, evaluated.isWrong);
            }

            const tEntry = topicAgg.get(meta.topicKey);
            if (tEntry) {
              tEntry.earnedSum += evaluated.earned;
              tEntry.maxSum += evaluated.maxPoints;
              tEntry.attempts += 1;
            }

            if (meta.difficulty) {
              const dEntry = diffAgg.get(meta.difficulty);
              if (dEntry) {
                dEntry.earnedSum += evaluated.earned;
                dEntry.maxSum += evaluated.maxPoints;
                dEntry.attempts += 1;
              }
            }
          }
        }

        if (rows.length < SUB_SCAN_BATCH_SIZE) break;
        lastSubId = rows[rows.length - 1].id;
      }
    }

    const topWeakTopics = weakAcc.toTopWeakTopics(5);

    const topics = [...topicAgg.values()]
      .map((t) => ({
        ...t,
        accuracyPct:
          t.maxSum > 0
            ? Number(((t.earnedSum / t.maxSum) * 100).toFixed(1))
            : 0,
      }))
      .sort((a, b) => a.accuracyPct - b.accuracyPct);

    const difficulties = [...diffAgg.values()].map((d) => ({
      ...d,
      accuracyPct:
        d.maxSum > 0
          ? Number(((d.earnedSum / d.maxSum) * 100).toFixed(1))
          : 0,
    }));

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
      summary,
      buckets,
      topWeakTopics,
      topics,
      difficulties,
      activeSessions,
      classOptions,
      serverNow: nowIso,
    });
  } catch (err) {
    console.error("[stats] Unexpected error:", err);
    return NextResponse.json(
      { error: "Đã xảy ra lỗi khi tải thống kê đề thi. Vui lòng thử lại." },
      { status: 500 },
    );
  }
}
