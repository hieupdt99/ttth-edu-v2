"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpDown,
  Award,
  CheckCircle2,
  ClipboardList,
  Eye,
  FileText,
  Loader2,
  PenSquare,
  Trash2,
} from "lucide-react";
import type {
  StudentAnalyticsPayload,
  StudentSubmissionHistoryItem,
} from "./types";
import { formatDurationVi, formatTimeDateVi } from "./format";
import { ScoreProgressChart } from "./charts/ScoreProgressChart";
import { WeakTopicsList } from "./charts/WeakTopicsList";
import { EssayGradingModal } from "./EssayGradingModal";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";
import { useToast } from "@/components/ui/ToastProvider";

type TimeRange = "7d" | "30d" | "all";

const RANGE_OPTIONS: Array<{ key: TimeRange; label: string }> = [
  { key: "7d", label: "7 ngày" },
  { key: "30d", label: "30 ngày" },
  { key: "all", label: "Tất cả" },
];

interface StudentDetailClientProps {
  studentId: string;
}

export function StudentDetailClient({ studentId }: StudentDetailClientProps) {
  const { toast } = useToast();
  const [range, setRange] = useState<TimeRange>("all");
  const [data, setData] = useState<StudentAnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [gradingSubmissionId, setGradingSubmissionId] = useState<string | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] =
    useState<StudentSubmissionHistoryItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadAnalytics = useCallback(
    async (targetRange: TimeRange) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/teacher/students/${studentId}/analytics?range=${targetRange}`,
          { cache: "no-store" },
        );
        const json = (await res.json()) as StudentAnalyticsPayload & {
          error?: string;
        };
        if (!res.ok) {
          throw new Error(json.error || "Không thể tải thống kê học sinh.");
        }
        setData(json);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Lỗi tải dữ liệu tiến độ học sinh.",
        );
      } finally {
        setLoading(false);
      }
    },
    [studentId],
  );

  useEffect(() => {
    void loadAnalytics(range);
  }, [loadAnalytics, range]);

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/teacher/submissions/${deleteTarget.id}`, {
        method: "DELETE",
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error || "Không thể xóa bài nộp.");
        return;
      }
      setDeleteTarget(null);
      toast.success("Đã xóa bài nộp.");
      await loadAnalytics(range);
    } catch {
      setError("Lỗi mạng khi xóa bài nộp.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <Link
            href="/teacher/students"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-secondary hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Quay lại danh sách học sinh</span>
          </Link>

          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-[26px]">
            {data?.student.full_name ?? "Chi tiết học sinh"}
          </h1>

          {data && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex rounded-md bg-muted px-2.5 py-0.5 text-xs font-semibold text-primary">
                {data.student.class
                  ? `Lớp ${data.student.class.name}`
                  : "Chưa phân lớp"}
              </span>
              <span className="inline-flex rounded-md border border-border bg-card px-2.5 py-0.5 font-mono text-xs text-muted-foreground">
                {data.student.username ?? "—"}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  data.student.is_locked
                    ? "bg-destructive-soft text-destructive"
                    : "bg-success-soft text-success"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    data.student.is_locked ? "bg-destructive" : "bg-success"
                  }`}
                  aria-hidden="true"
                />
                {data.student.is_locked ? "Đã khóa" : "Hoạt động"}
              </span>
            </div>
          )}
        </div>

        {/* Time range filter */}
        <div
          role="group"
          aria-label="Bộ lọc thời gian"
          className="inline-flex shrink-0 items-center rounded-xl border border-border bg-card p-1"
        >
          {RANGE_OPTIONS.map((opt) => {
            const active = range === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                aria-pressed={active}
                onClick={() => setRange(opt.key)}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-primary text-on-primary"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-border bg-card py-20 text-sm text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          <span>Đang tải tiến độ học tập...</span>
        </div>
      ) : data ? (
        <>
          {/* 4 KPI Cards */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-border bg-card p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  Lượt thi thử
                </p>
                <span className="rounded-lg bg-muted p-2 text-primary">
                  <FileText className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="mt-3 font-mono text-2xl font-bold tabular-nums text-foreground">
                {data.kpi.totalAttempts}
              </p>
            </div>

            <div className="rounded-xl border border-border bg-card p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  ĐTB thi thử (Hệ 10)
                </p>
                <span className="rounded-lg bg-secondary-soft p-2 text-secondary">
                  <Award className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="mt-3 font-mono text-2xl font-bold tabular-nums text-secondary">
                {data.kpi.avgScore10 !== null
                  ? data.kpi.avgScore10.toFixed(2)
                  : "—"}
              </p>
            </div>

            <div className="rounded-xl border border-border bg-card p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  Điểm cao nhất / thấp nhất
                </p>
                <span className="rounded-lg bg-muted p-2 text-primary">
                  <ArrowUpDown className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="mt-3 font-mono text-2xl font-bold tabular-nums">
                {data.kpi.maxScore10 !== null && data.kpi.minScore10 !== null ? (
                  <>
                    <span className="text-success">
                      {data.kpi.maxScore10.toFixed(2)}
                    </span>
                    <span className="mx-1.5 text-muted-foreground">/</span>
                    <span className="text-destructive">
                      {data.kpi.minScore10.toFixed(2)}
                    </span>
                  </>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </p>
            </div>

            <div className="rounded-xl border border-border bg-card p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  Tỷ lệ đạt (≥ 5,0đ)
                </p>
                <span className="rounded-lg bg-success-soft p-2 text-success">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <p className="font-mono text-2xl font-bold tabular-nums text-success">
                  {data.kpi.passRatePct !== null
                    ? `${data.kpi.passRatePct.toFixed(1)}%`
                    : "—"}
                </p>
                {data.kpi.totalAttempts > 0 && (
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    ({data.kpi.passCount}/{data.kpi.totalAttempts} bài)
                  </span>
                )}
              </div>
            </div>
          </section>

          {/* Progress Line Chart */}
          <section className="rounded-xl border border-border bg-card p-5">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-[17px] font-semibold text-primary">
                  Biểu đồ tiến độ điểm Đề thi thử (Quy thang 10)
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Di chuột hoặc chạm vào từng điểm dữ liệu để xem chi tiết từng
                  bài thi
                </p>
              </div>
              {loading && (
                <Loader2
                  className="h-4 w-4 animate-spin text-muted-foreground"
                  aria-hidden="true"
                />
              )}
            </div>
            <ScoreProgressChart points={data.progressPoints} />
          </section>

          {/* Top 5 Weak Topics */}
          <section className="rounded-xl border border-border bg-card p-5">
            <div className="mb-4">
              <h2 className="text-[17px] font-semibold text-primary">
                Top 5 kiến thức hay sai nhất của học sinh
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Tổng hợp các câu làm sai hoặc chưa đạt tối đa trong khoảng thời
                gian đang lọc
              </p>
            </div>
            <WeakTopicsList
              topics={data.topWeakTopics}
              showQuestionNumbers={false}
              emptyText="Chưa ghi nhận câu làm sai nào đã gắn mã KNTT trong khoảng thời gian này."
            />
          </section>

          {/* History Table: Đề thi & Kiểm tra */}
          <section className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
              <div className="flex items-center gap-2">
                <ClipboardList
                  className="h-4 w-4 text-primary"
                  aria-hidden="true"
                />
                <h2 className="text-[17px] font-semibold text-primary">
                  Đề thi &amp; Kiểm tra
                </h2>
                <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                  {data.submissions.length}
                </span>
              </div>
            </div>

            {data.submissions.length === 0 ? (
              <div className="p-10 text-center text-sm text-muted-foreground">
                Học sinh chưa có bài nộp nào trong khoảng thời gian đang lọc.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-muted text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-semibold uppercase">
                        Đề thi
                      </th>
                      <th className="px-4 py-3 text-center font-semibold uppercase">
                        Điểm số (Hệ 10)
                      </th>
                      <th className="px-4 py-3 text-center font-semibold uppercase">
                        Thời gian làm
                      </th>
                      <th className="px-4 py-3 text-center font-semibold uppercase">
                        Thời điểm nộp
                      </th>
                      <th className="px-4 py-3 text-right font-semibold uppercase">
                        Thao tác
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.submissions.map((sub) => (
                      <tr key={sub.id} className="hover:bg-background/70">
                        <td className="px-4 py-3">
                          <Link
                            href={`/teacher/exams/${sub.exam_id}`}
                            className="font-semibold text-foreground hover:text-secondary hover:underline"
                          >
                            {sub.exam_title}
                          </Link>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[11px] text-muted-foreground">
                              Lần #{sub.attempt_number}
                            </span>
                            {sub.status === "pending_essay" && (
                              <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[10px] font-medium text-warning">
                                Chờ chấm TL
                              </span>
                            )}
                            {sub.tab_switch_count > 0 && (
                              <span className="rounded-full bg-warning-soft px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums text-warning">
                                Rời tab: {sub.tab_switch_count} lần
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span className="inline-flex rounded-md border border-secondary/30 bg-secondary-soft px-2.5 py-0.5 font-mono text-xs font-bold tabular-nums text-secondary">
                            {sub.score10.toFixed(2)} / 10
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center font-mono text-xs tabular-nums text-foreground">
                          {formatDurationVi(sub.duration_seconds)}
                        </td>
                        <td className="px-4 py-3 text-center font-mono text-xs tabular-nums text-muted-foreground">
                          {formatTimeDateVi(sub.submitted_at)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            <Link
                              href={`/teacher/submissions/${sub.id}?from=student`}
                              className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-on-primary transition-colors hover:bg-primary-hover"
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Xem bài</span>
                            </Link>
                            {sub.has_essay && (
                              <button
                                type="button"
                                onClick={() => setGradingSubmissionId(sub.id)}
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
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(sub)}
                              className="inline-flex items-center gap-1 rounded-lg border border-destructive/30 bg-card px-2.5 py-1.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive-soft"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Xóa</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}

      <EssayGradingModal
        submissionId={gradingSubmissionId}
        onClose={() => setGradingSubmissionId(null)}
        onSaved={() => {
          void loadAnalytics(range);
        }}
        onNavigateSubmission={(nextId) => setGradingSubmissionId(nextId)}
      />

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Xóa bài nộp của học sinh?"
        description={
          deleteTarget
            ? `Bạn có chắc muốn xóa bài nộp "${deleteTarget.exam_title}" (Lần #${deleteTarget.attempt_number}) của học sinh ${data?.student.full_name ?? ""}? Hành động này không thể hoàn tác.`
            : ""
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
