"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Download,
  Loader2,
  X,
} from "lucide-react";
import type { ExamStatsPayload } from "./types";
import { formatDateTimeVi, sanitizeFilename } from "./format";

interface ExamStatsModalProps {
  examId: string | null;
  onClose: () => void;
}

export function ExamStatsModal({ examId, onClose }: ExamStatsModalProps) {
  const [data, setData] = useState<ExamStatsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!examId) return;
    let active = true;
    setLoading(true);
    setError(null);
    setData(null);

    fetch(`/api/teacher/exams/${examId}/stats`)
      .then(async (res) => {
        const json = (await res.json()) as ExamStatsPayload & { error?: string };
        if (!res.ok) {
          throw new Error(json.error || "Không thể tải thống kê đề thi.");
        }
        if (active) setData(json);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Lỗi tải thống kê.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [examId]);

  if (!examId) return null;

  async function handleExportExcel() {
    if (!data) return;
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();

    const scoresSheet = XLSX.utils.aoa_to_sheet([
      [
        "STT",
        "Họ tên",
        "Tài khoản",
        "Lớp",
        "Lần làm",
        "Điểm tự động",
        "Điểm tự luận",
        "Tổng điểm",
        "Trạng thái",
        "Rời màn hình (lần)",
        "Tổng giây rời",
        "Nộp lúc",
      ],
      ...data.submissions.map((s, idx) => [
        idx + 1,
        s.student_name,
        s.username,
        s.class_name,
        s.attempt_number,
        s.auto_score,
        s.essay_score,
        s.total_score,
        s.status === "graded" ? "Đã chấm" : "Chờ chấm",
        s.tab_switch_count,
        s.total_away_seconds,
        formatDateTimeVi(s.submitted_at),
      ]),
    ]);
    XLSX.utils.book_append_sheet(wb, scoresSheet, "BangDiem");

    const topicsSheet = XLSX.utils.aoa_to_sheet([
      ["Mã bài", "Bài học (KNTT)", "Chương", "Số câu", "Tỉ lệ đạt (%)"],
      ...data.topics.map((t) => [
        t.topicCode,
        t.lessonTitle,
        t.chapterTitle,
        t.questionCount,
        t.accuracyPct,
      ]),
    ]);
    XLSX.utils.book_append_sheet(wb, topicsSheet, "PhanTichBaiHoc");

    XLSX.writeFile(
      wb,
      `thong_ke_${sanitizeFilename(data.exam.title)}.xlsx`,
    );
  }

  const maxBucketCount = data
    ? Math.max(1, ...data.buckets.map((b) => b.count))
    : 1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="exam-stats-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col rounded-xl border border-border bg-card shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="h-5 w-5 text-secondary" aria-hidden="true" />
            <div>
              <h2
                id="exam-stats-title"
                className="text-base font-semibold text-foreground"
              >
                Thống kê phổ điểm &amp; kiến thức yếu
              </h2>
              {data && (
                <p className="text-xs text-muted-foreground">
                  {data.exam.title} · Khối {data.exam.grade}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {data && (
              <button
                type="button"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-on-primary hover:bg-primary-hover"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Xuất Excel</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Đang tổng hợp dữ liệu...</span>
            </div>
          ) : error ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          ) : data ? (
            <>
              {/* KPI Summary Row */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  { label: "Lượt nộp", value: String(data.summary.totalSubmissions) },
                  { label: "Đã chấm", value: String(data.summary.gradedCount) },
                  {
                    label: "Điểm TB",
                    value:
                      data.summary.avgScore !== null
                        ? data.summary.avgScore.toFixed(2)
                        : "—",
                  },
                  {
                    label: "Trung vị",
                    value:
                      data.summary.medianScore !== null
                        ? data.summary.medianScore.toFixed(2)
                        : "—",
                  },
                  {
                    label: "Cao nhất",
                    value:
                      data.summary.maxScore !== null
                        ? data.summary.maxScore.toFixed(2)
                        : "—",
                  },
                  {
                    label: "Cảnh báo rời",
                    value: String(data.summary.proctoringWarningCount),
                    warn: data.summary.proctoringWarningCount > 0,
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg border border-border bg-background p-3 text-center"
                  >
                    <p className="text-[11px] font-medium text-muted-foreground">
                      {item.label}
                    </p>
                    <p
                      className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                        item.warn ? "text-destructive" : "text-primary"
                      }`}
                    >
                      {item.value}
                    </p>
                  </div>
                ))}
              </div>

              {/* Distribution + Difficulty Breakdown */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="rounded-xl border border-border bg-card p-4 lg:col-span-2">
                  <h3 className="mb-3 text-sm font-semibold text-foreground">
                    Phổ điểm bài đã chấm
                  </h3>
                  <div className="flex h-44 items-end gap-2 pt-4">
                    {data.buckets.map((b) => {
                      const pct = Math.round((b.count / maxBucketCount) * 100);
                      return (
                        <div
                          key={b.label}
                          className="flex flex-1 flex-col items-center gap-1"
                        >
                          <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                            {b.count}
                          </span>
                          <div className="flex h-28 w-full items-end rounded-md bg-muted/60">
                            <div
                              className="w-full rounded-md bg-secondary transition-all"
                              style={{
                                height: `${b.count > 0 ? Math.max(8, pct) : 0}%`,
                              }}
                            />
                          </div>
                          <span className="text-[11px] text-muted-foreground">
                            {b.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-card p-4">
                  <h3 className="mb-3 text-sm font-semibold text-foreground">
                    Theo 3 mức độ (B / H / V)
                  </h3>
                  <div className="space-y-3">
                    {data.difficulties.map((d) => (
                      <div key={d.difficulty} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-foreground">
                            {d.difficulty} — {d.label}{" "}
                            <span className="text-muted-foreground">
                              ({d.questionCount} câu)
                            </span>
                          </span>
                          <span className="font-mono font-semibold tabular-nums text-primary">
                            {d.accuracyPct}%
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className={`h-full rounded-full ${
                              d.accuracyPct >= 70
                                ? "bg-success"
                                : d.accuracyPct >= 45
                                  ? "bg-warning"
                                  : "bg-destructive"
                            }`}
                            style={{ width: `${Math.max(0, Math.min(100, d.accuracyPct))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Weak Topic Breakdown (79 KNTT Lessons) */}
              <div className="rounded-xl border border-border bg-card">
                <div className="border-b border-border px-4 py-3">
                  <h3 className="text-sm font-semibold text-foreground">
                    Phân tích đơn vị kiến thức yếu (79 bài KNTT)
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-muted text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">Mã bài</th>
                        <th className="px-4 py-2.5 font-semibold">Bài học</th>
                        <th className="px-3 py-2.5 text-center font-semibold">
                          Số câu
                        </th>
                        <th className="px-4 py-2.5 text-right font-semibold">
                          Tỉ lệ đạt
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {data.topics.map((t) => (
                        <tr key={t.topicCode}>
                          <td className="px-4 py-2.5 font-mono font-medium tabular-nums text-primary">
                            {t.topicCode === "UNCLASSIFIED" ? "—" : t.topicCode}
                          </td>
                          <td className="px-4 py-2.5">
                            <p className="font-medium text-foreground">
                              {t.lessonTitle}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {t.chapterTitle}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono tabular-nums text-foreground">
                            {t.questionCount}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 font-mono font-semibold tabular-nums ${
                                t.accuracyPct >= 70
                                  ? "bg-success-soft text-success"
                                  : t.accuracyPct >= 45
                                    ? "bg-warning-soft text-warning"
                                    : "bg-destructive-soft text-destructive"
                              }`}
                            >
                              {t.accuracyPct}%
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Proctoring Warnings Summary */}
              {data.proctoringWarnings.length > 0 && (
                <div className="rounded-xl border border-warning/30 bg-warning-soft/50 p-4">
                  <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-warning">
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    <span>
                      Cảnh báo rời màn hình ({data.proctoringWarnings.length} lượt)
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {data.proctoringWarnings.map((w) => (
                      <div
                        key={w.id}
                        className="flex items-center justify-between rounded-lg border border-border bg-card px-3 py-2 text-xs"
                      >
                        <div>
                          <p className="font-medium text-foreground">
                            {w.student_name}{" "}
                            <span className="text-muted-foreground">
                              ({w.class_name})
                            </span>
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {w.username} · Lần #{w.attempt_number}
                          </p>
                        </div>
                        <span className="rounded-full bg-destructive-soft px-2 py-0.5 font-mono font-semibold tabular-nums text-destructive">
                          {w.tab_switch_count}× · {w.total_away_seconds}s
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
