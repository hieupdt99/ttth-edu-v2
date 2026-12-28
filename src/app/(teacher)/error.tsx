"use client";

import Link from "next/link";
import { AlertTriangle, Home, RefreshCw } from "lucide-react";

export default function TeacherSectionError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto my-8 max-w-xl space-y-4 rounded-xl border border-destructive/30 bg-card p-8 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-destructive-soft text-destructive">
        <AlertTriangle className="h-6 w-6" aria-hidden="true" />
      </span>
      <h1 className="text-lg font-bold text-foreground">
        Đã xảy ra lỗi khi tải trang
      </h1>
      <p className="text-sm text-muted-foreground">
        Hệ thống gặp sự cố tạm thời khi hiển thị nội dung này. Vui lòng thử lại.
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
          href="/teacher"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted"
        >
          <Home className="h-4 w-4" aria-hidden="true" />
          <span>Về tổng quan</span>
        </Link>
      </div>
    </div>
  );
}
