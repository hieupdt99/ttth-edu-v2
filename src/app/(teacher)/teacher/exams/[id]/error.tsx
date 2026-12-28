"use client";

import Link from "next/link";
import { AlertTriangle, ArrowLeft, RefreshCw } from "lucide-react";

export default function TeacherExamDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto max-w-xl space-y-4 rounded-xl border border-destructive/30 bg-card p-8 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-destructive-soft text-destructive">
        <AlertTriangle className="h-6 w-6" aria-hidden="true" />
      </span>
      <h1 className="text-lg font-bold text-foreground">
        Không thể tải trang thống kê đề thi
      </h1>
      <p className="text-sm text-muted-foreground">
        Đã xảy ra lỗi khi hiển thị dữ liệu đề thi này. Vui lòng thử tải lại
        trang hoặc quay lại danh sách đề.
      </p>
      {error?.message && (
        <p className="rounded-lg bg-muted px-3 py-2 font-mono text-xs text-muted-foreground">
          {error.message}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
        <button
          type="button"
          onClick={() => reset()}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-on-primary transition-colors hover:bg-primary-hover"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Thử lại</span>
        </button>
        <Link
          href="/teacher/exams"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Quay lại danh sách đề</span>
        </Link>
      </div>
    </div>
  );
}
