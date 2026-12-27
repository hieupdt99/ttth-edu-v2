import Link from "next/link";
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  Lock,
  Play,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { formatDateTimeVi } from "@/components/student/imageUtils";

export const dynamic = "force-dynamic";

type AvailabilityState = "upcoming" | "open" | "closed" | "exhausted";

function getAvailability(
  openAt: string | null,
  closeAt: string | null,
  maxAttempts: number | null,
  usedAttempts: number,
  nowMs: number,
): AvailabilityState {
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

function AvailabilityBadge({ state }: { state: AvailabilityState }) {
  switch (state) {
    case "open":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          Đang mở
        </span>
      );
    case "upcoming":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2.5 py-0.5 text-xs font-semibold text-warning">
          <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
          Chưa đến giờ mở
        </span>
      );
    case "closed":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          Đã đóng đề
        </span>
      );
    case "exhausted":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-destructive-soft px-2.5 py-0.5 text-xs font-semibold text-destructive">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          Đã hết lượt
        </span>
      );
  }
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
  const examList = exams ?? [];
  const openCount = examList.filter((exam) => {
    const used = (submissionsByExam.get(exam.id) ?? []).length;
    return (
      getAvailability(
        exam.open_at,
        exam.close_at,
        exam.max_attempts,
        used,
        nowMs,
      ) === "open"
    );
  }).length;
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

      {examList.length === 0 ? (
        <section className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
          <FileText
            className="mx-auto mb-3 h-8 w-8 text-muted-foreground"
            aria-hidden="true"
          />
          <p className="text-sm font-semibold text-foreground">
            Hiện chưa có đề thi thử nào được xuất bản
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Khi giáo viên xuất bản đề thi cho khối lớp của bạn, đề sẽ xuất hiện
            tại đây.
          </p>
        </section>
      ) : (
        <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {examList.map((exam) => {
            const examSubmissions = submissionsByExam.get(exam.id) ?? [];
            const usedAttempts = examSubmissions.length;
            const availability = getAvailability(
              exam.open_at,
              exam.close_at,
              exam.max_attempts,
              usedAttempts,
              nowMs,
            );
            const canStart = availability === "open";
            const attemptLabel =
              exam.max_attempts !== null
                ? `${usedAttempts}/${exam.max_attempts} lượt`
                : `Đã làm ${usedAttempts} lượt`;
            const ctaLabel = usedAttempts > 0 ? "Làm lại" : "Bắt đầu làm bài";

            return (
              <article
                key={exam.id}
                className="flex flex-col justify-between rounded-xl border border-border bg-card p-5 transition-colors hover:border-secondary/60"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <AvailabilityBadge state={availability} />
                      <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-primary">
                        Toán {exam.grade}
                      </span>
                      {exam.enable_proctoring && (
                        <span
                          className="inline-flex items-center gap-1 rounded-md bg-warning-soft px-2 py-0.5 text-[11px] font-medium text-warning"
                          title="Đề thi có bật giám sát rời màn hình"
                        >
                          <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                          Giám sát
                        </span>
                      )}
                    </div>

                    <span className="inline-flex items-center gap-1 font-mono text-xs font-medium tabular-nums text-muted-foreground">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      {exam.duration_minutes} phút
                    </span>
                  </div>

                  <h2 className="text-base font-semibold leading-snug text-foreground">
                    {exam.title}
                  </h2>

                  <dl className="space-y-1 text-xs text-muted-foreground">
                    <div className="flex items-center justify-between gap-2">
                      <dt>Mở đề:</dt>
                      <dd className="font-mono tabular-nums text-foreground">
                        {exam.open_at ? formatDateTimeVi(exam.open_at) : "Mở ngay"}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt>Đóng đề:</dt>
                      <dd className="font-mono tabular-nums text-foreground">
                        {exam.close_at
                          ? formatDateTimeVi(exam.close_at)
                          : "Không giới hạn"}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt>Số lượt:</dt>
                      <dd className="font-mono font-semibold tabular-nums text-primary">
                        {attemptLabel}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="mt-4 space-y-3 border-t border-border/70 pt-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {canStart ? (
                      <Link
                        href={`/student/exams/${exam.id}`}
                        className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover sm:text-sm"
                      >
                        {usedAttempts > 0 ? (
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Play className="h-4 w-4" aria-hidden="true" />
                        )}
                        {ctaLabel}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        disabled
                        className="inline-flex min-h-[40px] flex-1 cursor-not-allowed items-center justify-center gap-1.5 rounded-lg bg-muted px-4 py-2 text-xs font-semibold text-muted-foreground sm:text-sm"
                      >
                        <Lock className="h-4 w-4" aria-hidden="true" />
                        {availability === "upcoming"
                          ? "Chưa đến giờ mở"
                          : availability === "closed"
                            ? "Đã đóng đề"
                            : "Đã hết lượt"}
                      </button>
                    )}

                    {examSubmissions.length === 1 && (
                      <Link
                        href={`/student/submissions/${examSubmissions[0].id}`}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground transition-colors hover:bg-muted sm:text-sm"
                      >
                        <Eye className="h-4 w-4 text-secondary" aria-hidden="true" />
                        Xem lại bài đã làm
                      </Link>
                    )}
                  </div>

                  {examSubmissions.length === 1 && (
                    <div className="flex items-center justify-between rounded-lg bg-background px-3 py-1.5 text-xs">
                      <span className="text-muted-foreground">
                        Lần 1 ·{" "}
                        <span className="font-mono tabular-nums">
                          {formatDateTimeVi(examSubmissions[0].submitted_at)}
                        </span>
                      </span>
                      {examSubmissions[0].status === "pending_essay" ? (
                        <span className="rounded bg-warning-soft px-2 py-0.5 font-medium text-warning">
                          Chờ chấm TL · TĐ:{" "}
                          <span className="font-mono tabular-nums">
                            {examSubmissions[0].auto_score.toFixed(2)}
                          </span>
                        </span>
                      ) : (
                        <span className="font-mono font-semibold tabular-nums text-success">
                          {examSubmissions[0].total_score.toFixed(2)} đ
                        </span>
                      )}
                    </div>
                  )}

                  {examSubmissions.length > 1 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Xem lại bài đã làm
                      </p>
                      <div className="space-y-1">
                        {examSubmissions.map((sub) => (
                          <Link
                            key={sub.id}
                            href={`/student/submissions/${sub.id}`}
                            className="flex items-center justify-between rounded-lg border border-border/70 bg-background px-3 py-1.5 text-xs transition-colors hover:border-secondary hover:bg-muted/50"
                          >
                            <span className="flex items-center gap-2 text-foreground">
                              <span className="font-semibold">
                                Lần {sub.attempt_number}
                              </span>
                              <span className="font-mono tabular-nums text-muted-foreground">
                                {formatDateTimeVi(sub.submitted_at)}
                              </span>
                            </span>
                            <span className="flex items-center gap-2">
                              {sub.status === "pending_essay" ? (
                                <span className="rounded bg-warning-soft px-1.5 py-0.5 font-medium text-warning">
                                  Chờ chấm TL
                                </span>
                              ) : (
                                <span className="font-mono font-semibold tabular-nums text-success">
                                  {sub.total_score.toFixed(2)} đ
                                </span>
                              )}
                              <Eye
                                className="h-3.5 w-3.5 text-secondary"
                                aria-hidden="true"
                              />
                            </span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}
