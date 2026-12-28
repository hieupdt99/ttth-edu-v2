"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ClipboardCheck,
  Download,
  Eye,
  Loader2,
  PenSquare,
  Trash2,
} from "lucide-react";
import type { ClassWithCount, ExamSummary, SubmissionListItem } from "./types";
import { formatDateTimeVi, sanitizeFilename } from "./format";
import { StorageCleanupModal } from "./StorageCleanupModal";
import { useToast } from "@/components/ui/ToastProvider";

interface SubmissionsTabProps {
  exams: ExamSummary[];
  initialExamId?: string;
  initialStatus?: "pending_essay" | "graded";
  onOpenGrade: (submissionId: string) => void;
  refreshToken: number;
}

export function SubmissionsTab({
  exams,
  initialExamId,
  initialStatus,
  onOpenGrade,
  refreshToken,
}: SubmissionsTabProps) {
  const { toast } = useToast();
  const [classes, setClasses] = useState<ClassWithCount[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionListItem[]>([]);
  const [examFilter, setExamFilter] = useState(initialExamId || "all");
  const [classFilter, setClassFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState(initialStatus || "all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cleanupOpen, setCleanupOpen] = useState(false);

  useEffect(() => {
    if (initialExamId) setExamFilter(initialExamId);
  }, [initialExamId]);

  useEffect(() => {
    if (initialStatus) setStatusFilter(initialStatus);
  }, [initialStatus]);

  // Load classes once on mount (instead of re-fetching on every filter change)
  useEffect(() => {
    let active = true;
    fetch("/api/teacher/classes")
      .then((res) => (res.ok ? res.json() : null))
      .then((clsData: { classes?: ClassWithCount[] } | null) => {
        if (active && clsData?.classes) {
          setClasses(clsData.classes);
        }
      })
      .catch(() => {
        // Ignore non-critical class filter load error
      });
    return () => {
      active = false;
    };
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (examFilter !== "all") params.set("examId", examFilter);
      if (classFilter !== "all") params.set("classId", classFilter);
      if (statusFilter !== "all") params.set("status", statusFilter);

      const subRes = await fetch(`/api/teacher/submissions?${params.toString()}`);
      const subData = (await subRes.json()) as {
        submissions?: SubmissionListItem[];
        error?: string;
      };
      if (!subRes.ok) {
        throw new Error(subData.error || "Không thể tải danh sách bài nộp.");
      }
      setSubmissions(subData.submissions ?? []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Lỗi tải danh sách bài nộp.",
      );
    } finally {
      setLoading(false);
    }
  }, [examFilter, classFilter, statusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshToken]);

  async function handleExportExcel() {
    if (submissions.length === 0) return;
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      [
        "STT",
        "Họ tên",
        "Tài khoản",
        "Lớp",
        "Đề thi",
        "Lần làm",
        "Điểm tự động",
        "Điểm tự luận",
        "Tổng điểm",
        "Trạng thái",
        "Rời màn hình (lần)",
        "Tổng giây rời",
        "Nộp lúc",
      ],
      ...submissions.map((s, idx) => [
        idx + 1,
        s.student_name,
        s.username,
        s.class_name,
        s.exam_title,
        s.attempt_number,
        s.auto_score,
        s.essay_score,
        s.total_score,
        s.status === "graded" ? "Đã chấm" : "Chờ chấm tự luận",
        s.tab_switch_count,
        s.total_away_seconds,
        formatDateTimeVi(s.submitted_at),
      ]),
    ]);
    ws["!cols"] = [
      { wch: 6 },
      { wch: 24 },
      { wch: 16 },
      { wch: 14 },
      { wch: 28 },
      { wch: 9 },
      { wch: 14 },
      { wch: 14 },
      { wch: 12 },
      { wch: 18 },
      { wch: 16 },
      { wch: 14 },
      { wch: 18 },
    ];
    const selectedExam = exams.find((e) => e.id === examFilter);
    const filename = selectedExam
      ? `bang_diem_${sanitizeFilename(selectedExam.title)}.xlsx`
      : "bang_diem_bai_nop_ttth.xlsx";
    XLSX.utils.book_append_sheet(wb, ws, "BangDiem");
    XLSX.writeFile(wb, filename);
    toast.success("Đã xuất bảng điểm Excel thành công.");
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Lọc theo đề thi"
            value={examFilter}
            onChange={(e) => setExamFilter(e.target.value)}
            className="max-w-[260px] rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="all">Tất cả đề thi</option>
            {exams.map((exam) => (
              <option key={exam.id} value={exam.id}>
                {exam.title}
              </option>
            ))}
          </select>

          <select
            aria-label="Lọc theo lớp"
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="all">Tất cả lớp</option>
            {classes.map((cls) => (
              <option key={cls.id} value={cls.id}>
                {cls.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Lọc theo trạng thái"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="all">Mọi trạng thái</option>
            <option value="pending_essay">Chờ chấm tự luận</option>
            <option value="graded">Đã chấm</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCleanupOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-foreground hover:bg-muted"
          >
            <Trash2 className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
            <span>Dọn ảnh tự luận cũ</span>
          </button>
          <button
            type="button"
            disabled={submissions.length === 0}
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-medium text-on-primary hover:bg-primary-hover disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Xuất Excel bảng điểm</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      )}

      <section className="rounded-xl border border-border bg-card">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Đang tải danh sách bài nộp...</span>
          </div>
        ) : submissions.length === 0 ? (
          <div className="p-12 text-center">
            <ClipboardCheck
              className="mx-auto mb-3 h-8 w-8 text-muted-foreground"
              aria-hidden="true"
            />
            <p className="text-sm font-semibold text-foreground">
              Chưa có bài nộp nào khớp bộ lọc
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-semibold">Học sinh</th>
                  <th className="px-4 py-3 font-semibold">Lớp</th>
                  <th className="px-4 py-3 font-semibold">Đề thi</th>
                  <th className="px-3 py-3 text-center font-semibold">Lần</th>
                  <th className="px-3 py-3 text-right font-semibold">Tự động</th>
                  <th className="px-3 py-3 text-right font-semibold">Tự luận</th>
                  <th className="px-3 py-3 text-right font-semibold">Tổng</th>
                  <th className="px-4 py-3 font-semibold">Trạng thái</th>
                  <th className="px-4 py-3 text-right font-semibold">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {submissions.map((sub) => (
                  <tr key={sub.id} className="hover:bg-background/70">
                    <td className="px-4 py-3">
                      <p className="font-medium text-foreground">
                        {sub.student_name}
                      </p>
                      <p className="font-mono text-xs text-muted-foreground">
                        {sub.username}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-foreground">
                      {sub.class_name}
                    </td>
                    <td className="max-w-[220px] truncate px-4 py-3 text-xs text-foreground">
                      {sub.exam_title}
                    </td>
                    <td className="px-3 py-3 text-center font-mono text-xs tabular-nums text-muted-foreground">
                      #{sub.attempt_number}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-foreground">
                      {sub.auto_score.toFixed(2)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-foreground">
                      {sub.status === "pending_essay"
                        ? "—"
                        : sub.essay_score.toFixed(2)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-sm font-semibold tabular-nums text-primary">
                      {sub.status === "pending_essay"
                        ? sub.auto_score.toFixed(2)
                        : sub.total_score.toFixed(2)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col items-start gap-1">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            sub.status === "graded"
                              ? "bg-success-soft text-success"
                              : "bg-warning-soft text-warning"
                          }`}
                        >
                          {sub.status === "graded" ? "Đã chấm" : "Chờ chấm TL"}
                        </span>
                        {sub.tab_switch_count > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-destructive-soft px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums text-destructive">
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            <span>
                              Rời {sub.tab_switch_count}× ({sub.total_away_seconds}s)
                            </span>
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Link
                          href={`/teacher/submissions/${sub.id}?from=submissions`}
                          className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-on-primary transition-colors hover:bg-primary-hover"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Xem bài</span>
                        </Link>
                        {(sub.has_essay ||
                          sub.status === "pending_essay" ||
                          sub.essay_image_count > 0) && (
                          <button
                            type="button"
                            onClick={() => onOpenGrade(sub.id)}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                              sub.status === "pending_essay"
                                ? "border-warning/50 bg-warning-soft text-warning hover:opacity-90"
                                : "border-border bg-card text-foreground hover:bg-muted"
                            }`}
                          >
                            <PenSquare className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Chấm TL</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <StorageCleanupModal
        open={cleanupOpen}
        onClose={() => setCleanupOpen(false)}
        onCleaned={() => {
          void loadData();
        }}
      />
    </div>
  );
}
