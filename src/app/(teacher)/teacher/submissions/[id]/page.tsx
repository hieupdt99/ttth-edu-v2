import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { TeacherSubmissionDetailClient } from "@/components/teacher/TeacherSubmissionDetailClient";

export const dynamic = "force-dynamic";

interface TeacherSubmissionDetailPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string }>;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function TeacherSubmissionDetailPage({
  params,
  searchParams,
}: TeacherSubmissionDetailPageProps) {
  const { id } = await params;
  const sp = await searchParams;
  if (!UUID_REGEX.test(id)) {
    notFound();
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, is_locked")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || profile.is_locked) {
    redirect("/login?error=locked");
  }
  if (profile.role !== "teacher") {
    redirect("/student");
  }

  let exists = false;
  let dbError: string | null = null;
  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("exam_submissions")
      .select("id")
      .eq("id", id)
      .maybeSingle();
    if (error) {
      dbError = "Không thể kết nối cơ sở dữ liệu để tải bài làm.";
    } else {
      exists = Boolean(data);
    }
  } catch {
    dbError = "Đã xảy ra lỗi khi kiểm tra bài nộp.";
  }

  if (dbError) {
    return (
      <div className="mx-auto max-w-xl space-y-4 rounded-xl border border-destructive/30 bg-card p-8 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-destructive-soft text-destructive">
          <AlertTriangle className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="text-lg font-bold text-foreground">
          Không thể tải bài làm của học sinh
        </h1>
        <p className="text-sm text-muted-foreground">{dbError}</p>
        <div className="pt-2">
          <Link
            href="/teacher/exams?tab=submissions"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Quay lại danh sách bài nộp</span>
          </Link>
        </div>
      </div>
    );
  }

  if (!exists) {
    notFound();
  }

  const fromContext =
    sp.from === "exam" || sp.from === "student" || sp.from === "submissions"
      ? sp.from
      : undefined;

  return (
    <TeacherSubmissionDetailClient
      submissionId={id}
      fromContext={fromContext}
    />
  );
}
