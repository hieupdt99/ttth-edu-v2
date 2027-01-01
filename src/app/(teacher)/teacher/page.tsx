import Link from "next/link";
import { ArrowRight, ClipboardCheck, FileText, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { DashboardStorageCard } from "@/components/teacher/DashboardStorageCard";

const ORPHAN_MIN_AGE_MINUTES = 1440; // 24 giờ

export default async function TeacherDashboardPage() {
  const supabase = await createClient();
  const admin = createAdminClient();

  const [
    { count: classCount },
    { count: studentCount },
    { count: examCount },
    { count: pendingCount },
    { data: dbStatsRows },
    { data: overviewRows },
  ] = await Promise.all([
    supabase.from("classes").select("id", { count: "exact", head: true }),
    supabase
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("role", "student"),
    supabase.from("mock_exams").select("id", { count: "exact", head: true }),
    supabase
      .from("exam_submissions")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending_essay"),
    admin.rpc("get_essay_db_storage_stats"),
    admin.rpc("get_essay_storage_overview", {
      p_min_age_minutes: ORPHAN_MIN_AGE_MINUTES,
    }),
  ]);

  const dbStats = Array.isArray(dbStatsRows) ? dbStatsRows[0] : null;
  const overview = Array.isArray(overviewRows) ? overviewRows[0] : null;
  const dbUsedBytes = Number(dbStats?.db_used_bytes ?? 0);
  const storageUsedBytes = Number(overview?.total_storage_bytes ?? 0);
  const usedBytes = Math.max(dbUsedBytes, storageUsedBytes);

  const stats = [
    {
      label: "Lớp / Học sinh",
      value: `${classCount ?? 0} / ${studentCount ?? 0}`,
      href: "/teacher/students",
      icon: Users,
      tone: "text-primary bg-muted",
      highlight: false,
    },
    {
      label: "Đề thi thử",
      value: String(examCount ?? 0),
      href: "/teacher/exams?tab=published",
      icon: FileText,
      tone: "text-secondary bg-secondary-soft",
      highlight: false,
    },
    {
      label: "Bài chờ chấm tự luận",
      value: String(pendingCount ?? 0),
      href: "/teacher/exams?tab=submissions&status=pending_essay",
      icon: ClipboardCheck,
      tone: "text-warning bg-warning-soft",
      highlight: (pendingCount ?? 0) > 0,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          Tổng quan
        </h1>
        <p className="text-sm text-muted-foreground">
          Hệ thống quản lý lớp học và thi thử Toán THPT — TTTH Education v2.0.
        </p>
      </div>

      {/* Stats Grid */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((stat) => {
          const Icon = stat.icon;
          return (
            <Link
              key={stat.label}
              href={stat.href}
              className={`group rounded-xl border bg-card p-5 transition-colors hover:border-secondary ${
                stat.highlight ? "border-warning/50" : "border-border"
              }`}
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-muted-foreground">
                  {stat.label}
                </p>
                <span className={`rounded-lg p-2 ${stat.tone}`}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <div className="mt-3 flex items-end justify-between gap-2">
                <p className="font-mono text-2xl font-semibold tabular-nums text-foreground">
                  {stat.value}
                </p>
                <ArrowRight
                  className="mb-1 h-4 w-4 text-muted-foreground/70 transition-transform group-hover:translate-x-0.5 group-hover:text-secondary"
                  aria-hidden="true"
                />
              </div>
            </Link>
          );
        })}

        <DashboardStorageCard initialUsedBytes={usedBytes} />
      </section>

      {/* Quick Actions for the 2 v2.0 Modules */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Link
          href="/teacher/students"
          className="group flex items-center justify-between rounded-xl border border-border bg-card p-6 transition-colors hover:border-secondary"
        >
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-foreground">
              Quản lý Học sinh
            </h2>
            <p className="text-sm text-muted-foreground">
              Quản lý lớp khối 10–12, thêm hàng loạt từ Excel và xuất tài khoản.
            </p>
          </div>
          <ArrowRight
            className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-secondary"
            aria-hidden="true"
          />
        </Link>

        <Link
          href="/teacher/exams"
          className="group flex items-center justify-between rounded-xl border border-border bg-card p-6 transition-colors hover:border-secondary"
        >
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-foreground">
              Quản lí đề thi thử
            </h2>
            <p className="text-sm text-muted-foreground">
              Tải đề .tex 4 phần, AI phân loại 79 bài, chấm tự luận &amp; thống
              kê phổ điểm.
            </p>
          </div>
          <ArrowRight
            className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-secondary"
            aria-hidden="true"
          />
        </Link>
      </section>
    </div>
  );
}
