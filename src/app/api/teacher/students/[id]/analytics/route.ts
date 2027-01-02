import { NextResponse } from "next/server";
import { isUuid, requireTeacher } from "../../../_auth";
import {
  createWeakTopicAccumulator,
  evaluateQuestionAttempt,
  extractTopicCode5,
  formatDateShortVN,
  type AnalyticsQuestionInput,
} from "../../../_analytics";
import { createAdminClient } from "@/lib/supabase/admin";
import type { EssayGradeItem, Json, SubmissionStatus } from "@/types/database";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };
type TimeRange = "7d" | "30d" | "all";

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const SUB_SCAN_BATCH_SIZE = 100;
const MAX_SUB_SCAN_BATCHES = 100;
const EXAM_QUESTION_CHUNK_SIZE = 15;
const QUESTION_KEYSET_BATCH_SIZE = 500;
const POSTGREST_ROW_LIMIT_GUARD = 950;

function parseRange(raw: string | null): TimeRange {
  if (raw === "7d" || raw === "30d") return raw;
  return "all";
}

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

interface RawSubmissionPageItem {
  id?: unknown;
  exam_id?: unknown;
  exam_title?: unknown;
  exam_grade?: unknown;
  attempt_number?: unknown;
  status?: unknown;
  has_essay?: unknown;
  auto_score?: unknown;
  essay_score?: unknown;
  total_score?: unknown;
  max_score?: unknown;
  score10?: unknown;
  duration_seconds?: unknown;
  tab_switch_count?: unknown;
  total_away_seconds?: unknown;
  started_at?: unknown;
  submitted_at?: unknown;
  graded_at?: unknown;
}

interface RawProgressPoint {
  submissionId?: unknown;
  examId?: unknown;
  examTitle?: unknown;
  submittedAt?: unknown;
  score10?: unknown;
  rawScore?: unknown;
  maxScore?: unknown;
  status?: unknown;
}

