import { createClient } from "@/lib/supabase/server";
import {
  StudentExamListClient,
  type StudentExamAvailability,
  type StudentExamListItem,
} from "@/components/student/StudentExamListClient";

export const dynamic = "force-dynamic";

function getAvailability(
  openAt: string | null,
  closeAt: string | null,
  maxAttempts: number | null,
  usedAttempts: number,
  nowMs: number,
): StudentExamAvailability {
  if (openAt && nowMs < Date.parse(openAt)) {
    return "upcoming";
  }
  if (closeAt && nowMs > Date.parse(closeAt)) {
    return "closed";
  }
  if (maxAttempts !== null && usedAttempts >= maxAttempts) {
    return "exhausted";
  }
  return "open";
}

export default async function StudentHomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: profile } = user
    ? await supabase
        .from("profiles")
        .select("full_name, class_id")
        .eq("id", user.id)
        .maybeSingle()
    : { data: null };

  let classInfo: { name: string; grade: number } | null = null;
  if (profile?.class_id) {
    const { data: cls } = await supabase
      .from("classes")
      .select("name, grade")
      .eq("id", profile.class_id)
      .maybeSingle();
    classInfo = cls ?? null;
  }

  const [{ data: exams }, { data: submissions }] = await Promise.all([
    supabase
      .from("mock_exams")
      .select(
        "id, title, grade, duration_minutes, open_at, close_at, max_attempts, enable_proctoring, published_at",
      )
      .eq("status", "published")
      .order("published_at", { ascending: false }),
    user
      ? supabase
          .from("exam_submissions")
          .select(
            "id, exam_id, attempt_number, status, auto_score, essay_score, total_score, submitted_at",
          )
          .eq("student_id", user.id)
          .order("attempt_number", { ascending: false })
      : Promise.resolve({ data: [] }),
  ]);

  const submissionsByExam = new Map<
    string,
    Array<{
      id: string;
      attempt_number: number;
      status: string;
      auto_score: number;
      essay_score: number;
      total_score: number;
      submitted_at: string;
    }>
  >();

  for (const sub of submissions ?? []) {
    const list = submissionsByExam.get(sub.exam_id) ?? [];
    list.push({
      ...sub,
      auto_score: Number(sub.auto_score),
      essay_score: Number(sub.essay_score),
      total_score: Number(sub.total_score),
    });
    submissionsByExam.set(sub.exam_id, list);
  }

  const nowMs = Date.now();
  const examItems: StudentExamListItem[] = (exams ?? []).map((exam) => {
    const examSubs = submissionsByExam.get(exam.id) ?? [];
    return {
      ...exam,
      availability: getAvailability(
        exam.open_at,
        exam.close_at,
        exam.max_attempts,
        examSubs.length,
        nowMs,
      ),
      submissions: examSubs,
    };
  });

  const openCount = examItems.filter((e) => e.availability === "open").length;
  const totalSubmissions = (submissions ?? []).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Đề thi thử Toán{classInfo ? ` — Khối ${classInfo.grade}` : ""}
          </h1>
          <p className="text-sm text-muted-foreground">
            Xin chào{" "}
            <span className="font-semibold text-foreground">
              {profile?.full_name ?? "Học sinh"}
            </span>
            {classInfo ? ` (${classInfo.name})` : ""}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground">
            <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
            Đang mở:{" "}
            <span className="font-mono font-semibold tabular-nums">
              {openCount}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground">
            Đã nộp:{" "}
            <span className="font-mono font-semibold tabular-nums">
              {totalSubmissions}
            </span>
          </span>
        </div>
      </div>

      <StudentExamListClient userId={user?.id ?? null} exams={examItems} />
    </div>
  );
}
