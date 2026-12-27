import { Clock, FileText } from "lucide-react";
import { createClient } from "@/lib/supabase/server";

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

  const { data: exams } = await supabase
    .from("mock_exams")
    .select("id, title, grade, duration_minutes, open_at, close_at, max_attempts")
    .order("published_at", { ascending: false });

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          Xin chào, {profile?.full_name ?? "Học sinh"}
        </h1>
        <p className="text-sm text-muted-foreground">
          Danh sách đề thi thử Toán dành cho khối của bạn.
        </p>
      </div>

      {!exams || exams.length === 0 ? (
        <section className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
          <FileText
            className="mx-auto mb-3 h-8 w-8 text-muted-foreground"
            aria-hidden="true"
          />
          <p className="text-sm font-semibold text-foreground">
            Hiện chưa có đề thi thử nào đang mở
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Khi giáo viên xuất bản đề thi cho khối lớp của bạn, đề sẽ xuất hiện
            tại đây.
          </p>
        </section>
      ) : (
        <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {exams.map((exam) => (
            <article
              key={exam.id}
              className="flex flex-col justify-between rounded-xl border border-border bg-card p-5"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-primary">
                    Toán {exam.grade}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-muted-foreground">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    {exam.duration_minutes} phút
                  </span>
                </div>
                <h2 className="text-base font-semibold text-foreground">
                  {exam.title}
                </h2>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-border/70 pt-3">
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {exam.max_attempts
                    ? `Tối đa ${exam.max_attempts} lượt`
                    : "Không giới hạn lượt"}
                </span>
                <button
                  type="button"
                  disabled
                  className="rounded-lg bg-primary px-3.5 py-1.5 text-xs font-semibold text-on-primary opacity-70"
                >
                  Sẵn sàng ở Mốc 3
                </button>
              </div>
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