function normalizeSubmissionPageItems(rawItems: Json | null | undefined) {
  const arr = Array.isArray(rawItems) ? (rawItems as RawSubmissionPageItem[]) : [];
  return arr.map((item) => ({
    id: String(item.id ?? ""),
    exam_id: String(item.exam_id ?? ""),
    exam_title:
      typeof item.exam_title === "string" && item.exam_title
        ? item.exam_title
        : "Đề thi thử",
    exam_grade: parseNullableNumber(item.exam_grade),
    attempt_number: Number(item.attempt_number ?? 1),
    status: (item.status === "pending_essay"
      ? "pending_essay"
      : "graded") as SubmissionStatus,
    has_essay: Boolean(item.has_essay),
    auto_score: Number(item.auto_score ?? 0),
    essay_score: Number(item.essay_score ?? 0),
    total_score: Number(item.total_score ?? 0),
    max_score: Number(item.max_score ?? 10),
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

function sortExamQuestions(list: AnalyticsQuestionInput[]): AnalyticsQuestionInput[] {
  return [...list].sort(
    (a, b) => a.order_index - b.order_index || a.id.localeCompare(b.id),
  );
}

async function fetchQuestionsForExamKeyset(
  admin: ReturnType<typeof createAdminClient>,
  examId: string,
): Promise<AnalyticsQuestionInput[]> {
  const collected: AnalyticsQuestionInput[] = [];
  let lastQId: string | null = null;

  for (let iter = 0; iter < 50; iter += 1) {
    let qQuery = admin
      .from("exam_questions")
      .select(
        "id, exam_id, order_index, part_type, max_points, topic_code, id6_code, options, correct_answer",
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
        id6_code: q.id6_code,
        options: q.options,
        correct_answer: q.correct_answer,
      });
    }

    if (batch.length < QUESTION_KEYSET_BATCH_SIZE) break;
    lastQId = batch[batch.length - 1].id;
  }

  return sortExamQuestions(collected);
}

async function ensureQuestionsCached(
  admin: ReturnType<typeof createAdminClient>,
  examIds: string[],
  cache: Map<string, AnalyticsQuestionInput[]>,
): Promise<void> {
  const missing = examIds.filter((eid) => !cache.has(eid));
  if (missing.length === 0) return;

  for (let i = 0; i < missing.length; i += EXAM_QUESTION_CHUNK_SIZE) {
    const chunk = missing.slice(i, i + EXAM_QUESTION_CHUNK_SIZE);
    const { data: qRows, error: qError } = await admin
      .from("exam_questions")
      .select(
        "id, exam_id, order_index, part_type, max_points, topic_code, id6_code, options, correct_answer",
      )
      .in("exam_id", chunk)
      .order("order_index", { ascending: true })
      .order("id", { ascending: true });

    if (qError) throw qError;

    const rows = qRows ?? [];

    // Guard: nếu lô 15 đề chạm sát ngưỡng 1.000 dòng PostgREST -> đọc fallback keyset từng đề theo id
    if (rows.length >= POSTGREST_ROW_LIMIT_GUARD) {
      for (const eid of chunk) {
        const sortedList = await fetchQuestionsForExamKeyset(admin, eid);
        cache.set(eid, sortedList);
      }
      continue;
    }

    const grouped = new Map<string, AnalyticsQuestionInput[]>();
    for (const eid of chunk) {
      grouped.set(eid, []);
    }

    for (const q of rows) {
      const list = grouped.get(q.exam_id);
      if (!list) continue;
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
    }

    for (const [eid, list] of grouped.entries()) {
      cache.set(eid, sortExamQuestions(list));
    }
  }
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
  const mode = url.searchParams.get("mode")?.trim() || "";
  const page = parsePositiveInt(url.searchParams.get("page"), 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    parsePositiveInt(url.searchParams.get("pageSize"), DEFAULT_PAGE_SIZE),
  );

  const cutoffIso =
    range === "all"
      ? null
      : new Date(
          Date.now() - (range === "7d" ? 7 : 30) * 24 * 60 * 60 * 1000,
        ).toISOString();

  const admin = createAdminClient();

  // Nhánh nhẹ chỉ lấy 1 trang bảng lịch sử "Đề thi & Kiểm tra" khi bấm chuyển trang
  if (mode === "submissions") {
    const [studentRes, pageRes] = await Promise.all([
      admin
        .from("profiles")
        .select("id, role")
        .eq("id", id)
        .maybeSingle(),
      admin.rpc("get_student_submissions_page", {
        p_student_id: id,
        p_cutoff: cutoffIso,
        p_page: page,
        p_page_size: pageSize,
      }),
    ]);

    if (studentRes.error || !studentRes.data || studentRes.data.role !== "student") {
      return NextResponse.json(
        { error: "Không tìm thấy học sinh." },
        { status: 404 },
      );
    }

    if (pageRes.error) {
      console.error(
        "[student-analytics?mode=submissions] get_student_submissions_page error:",
        pageRes.error,
      );
      return NextResponse.json(
        { error: "Không thể tải danh sách bài nộp của học sinh." },
        { status: 500 },
      );
    }

    const row = Array.isArray(pageRes.data) ? pageRes.data[0] : null;
    const total = Number(row?.total_count ?? 0);
    const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
    const submissions = normalizeSubmissionPageItems(row?.items);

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

  // Nhánh đầy đủ: thông tin HS + RPC KPI/progressPoints + RPC trang lịch sử đầu tiên
  const [studentRes, summaryRes, pageRes] = await Promise.all([
    admin
      .from("profiles")
      .select(
        "id, full_name, username, role, class_id, is_locked, created_at, classes(id, name, grade)",
      )
      .eq("id", id)
      .maybeSingle(),
    admin.rpc("get_student_analytics_summary", {
      p_student_id: id,
      p_cutoff: cutoffIso,
    }),
    admin.rpc("get_student_submissions_page", {
      p_student_id: id,
      p_cutoff: cutoffIso,
      p_page: page,
      p_page_size: pageSize,
    }),
  ]);

  if (studentRes.error || !studentRes.data || studentRes.data.role !== "student") {
    return NextResponse.json(
      { error: "Không tìm thấy học sinh." },
      { status: 404 },
    );
  }

  if (summaryRes.error) {
    console.error(
      "[student-analytics] get_student_analytics_summary error:",
      summaryRes.error,
    );
    return NextResponse.json(
      { error: "Không thể tải thống kê tiến độ học sinh." },
      { status: 500 },
    );
  }

  if (pageRes.error) {
    console.error(
      "[student-analytics] get_student_submissions_page error:",
      pageRes.error,
    );
    return NextResponse.json(
      { error: "Không thể tải lịch sử làm bài của học sinh." },
      { status: 500 },
    );
  }

  const studentRow = studentRes.data;
  const summaryRow = Array.isArray(summaryRes.data) ? summaryRes.data[0] : null;
  const pageRow = Array.isArray(pageRes.data) ? pageRes.data[0] : null;

  const totalAttempts = Number(summaryRow?.total_attempts ?? 0);
  const kpi = {
    totalAttempts,
    avgScore10: parseNullableNumber(summaryRow?.avg_score10),
    maxScore10: parseNullableNumber(summaryRow?.max_score10),
    minScore10: parseNullableNumber(summaryRow?.min_score10),
    passCount: Number(summaryRow?.pass_count ?? 0),
    passRatePct: parseNullableNumber(summaryRow?.pass_rate_pct),
  };

  const rawPoints = Array.isArray(summaryRow?.progress_points)
    ? (summaryRow.progress_points as RawProgressPoint[])
    : [];

  const progressPoints = rawPoints.map((pt) => {
    const submittedAt = String(pt.submittedAt ?? "");
    return {
      submissionId: String(pt.submissionId ?? ""),
      examId: String(pt.examId ?? ""),
      examTitle:
        typeof pt.examTitle === "string" && pt.examTitle
          ? pt.examTitle
          : "Đề thi thử",
      submittedAt,
      dateLabel: formatDateShortVN(submittedAt),
      score10: Number(pt.score10 ?? 0),
      rawScore: Number(pt.rawScore ?? 0),
      maxScore: Number(pt.maxScore ?? 10),
      status: (pt.status === "pending_essay"
        ? "pending_essay"
        : "graded") as SubmissionStatus,
    };
  });

  const totalSubs = Number(pageRow?.total_count ?? totalAttempts);
  const totalPages = totalSubs === 0 ? 0 : Math.ceil(totalSubs / pageSize);
  const mappedSubmissions = normalizeSubmissionPageItems(pageRow?.items);

  // Keyset chunked scan trên exam_submissions (khớp cutoffIso) + tải exam_questions theo lô 15 đề
  // để tính topWeakTopics khớp 100% _analytics.ts mà không chạm ngưỡng 1.000 dòng hay 414 URI Too Long.
  const weakAcc = createWeakTopicAccumulator();
  if (totalAttempts > 0) {
    try {
      const questionsCache = new Map<string, AnalyticsQuestionInput[]>();
      let lastSubId: string | null = null;

      for (let batchIdx = 0; batchIdx < MAX_SUB_SCAN_BATCHES; batchIdx += 1) {
        let subScanQuery = admin
          .from("exam_submissions")
          .select("id, exam_id, answers, essay_grades")
          .eq("student_id", id)
          .order("id", { ascending: true })
          .limit(SUB_SCAN_BATCH_SIZE);

        if (cutoffIso) {
          subScanQuery = subScanQuery.gte("submitted_at", cutoffIso);
        }
        if (lastSubId) {
          subScanQuery = subScanQuery.gt("id", lastSubId);
        }

        const { data: subBatch, error: scanError } = await subScanQuery;
        if (scanError) {
          throw scanError;
        }

        const rows = subBatch ?? [];
        if (rows.length === 0) break;

        const batchExamIds = [...new Set(rows.map((r) => r.exam_id))];
        await ensureQuestionsCached(admin, batchExamIds, questionsCache);

        for (const sub of rows) {
          const qList = questionsCache.get(sub.exam_id) ?? [];
          if (qList.length === 0) continue;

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

          for (let qIdx = 0; qIdx < qList.length; qIdx += 1) {
            const q = qList[qIdx];
            const code5 = extractTopicCode5(q);
            if (!code5) continue;
            const evaluated = evaluateQuestionAttempt(q, answers, essayGrades);
            if (!evaluated) continue;
            weakAcc.add(code5, qIdx + 1, evaluated.isWrong);
          }
        }

        if (rows.length < SUB_SCAN_BATCH_SIZE) break;
        lastSubId = rows[rows.length - 1].id;
      }
    } catch (scanErr) {
      console.error("[student-analytics] weak topics scan error:", scanErr);
      return NextResponse.json(
        { error: "Không thể tải dữ liệu câu hỏi để thống kê kiến thức yếu." },
        { status: 500 },
      );
    }
  }

  const topWeakTopics = weakAcc.toTopWeakTopics(5);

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
    kpi,
    progressPoints,
    topWeakTopics,
    submissions: mappedSubmissions,
    pagination: {
      page,
      pageSize,
      total: totalSubs,
      totalPages,
    },
  });
}
