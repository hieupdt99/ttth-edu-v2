import Link from "next/link";
import { ArrowLeft, FileSearch } from "lucide-react";

export default function TeacherSubmissionNotFound() {
  return (
    <div className="mx-auto max-w-xl space-y-4 rounded-xl border border-border bg-card p-8 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <FileSearch className="h-6 w-6" aria-hidden="true" />
      </span>
      <h1 className="text-lg font-bold text-foreground">
        Không tìm thấy bài làm
      </h1>
      <p className="text-sm text-muted-foreground">
        Bài nộp này không tồn tại hoặc đã bị xóa khỏi hệ thống.
      </p>
      <div className="pt-2">
        <Link
          href="/teacher/exams?tab=submissions"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-on-primary transition-colors hover:bg-primary-hover"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Quay lại quản lý bài nộp</span>
        </Link>
      </div>
    </div>
  );
}
