"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlignLeft,
  ArrowLeft,
  ArrowUpDown,
  Award,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileText,
  Loader2,
  PenSquare,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import type { ExamStatsPayload } from "./types";
import {
  compareVietnameseName,
  formatAnswerVisibilityBadge,
  formatDateTimeVi,
  formatDurationVi,
  formatProctoringBadge,
  formatTimeDateVi,
  formatTimeOnlyVi,
  sanitizeFilename,
} from "./format";
import { ScoreDistributionChart } from "./charts/ScoreDistributionChart";
import { WeakTopicsList } from "./charts/WeakTopicsList";
import { EssayGradingModal } from "./EssayGradingModal";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";
import { useToast } from "@/components/ui/ToastProvider";

type SortKey = "student_name" | "score_desc" | "score_asc" | "newest";

interface ExamDetailClientProps {
  examId: string;
}

function formatFixed(value: number | null | undefined, digits = 2): string {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toFixed(digits)
    : "—";
}

export function ExamDetailClient({ examId }: ExamDetailClientProps) {
  const { toast } = useToast();
  const [data, setData] = useState<ExamStatsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Live active sessions auto-refresh switch
  const [autoRefresh, setAutoRefresh] = useState(true);

  // Submissions table filters
  const [onlyPendingEssay, setOnlyPendingEssay] = useState(false);
  const [search, setSearch] = useState("");
  const [classFilter, setClassFilter] = useState("all");
  const [sortBy, setSortBy] = useState<SortKey>("student_name");

  // Modals
  const [gradingSubmissionId, setGradingSubmissionId] = useState<string | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    student_name: string;
    attempt_number: number;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadStats = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);

      try {
        const res = await fetch(`/api/teacher/exams/${examId}/stats`, {
          cache: "no-store",
        });
        const rawText = await res.text();
        let json: (ExamStatsPayload & { error?: string }) | null = null;
        try {
          json = JSON.parse(rawText) as ExamStatsPayload & { error?: string };
        } catch {
          json = null;
        }
        if (!res.ok) {
          throw new Error(
            json?.error ||
              `Không thể tải thống kê đề thi (HTTP ${res.status}).`,
          );
        }
        if (!json || !json.exam || !json.summary) {
          throw new Error("Dữ liệu thống kê đề thi trả về không hợp lệ.");
        }
        setData({
          ...json,
          buckets: Array.isArray(json.buckets) ? json.buckets : [],
          topWeakTopics: Array.isArray(json.topWeakTopics)
            ? json.topWeakTopics
            : [],
          activeSessions: Array.isArray(json.activeSessions)
            ? json.activeSessions
            : [],
          submissions: Array.isArray(json.submissions) ? json.submissions : [],
        });
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Lỗi tải dữ liệu đề thi.",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [examId],
  );

  const loadActiveSessions = useCallback(async () => {
    if (
      typeof document !== "undefined" &&
      document.visibilityState !== "visible"
    ) {
      return;
    }
    setRefreshing(true);
    try {
      const res = await fetch(
        `/api/teacher/exams/${examId}/stats?mode=active`,
        { cache: "no-store" },
      );
      if (!res.ok) return;
      const json = (await res.json()) as {
        activeSessions?: ExamStatsPayload["activeSessions"];
        serverNow?: string;
      };
      if (Array.isArray(json.activeSessions)) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                activeSessions: json.activeSessions!,
                serverNow: json.serverNow ?? prev.serverNow,
              }
            : prev,
        );
      }
    } catch {
      // Ignore transient polling errors
    } finally {
      setRefreshing(false);
    }
  }, [examId]);

  useEffect(() => {
    void loadStats(false);
  }, [loadStats]);

  // 30s lightweight auto-refresh for active ("Đang làm bài") sessions.
  // Automatically pauses when the browser tab is hidden and always clears interval on unmount.
  useEffect(() => {
    if (!autoRefresh) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadActiveSessions();
      }
    }, 30_000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void loadActiveSessions();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [autoRefresh, loadActiveSessions]);

  const classOptions = useMemo(() => {
    const subs = Array.isArray(data?.submissions) ? data.submissions : [];
    const map = new Map<string, number>();
    for (const sub of subs) {
      const name = sub.class_name || "Chưa phân lớp";
      map.set(name, (map.get(name) ?? 0) + 1);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0], "vi"));
  }, [data]);

  const filteredSubmissions = useMemo(() => {
    const subs = Array.isArray(data?.submissions) ? data.submissions : [];
    const q = search.trim().toLowerCase();

    const list = subs.filter((sub) => {
      if (onlyPendingEssay && sub.status !== "pending_essay") return false;
      if (classFilter !== "all" && (sub.class_name || "Chưa phân lớp") !== classFilter) {
        return false;
      }
      if (q) {
        const hitName = (sub.student_name ?? "").toLowerCase().includes(q);
        const hitClass = (sub.class_name ?? "").toLowerCase().includes(q);
        const hitUser = (sub.username ?? "").toLowerCase().includes(q);
        if (!hitName && !hitClass && !hitUser) return false;
      }
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === "score_desc") return (b.score10 ?? 0) - (a.score10 ?? 0);
      if (sortBy === "score_asc") return (a.score10 ?? 0) - (b.score10 ?? 0);
      if (sortBy === "newest") {
        return (
          new Date(b.submitted_at).getTime() -
          new Date(a.submitted_at).getTime()
        );
      }
      return compareVietnameseName(
        a.student_name ?? "Học sinh",
        b.student_name ?? "Học sinh",
      );
    });
    return sorted;
  }, [data, onlyPendingEssay, classFilter, search, sortBy]);

  async function handleExportExcel() {
    if (!data) return;
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();

    const scoresSheet = XLSX.utils.aoa_to_sheet([
      [
        "STT",
        "Họ và tên",
        "Tài khoản",
        "Lớp",
        "Lần làm",
        "Điểm TN",
        "Điểm TL",
        "Tổng điểm",
        "Quy thang 10",
        "Thời gian làm",
        "Trạng thái",
        "Rời tab (lần)",
        "Tổng giây rời",
        "Thời điểm nộp",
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
        s.score10,
        formatDurationVi(s.duration_seconds),
        s.status === "graded" ? "Đã chấm" : "Chờ chấm TL",
        s.tab_switch_count,
        s.total_away_seconds,
        formatDateTimeVi(s.submitted_at),
      ]),
    ]);
    XLSX.utils.book_append_sheet(wb, scoresSheet, "BangDiem");

    const weakSheet = XLSX.utils.aoa_to_sheet([
      [
        "Hạng",
        "Mã bài",
        "Tên bài học (KNTT)",
        "Chương",
        "Câu hỏi",
        "Lượt sai",
        "Tổng lượt",
        "Tỷ lệ sai (%)",
      ],
      ...data.topWeakTopics.map((t) => [
        t.rank,
        t.topicCode,
        t.lessonTitle,
        t.chapterTitle,
        t.questionNumbers.map((n) => `Câu ${n}`).join(", "),
        t.wrongCount,
        t.totalAttempts,
        t.wrongRatePct,
      ]),
    ]);
    XLSX.utils.book_append_sheet(wb, weakSheet, "Top5KienThucYeu");

    XLSX.writeFile(wb, `thong_ke_${sanitizeFilename(data.exam.title)}.xlsx`);
    toast.success("Đã xuất báo cáo thống kê Excel.");
  }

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
      await loadStats(true);
    } catch {
      setError("Lỗi mạng khi xóa bài nộp.");
    } finally {
      setDeleting(false);
    }
  }

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-xl border border-border bg-card py-24 text-sm text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
        <span>Đang tải thống kê đề thi thử...</span>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <Link
          href="/teacher/exams"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-secondary hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Quay lại danh sách đề</span>
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-3 text-sm text-destructive">
          <span>{error || "Không thể tải thống kê đề thi."}</span>
          <button
            type="button"
            onClick={() => void loadStats(false)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/40 bg-card px-3 py-1.5 text-xs font-semibold text-destructive hover:bg-destructive/10"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Thử lại</span>
          </button>
        </div>
      </div>
    );
  }

  const { exam, summary } = data;
  const buckets = Array.isArray(data.buckets) ? data.buckets : [];
  const topWeakTopics = Array.isArray(data.topWeakTopics)
    ? data.topWeakTopics
    : [];
  const activeSessions = Array.isArray(data.activeSessions)
    ? data.activeSessions
    : [];
  const qc = exam.question_counts ?? {
    total: 0,
    mcq: 0,
    true_false: 0,
    short_answer: 0,
    essay: 0,
    totalPoints: 10,
  };
  const proctoringBadge = formatProctoringBadge(
    exam.enable_proctoring,
    exam.max_tab_switches,
  );
  const visibilityBadge = formatAnswerVisibilityBadge(
    exam.answer_visibility_mode,
    exam.answer_visibility_after_attempts,
  );
  const statusLabel =
    exam.status === "published"
      ? "Đang mở"
      : exam.status === "closed"
        ? "Đã đóng"
        : "Nháp";
  const statusClass =
    exam.status === "published"
      ? "bg-success-soft text-success"
      : exam.status === "closed"
        ? "bg-muted text-muted-foreground"
        : "bg-warning-soft text-warning";

  return (
    <div className="space-y-6">
      {/* Header Card (NON-STICKY) */}
      <section className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/teacher/exams"
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-medium text-secondary transition-colors hover:bg-muted"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Quay lại danh sách đề</span>
              </Link>
              <span className="rounded-md bg-muted px-2.5 py-1 text-xs font-semibold text-primary">
                Khối {exam.grade}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${statusClass}`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    exam.status === "published"
                      ? "bg-success"
                      : exam.status === "closed"
                        ? "bg-muted-foreground"
                        : "bg-warning"
                  }`}
                  aria-hidden="true"
                />
                {statusLabel}
              </span>
            </div>

            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              {exam.title}
            </h1>

            <p className="font-mono text-xs tabular-nums text-muted-foreground">
              {qc.total} câu (P1: {qc.mcq} • P2: {qc.true_false} • P3:{" "}
              {qc.short_answer} • P4: {qc.essay}) • {exam.duration_minutes} phút •
              Thang 10đ
            </p>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <span className="inline-flex rounded-md bg-muted px-2.5 py-1 text-xs font-medium text-foreground">
                {exam.max_attempts
                  ? `Tối đa ${exam.max_attempts} lượt`
                  : "Không giới hạn lượt"}
              </span>
              {proctoringBadge && (
                <span className="inline-flex items-center gap-1 rounded-md bg-warning-soft px-2.5 py-1 text-xs font-medium text-warning">
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{proctoringBadge}</span>
                </span>
              )}
              <span className="inline-flex items-center gap-1 rounded-md bg-secondary-soft px-2.5 py-1 text-xs font-medium text-secondary">
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{visibilityBadge}</span>
              </span>
            </div>
          </div>

          {/* 3 Header Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={data.submissions.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Xuất Excel</span>
            </button>
            <button
              type="button"
              onClick={() => void loadStats(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Làm mới thống kê</span>
            </button>
            <Link
              href={`/teacher/exams/${exam.id}/edit`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-medium text-on-primary transition-colors hover:bg-primary-hover"
            >
              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sửa đề thi này</span>
            </Link>
          </div>
        </div>
      </section>

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* 5 KPI Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              Số bài đã nộp
            </p>
            <span className="rounded-lg bg-muted p-1.5 text-primary">
              <FileText className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2.5 font-mono text-2xl font-bold tabular-nums text-foreground">
            {summary.totalSubmissions}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {summary.uniqueStudents} học sinh tham gia
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              Điểm TB (Hệ 10)
            </p>
            <span className="rounded-lg bg-secondary-soft p-1.5 text-secondary">
              <Award className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2.5 font-mono text-2xl font-bold tabular-nums text-secondary">
            {formatFixed(summary.avgScore)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Quy đổi theo thang 10
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              Cao nhất / Thấp nhất
            </p>
            <span className="rounded-lg bg-muted p-1.5 text-primary">
              <ArrowUpDown className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2.5 font-mono text-2xl font-bold tabular-nums">
            {summary.maxScore !== null && summary.minScore !== null ? (
              <>
                <span className="text-success">
                  {formatFixed(summary.maxScore)}
                </span>
                <span className="mx-1 text-muted-foreground">/</span>
                <span className="text-destructive">
                  {formatFixed(summary.minScore)}
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Biên độ điểm lớp
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              Trung vị (Median)
            </p>
            <span className="rounded-lg bg-muted p-1.5 text-primary">
              <AlignLeft className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2.5 font-mono text-2xl font-bold tabular-nums text-primary">
            {formatFixed(summary.medianScore)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Mốc phân vị 50% bài nộp
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 sm:col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              Tỷ lệ đạt &amp; giỏi
            </p>
            <span className="rounded-lg bg-success-soft p-1.5 text-success">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-2.5 flex items-baseline gap-1.5">
            <p className="font-mono text-2xl font-bold tabular-nums text-success">
              {summary.totalSubmissions > 0
                ? `${formatFixed(summary.passRatePct, 1)}%`
                : "—"}
            </p>
            <span className="text-xs text-muted-foreground">(≥ 5,0đ)</span>
          </div>
          <p className="mt-1 font-mono text-[11px] tabular-nums text-muted-foreground">
            Từ 8,0đ trở lên:{" "}
            <strong className="text-foreground">
              {formatFixed(summary.goodRatePct, 1)}%
            </strong>{" "}
            ({summary.goodCount} bài)
          </p>
        </div>
      </section>

      {/* 2-Column Section: Score Distribution & Top 5 Weak Topics */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="mb-3">
            <h2 className="text-[17px] font-semibold text-primary">
              Phổ điểm bài thi (Thang 10)
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Phân bố số lượng và tỷ lệ học sinh theo từng ngưỡng điểm
            </p>
          </div>
          <ScoreDistributionChart
            buckets={buckets}
            totalSubmissions={summary.totalSubmissions}
          />
        </div>

        <div className="rounded-xl border border-border bg-card p-5">
          <div className="mb-4">
            <h2 className="text-[17px] font-semibold text-primary">
              Top 5 kiến thức hay sai nhất
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Tổng hợp từ các câu làm sai trong đề (gắn mã ID6 để gom theo bài
              học)
            </p>
          </div>
          <WeakTopicsList
            topics={topWeakTopics}
            showQuestionNumbers
            emptyText="Chưa ghi nhận câu làm sai nào đã gắn mã ID6 trong đề này."
          />
        </div>
      </section>

      {/* Live Active Sessions Card: Đang làm bài (X HS) */}
      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
              {activeSessions.length > 0 && (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-75" />
              )}
              <span
                className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
                  activeSessions.length > 0 ? "bg-success" : "bg-muted-foreground"
                }`}
              />
            </span>
            <h2 className="text-base font-semibold text-primary">
              Đang làm bài{" "}
              <span className="font-mono tabular-nums">
                ({activeSessions.length} HS)
              </span>
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={autoRefresh}
              onClick={() => setAutoRefresh((prev) => !prev)}
              className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
            >
              <span
                className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                  autoRefresh ? "bg-success" : "bg-border"
                }`}
                aria-hidden="true"
              >
                <span
                  className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                    autoRefresh ? "translate-x-3.5" : "translate-x-0.5"
                  }`}
                />
              </span>
              <span>Tự động cập nhật (30s)</span>
            </button>

            <button
              type="button"
              onClick={() => void loadStats(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Làm mới</span>
            </button>
          </div>
        </div>

        {activeSessions.length === 0 ? (
          <div className="flex items-center justify-center gap-2 px-5 py-7 text-sm text-muted-foreground">
            <Activity className="h-4 w-4" aria-hidden="true" />
            <span>Hiện chưa có học sinh nào đang làm đề này</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
            {activeSessions.map((sess) => (
              <div
                key={sess.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <Link
                    href={`/teacher/students/${sess.student_id}`}
                    className="block truncate text-sm font-semibold text-foreground hover:text-secondary hover:underline"
                  >
                    {sess.student_name}
                  </Link>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                    <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-primary">
                      {sess.class_name}
                    </span>
                    <span className="font-mono tabular-nums">
                      Bắt đầu: {formatTimeOnlyVi(sess.started_at)}
                    </span>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-mono text-xs font-bold tabular-nums text-success">
                    Còn {formatDurationVi(sess.remaining_seconds)}
                  </p>
                  {sess.tab_switch_count > 0 && (
                    <span className="mt-0.5 inline-flex rounded bg-warning-soft px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-warning">
                      Rời tab: {sess.tab_switch_count}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Submissions Table Card */}
      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-primary">
              Danh sách học sinh đã làm bài
            </h2>
            <span className="rounded-full bg-muted px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
              {filteredSubmissions.length} bài
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={onlyPendingEssay}
              onClick={() => setOnlyPendingEssay((prev) => !prev)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                onlyPendingEssay
                  ? "border-warning bg-warning text-white"
                  : "border-warning/40 bg-warning-soft text-warning hover:opacity-90"
              }`}
            >
              Chờ chấm TL ({summary.pendingCount})
            </button>

            <div className="relative min-w-[200px]">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm tên học sinh, lớp..."
                className="w-full rounded-lg border border-border bg-background py-1.5 pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground"
              />
            </div>

            <select
              aria-label="Lọc theo lớp"
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground"
            >
              <option value="all">
                Tất cả các lớp ({data.submissions.length})
              </option>
              {classOptions.map(([name, count]) => (
                <option key={name} value={name}>
                  {name} ({count})
                </option>
              ))}
            </select>

            <select
              aria-label="Sắp xếp danh sách"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground"
            >
              <option value="student_name">Sắp xếp: STT học sinh</option>
              <option value="score_desc">Sắp xếp: Điểm cao → thấp</option>
              <option value="score_asc">Sắp xếp: Điểm thấp → cao</option>
              <option value="newest">Sắp xếp: Mới nộp nhất</option>
            </select>
          </div>
        </div>

        {filteredSubmissions.length === 0 ? (
          <div className="p-10 text-center text-sm text-muted-foreground">
            Chưa có bài nộp nào khớp bộ lọc hiện tại.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  <th className="w-14 px-4 py-3 text-center font-semibold uppercase">
                    STT
                  </th>
                  <th className="px-4 py-3 font-semibold uppercase">
                    Họ và tên
                  </th>
                  <th className="px-4 py-3 text-center font-semibold uppercase">
                    Lớp
                  </th>
                  <th className="px-4 py-3 text-center font-semibold uppercase">
                    Điểm
                  </th>
                  <th className="px-4 py-3 text-right font-semibold uppercase">
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredSubmissions.map((sub, idx) => (
                  <tr key={sub.id} className="hover:bg-background/70">
                    <td className="px-4 py-3 text-center font-mono text-xs tabular-nums text-muted-foreground">
                      {idx + 1}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/teacher/students/${sub.student_id}`}
                          className="font-semibold text-foreground hover:text-secondary hover:underline"
                        >
                          {sub.student_name}
                        </Link>
                        {sub.tab_switch_count > 0 && (
                          <span className="inline-flex rounded-md bg-warning-soft px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-warning">
                            Rời tab: {sub.tab_switch_count} lần
                          </span>
                        )}
                        {sub.status === "pending_essay" && (
                          <span className="inline-flex rounded-md border border-warning/30 bg-warning-soft px-2 py-0.5 text-[11px] font-medium text-warning">
                            Chờ chấm TL
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className="inline-flex rounded-md bg-muted px-2.5 py-0.5 font-mono text-xs font-semibold text-primary">
                        {sub.class_name}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <div className="flex flex-col items-center gap-0.5">
                        <span className="inline-flex rounded-md border border-secondary/30 bg-secondary-soft px-2.5 py-0.5 font-mono text-xs font-bold tabular-nums text-secondary">
                          {formatFixed(sub.score10)} / 10
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-foreground">
                          TN: {formatFixed(sub.auto_score)} • TL:{" "}
                          {formatFixed(sub.essay_score)}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                          {formatDurationVi(sub.duration_seconds)} •{" "}
                          {formatTimeDateVi(sub.submitted_at)}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <Link
                          href={`/teacher/submissions/${sub.id}?from=exam`}
                          className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-on-primary transition-colors hover:bg-primary-hover"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Xem bài</span>
                        </Link>
                        {qc.essay > 0 && (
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
                          onClick={() =>
                            setDeleteTarget({
                              id: sub.id,
                              student_name: sub.student_name,
                              attempt_number: sub.attempt_number,
                            })
                          }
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

      <EssayGradingModal
        submissionId={gradingSubmissionId}
        onClose={() => setGradingSubmissionId(null)}
        onSaved={() => {
          void loadStats(true);
        }}
        onNavigateSubmission={(nextId) => setGradingSubmissionId(nextId)}
      />

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Xóa bài nộp?"
        description={
          deleteTarget
            ? `Bạn có chắc muốn xóa bài nộp của học sinh "${deleteTarget.student_name}" (Lần #${deleteTarget.attempt_number})? Hành động này không thể hoàn tác.`
            : ""
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
