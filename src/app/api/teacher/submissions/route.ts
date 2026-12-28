import { NextResponse } from "next/server";
import { isUuid, requireTeacher } from "../_auth";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET(request: Request) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const examId = url.searchParams.get("examId")?.trim() || "";
  const classId = url.searchParams.get("classId")?.trim() || "";
  const status = url.searchParams.get("status")?.trim() || "";

  const admin = createAdminClient();
  let query = admin
    .from("exam_submissions")
    .select(
      "id, exam_id, student_id, attempt_number, status, auto_score, essay_score, total_score, tab_switch_count, total_away_seconds, essay_images_cleaned, started_at, submitted_at, graded_at, profiles(id, full_name, username, class_id, classes(id, name, grade)), mock_exams(id, title, grade)",
    )
    .order("submitted_at", { ascending: false });

  if (examId && isUuid(examId)) {
    query = query.eq("exam_id", examId);
  }
  if (status === "pending_essay" || status === "graded") {
    query = query.eq("status", status);
  }

  const [{ data, error }, { data: imgRows }, { data: essayQRows }] =
    await Promise.all([
      query,
      admin.from("essay_images").select("submission_id"),
      admin
        .from("exam_questions")
        .select("exam_id")
        .eq("part_type", "essay"),
    ]);

  if (error) {
    return NextResponse.json(
      { error: "Không thể tải danh sách bài nộp." },
      { status: 500 },
    );
  }

  const examHasEssaySet = new Set((essayQRows ?? []).map((r) => r.exam_id));

  const imgCountMap = new Map<string, number>();
  for (const r of imgRows ?? []) {
    imgCountMap.set(r.submission_id, (imgCountMap.get(r.submission_id) ?? 0) + 1);
  }

  const submissions = (data ?? [])
    .map((s) => {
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
        has_essay: examHasEssaySet.has(s.exam_id),
        auto_score: Number(s.auto_score ?? 0),
        essay_score: Number(s.essay_score ?? 0),
        total_score: Number(s.total_score ?? 0),
        tab_switch_count: s.tab_switch_count ?? 0,
        total_away_seconds: s.total_away_seconds ?? 0,
        essay_images_cleaned: s.essay_images_cleaned,
        essay_image_count: imgCountMap.get(s.id) ?? 0,
        started_at: s.started_at,
        submitted_at: s.submitted_at,
        graded_at: s.graded_at,
      };
    })
    .filter((item) => {
      if (classId && classId !== "all") {
        if (classId === "none") return !item.class_id;
        return item.class_id === classId;
      }
      return true;
    });

  return NextResponse.json({ submissions });
}
