import { NextResponse } from "next/server";
import { isUuid, requireTeacher } from "../_auth";
import { createAdminClient } from "@/lib/supabase/admin";

const DEFAULT_PAGE_SIZE = 30;
const MAX_PAGE_SIZE = 100;

function parsePositiveInt(raw: string | null, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : fallback;
}

/**
 * Làm sạch chuỗi tìm kiếm cho bộ lọc PostgREST `.or(..., { referencedTable: "profiles" })`.
 * Loại bỏ các ký tự điều khiển logic/wildcard của PostgREST nhưng giữ trọn tiếng Việt có dấu
 * và khoảng trắng (ví dụ "Nguyễn Văn").
 */
function sanitizePostgrestSearch(raw: string): string {
  return raw
    .replace(/[,()"\\*%_]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

export async function GET(request: Request) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const examId = url.searchParams.get("examId")?.trim() || "";
  const classId = url.searchParams.get("classId")?.trim() || "";
  const status = url.searchParams.get("status")?.trim() || "";
  const searchQuery = sanitizePostgrestSearch(url.searchParams.get("q") || "");

  const page = parsePositiveInt(url.searchParams.get("page"), 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    parsePositiveInt(url.searchParams.get("pageSize"), DEFAULT_PAGE_SIZE),
  );
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  const filterByClassNone = classId === "none";
  const filterByClassUuid =
    classId !== "" && classId !== "all" && !filterByClassNone && isUuid(classId);
  const needsInnerProfileJoin =
    filterByClassNone || filterByClassUuid || searchQuery.length > 0;

  // Dùng FK hint tường minh `exam_submissions_student_id_fkey` và `exam_submissions_exam_id_fkey`
  // để tránh mơ hồ quan hệ (PGRST201) khi chuyển sang `!inner` và `.or(..., { referencedTable })`.
  const profileEmbed = needsInnerProfileJoin
    ? "profiles!exam_submissions_student_id_fkey!inner(id, full_name, username, class_id, classes(id, name, grade))"
    : "profiles!exam_submissions_student_id_fkey(id, full_name, username, class_id, classes(id, name, grade))";

  const admin = createAdminClient();
  let query = admin
    .from("exam_submissions")
    .select(
      `id, exam_id, student_id, attempt_number, status, auto_score, essay_score, total_score, tab_switch_count, total_away_seconds, essay_images_cleaned, started_at, submitted_at, graded_at, ${profileEmbed}, mock_exams!exam_submissions_exam_id_fkey(id, title, grade)`,
      { count: "exact" },
    )
    .order("submitted_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to);

  if (examId && isUuid(examId)) {
    query = query.eq("exam_id", examId);
  }
  if (status === "pending_essay" || status === "graded") {
    query = query.eq("status", status);
  }
  if (filterByClassUuid) {
    query = query.eq("profiles.class_id", classId);
  } else if (filterByClassNone) {
    query = query.is("profiles.class_id", null);
  }
  if (searchQuery) {
    // Bọc kép `"*...*"` theo chuẩn PostgREST để hỗ trợ khoảng trắng và tiếng Việt có dấu
    const quotedPattern = `"*${searchQuery}*"`;
    query = query.or(
      `full_name.ilike.${quotedPattern},username.ilike.${quotedPattern}`,
      { referencedTable: "profiles" },
    );
  }

  const { data, error, count: totalCount } = await query;

  if (error) {
    console.error("[submissions] list query error:", error);
    return NextResponse.json(
      { error: "Không thể tải danh sách bài nộp." },
      { status: 500 },
    );
  }

  const rows = data ?? [];
  const total = totalCount ?? 0;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);

  const metaMap = new Map<
    string,
    { essay_image_count: number; has_essay: boolean }
  >();

  // Short-circuit: chỉ gọi RPC tổng hợp cho đúng trang đang trả về (tối đa pageSize dòng)
  if (rows.length > 0) {
    const submissionIds = rows.map((r) => r.id);
    const examIds = [...new Set(rows.map((r) => r.exam_id))];

    const { data: metaRows, error: metaError } = await admin.rpc(
      "get_submission_essay_meta",
      {
        p_submission_ids: submissionIds,
        p_exam_ids: examIds,
      },
    );

    if (metaError) {
      console.error("[submissions] get_submission_essay_meta error:", metaError);
      return NextResponse.json(
        { error: "Không thể tải thông tin tự luận của danh sách bài nộp." },
        { status: 500 },
      );
    }

    for (const m of metaRows ?? []) {
      metaMap.set(m.submission_id, {
        essay_image_count: Number(m.essay_image_count ?? 0),
        has_essay: Boolean(m.has_essay),
      });
    }
  }

  const submissions = rows.map((s) => {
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
      cls && typeof cls === "object" && "id" in cls
        ? (cls as { id: string; name: string; grade: number })
        : null;

    const examRaw = s.mock_exams as unknown;
    const examObj = Array.isArray(examRaw) ? examRaw[0] : examRaw;
    const eObj =
      examObj && typeof examObj === "object" && "id" in examObj
        ? (examObj as { id: string; title: string; grade: number })
        : null;

    const meta = metaMap.get(s.id);

    return {
      id: s.id,
      exam_id: s.exam_id,
      exam_title: eObj?.title ?? "Đề thi",
      exam_grade: eObj?.grade ?? null,
      student_id: s.student_id,
      student_name: pObj?.full_name ?? "Học sinh",
      username: pObj?.username ?? "",
      class_id: cObj?.id ?? pObj?.class_id ?? null,
      class_name: cObj?.name ?? "Chưa phân lớp",
      attempt_number: s.attempt_number,
      status: s.status as "pending_essay" | "graded",
      has_essay: meta?.has_essay ?? false,
      auto_score: Number(s.auto_score ?? 0),
      essay_score: Number(s.essay_score ?? 0),
      total_score: Number(s.total_score ?? 0),
      tab_switch_count: s.tab_switch_count ?? 0,
      total_away_seconds: s.total_away_seconds ?? 0,
      essay_images_cleaned: s.essay_images_cleaned,
      essay_image_count: meta?.essay_image_count ?? 0,
      started_at: s.started_at,
      submitted_at: s.submitted_at,
      graded_at: s.graded_at,
    };
  });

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
