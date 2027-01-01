"use client";

import { useState } from "react";
import Link from "next/link";
import {
  BarChart3,
  CalendarClock,
  ClipboardCheck,
  Edit3,
  Eye,
  FileCheck2,
  Loader2,
  Lock,
  LockOpen,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import type { AnswerVisibilityMode } from "@/types/database";
import type { ExamSummary, PaginationMeta } from "./types";
import {
  formatAnswerVisibilityBadge,
  formatDateTimeVi,
  formatProctoringBadge,
  fromDatetimeLocalValue,
  toDatetimeLocalValue,
} from "./format";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";
import { ExamPolicyFields } from "./ExamPolicyFields";
import { PaginationBar } from "./PaginationBar";
import { useToast } from "@/components/ui/ToastProvider";
import { useModalBehavior } from "@/components/ui/useModalBehavior";

interface PublishedExamsTabProps {
  exams: ExamSummary[];
  loading: boolean;
  pagination: PaginationMeta;
  gradeFilter: string;
  statusFilter: string;
  searchQuery: string;
  onGradeFilterChange: (value: string) => void;
  onStatusFilterChange: (value: string) => void;
  onSearchQueryChange: (value: string) => void;
  onResetFilters: () => void;
  onPageChange: (nextPage: number) => void;
  onExamUpdated: (examId: string, patch: Partial<ExamSummary>) => void;
  onExamDeleted: (examId: string) => void;
  onOpenSubmissions: (examId: string) => void;
}

export function PublishedExamsTab({
  exams,
  loading,
  pagination,
  gradeFilter,
  statusFilter,
  searchQuery,
  onGradeFilterChange,
  onStatusFilterChange,
  onSearchQueryChange,
  onResetFilters,
  onPageChange,
  onExamUpdated,
  onExamDeleted,
  onOpenSubmissions,
}: PublishedExamsTabProps) {
  const { toast } = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ExamSummary | null>(null);

  // Schedule modal state
  const [scheduleExam, setScheduleExam] = useState<ExamSummary | null>(null);
  const [openAt, setOpenAt] = useState("");
  const [closeAt, setCloseAt] = useState("");
  const [maxAttempts, setMaxAttempts] = useState("");
  const [enableProctoring, setEnableProctoring] = useState(false);
  const [maxTabSwitches, setMaxTabSwitches] = useState("");
  const [answerVisibilityMode, setAnswerVisibilityMode] =
    useState<AnswerVisibilityMode>("after_close");
  const [answerVisibilityAfterAttempts, setAnswerVisibilityAfterAttempts] =
    useState("2");
  const [durationMinutes, setDurationMinutes] = useState("90");
  const [savingSchedule, setSavingSchedule] = useState(false);

  useModalBehavior(
    Boolean(scheduleExam),
    () => setScheduleExam(null),
    savingSchedule,
  );

  function openScheduleModal(exam: ExamSummary) {
    setScheduleExam(exam);
    setOpenAt(toDatetimeLocalValue(exam.open_at));
    setCloseAt(toDatetimeLocalValue(exam.close_at));
    setMaxAttempts(exam.max_attempts ? String(exam.max_attempts) : "");
    setEnableProctoring(exam.enable_proctoring);
    setMaxTabSwitches(
      exam.max_tab_switches && exam.max_tab_switches > 0
        ? String(exam.max_tab_switches)
        : "",
    );
    setAnswerVisibilityMode(
      exam.answer_visibility_mode === "after_submit" ||
        exam.answer_visibility_mode === "after_n_attempts"
        ? exam.answer_visibility_mode
        : "after_close",
    );
    setAnswerVisibilityAfterAttempts(
      exam.answer_visibility_after_attempts &&
        exam.answer_visibility_after_attempts >= 1
        ? String(exam.answer_visibility_after_attempts)
        : "2",
    );
    setDurationMinutes(String(exam.duration_minutes));
    setError(null);
  }

  async function handleSaveSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (!scheduleExam) return;
    if (answerVisibilityMode === "after_n_attempts") {
      const parsedN = Number(answerVisibilityAfterAttempts);
      if (!Number.isInteger(parsedN) || parsedN < 1) {
        setError(
          "Vui lòng nhập số lượt làm bài tối thiểu (số nguyên ≥ 1) khi chọn mở đáp án sau n lượt.",
        );
        return;
      }
    }
    setSavingSchedule(true);
    setError(null);
    const nextMaxTab =
      enableProctoring && maxTabSwitches.trim()
        ? Number(maxTabSwitches)
        : null;
    const nextAfterAttempts =
      answerVisibilityMode === "after_n_attempts"
        ? Number(answerVisibilityAfterAttempts)
        : null;
    try {
      const res = await fetch(`/api/teacher/exams/${scheduleExam.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          open_at: fromDatetimeLocalValue(openAt),
          close_at: fromDatetimeLocalValue(closeAt),
          max_attempts: maxAttempts.trim() ? Number(maxAttempts) : null,
          enable_proctoring: enableProctoring,
          max_tab_switches: nextMaxTab,
          answer_visibility_mode: answerVisibilityMode,
          answer_visibility_after_attempts: nextAfterAttempts,
          duration_minutes: Number(durationMinutes) || 90,
        }),
      });
      const data = (await res.json()) as {
        exam?: Partial<ExamSummary>;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Không thể cập nhật cấu hình đề.");
        return;
      }
      onExamUpdated(
        scheduleExam.id,
        data.exam ?? {
          open_at: fromDatetimeLocalValue(openAt),
          close_at: fromDatetimeLocalValue(closeAt),
          max_attempts: maxAttempts.trim() ? Number(maxAttempts) : null,
          enable_proctoring: enableProctoring,
          max_tab_switches: nextMaxTab,
          answer_visibility_mode: answerVisibilityMode,
          answer_visibility_after_attempts: nextAfterAttempts,
          duration_minutes: Number(durationMinutes) || 90,
        },
      );
      setScheduleExam(null);
      toast.success("Đã lưu cấu hình đề thi.");
    } catch {
      setError("Lỗi mạng khi lưu cấu hình.");
      toast.error("Lỗi mạng khi lưu cấu hình.");
    } finally {
      setSavingSchedule(false);
    }
  }

  async function handleToggleStatus(exam: ExamSummary) {
    const nextStatus = exam.status === "published" ? "closed" : "published";
    setBusyId(exam.id);
    setError(null);
    try {
      const res = await fetch(`/api/teacher/exams/${exam.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = (await res.json()) as {
        exam?: Partial<ExamSummary>;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Không thể thay đổi trạng thái đề.");
        return;
      }
      onExamUpdated(exam.id, data.exam ?? { status: nextStatus });
      toast.success(
        nextStatus === "closed"
          ? `Đã đóng đề "${exam.title}".`
          : `Đã mở lại đề "${exam.title}".`,
      );
    } finally {
      setBusyId(null);
    }
  }

  function handleDelete(exam: ExamSummary) {
    setDeleteTarget(exam);
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    const exam = deleteTarget;
    setBusyId(exam.id);
    setError(null);
    try {
      const res = await fetch(`/api/teacher/exams/${exam.id}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        const msg = data.error || "Không thể xóa đề.";
        setError(msg);
        toast.error(msg);
        return;
      }
      onExamDeleted(exam.id);
      setDeleteTarget(null);
      toast.success(`Đã xóa đề "${exam.title}".`);
    } finally {
      setBusyId(null);
    }
  }

  const hasActiveFilter =
    gradeFilter !== "all" ||
    statusFilter !== "all" ||
    searchQuery.trim().length > 0;

  return (
    <div className="space-y-4">
      {/* Compact filter bar (non-sticky) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-card p-3.5">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Tìm theo tên đề thi"
              placeholder="Tìm theo tên đề thi..."
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              className="w-full rounded-lg border border-border bg-background py-2 pr-8 pl-9 text-sm text-foreground placeholder:text-muted-foreground"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Xóa từ khóa"
                onClick={() => onSearchQueryChange("")}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <select
            aria-label="Lọc theo khối"
            value={gradeFilter}
            onChange={(e) => onGradeFilterChange(e.target.value)}
            className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="all">Tất cả khối</option>
            <option value="10">Khối 10</option>
            <option value="11">Khối 11</option>
            <option value="12">Khối 12</option>
          </select>

          <select
            aria-label="Lọc theo trạng thái đề"
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value)}
            className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="all">Mọi trạng thái</option>
            <option value="published">Đang mở</option>
            <option value="closed">Đã đóng</option>
          </select>

          {hasActiveFilter && (
            <button
              type="button"
              onClick={onResetFilters}
              className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              Xóa bộ lọc
            </button>
          )}
        </div>

        {loading && exams.length > 0 && (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <span>Đang cập nhật...</span>
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      )}

      {loading && exams.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-border bg-card py-14 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Đang tải đề thi thử...</span>
        </div>
      ) : exams.length === 0 ? (
        <section className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
          <FileCheck2
            className="mx-auto mb-3 h-8 w-8 text-muted-foreground"
            aria-hidden="true"
          />
          <p className="text-sm font-semibold text-foreground">
            {hasActiveFilter
              ? "Không tìm thấy đề thi nào khớp bộ lọc"
              : "Chưa có đề thi nào được xuất bản"}
          </p>
          {hasActiveFilter && (
            <button
              type="button"
              onClick={onResetFilters}
              className="mt-3 rounded-lg border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
            >
              Xóa bộ lọc
            </button>
          )}
        </section>
      ) : (
        <>
          {/* 2-Column Published Exam Card Grid */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {exams.map((exam) => {
          const isOpen = exam.status === "published";
          return (
            <article
              key={exam.id}
              className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-5 transition-colors hover:border-secondary/60"
            >
              {/* Top: Info + Prominent Right-Side LƯỢT NỘP Box */}
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        isOpen
                          ? "bg-success-soft text-success"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {isOpen ? "Đang mở" : "Đã đóng"}
                    </span>
                    <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                      Khối {exam.grade}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {exam.duration_minutes} phút
                    </span>
                    {exam.enable_proctoring && (
                      <span
                        className="inline-flex items-center gap-1 rounded-md bg-warning-soft px-2 py-0.5 text-[11px] font-medium text-warning"
                        title="Bật giám sát rời màn hình"
                      >
                        <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {formatProctoringBadge(
                            exam.enable_proctoring,
                            exam.max_tab_switches,
                          )}
                        </span>
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 rounded-md bg-secondary-soft px-2 py-0.5 text-[11px] font-medium text-secondary">
                      <Eye className="h-3 w-3" aria-hidden="true" />
                      <span>
                        {formatAnswerVisibilityBadge(
                          exam.answer_visibility_mode,
                          exam.answer_visibility_after_attempts,
                        )}
                      </span>
                    </span>
                  </div>

                  <h3 className="line-clamp-2 text-base font-semibold leading-snug text-foreground">
                    <Link
                      href={`/teacher/exams/${exam.id}`}
                      className="transition-colors hover:text-secondary hover:underline"
                    >
                      {exam.title}
                    </Link>
                  </h3>

                  <div className="space-y-0.5 text-xs text-muted-foreground">
                    <p>
                      Mở: {exam.open_at ? formatDateTimeVi(exam.open_at) : "Mở ngay"}
                      {" · "}Đóng:{" "}
                      {exam.close_at ? formatDateTimeVi(exam.close_at) : "Không giới hạn"}
                    </p>
                    <p>
                      Lượt làm:{" "}
                      <span className="font-mono tabular-nums text-foreground">
                        {exam.max_attempts ? `${exam.max_attempts} lượt` : "Không giới hạn"}
                      </span>
                      {" · "}
                      <span className="font-mono tabular-nums">
                        {exam.question_counts.total} câu
                      </span>
                      {exam.submission_counts.pending_essay > 0 && (
                        <>
                          {" · "}
                          <span className="font-medium text-warning">
                            {exam.submission_counts.pending_essay} chờ chấm
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                </div>

                {/* Right-side LƯỢT NỘP metric box */}
                <Link
                  href={`/teacher/exams/${exam.id}`}
                  className="flex w-24 shrink-0 flex-col items-center justify-center rounded-xl border border-border bg-background px-2 py-3 text-center transition-colors hover:border-secondary hover:bg-primary-soft/60"
                >
                  <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                    Lượt nộp
                  </span>
                  <span className="mt-0.5 font-mono text-2xl font-bold tabular-nums text-primary">
                    {exam.submission_counts.total}
                  </span>
                  {exam.submission_counts.avg_score !== null && (
                    <span className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                      TB {exam.submission_counts.avg_score}
                    </span>
                  )}
                </Link>
              </div>

              {/* Compact 1-row action buttons */}
              <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => onOpenSubmissions(exam.id)}
                  className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1.5 text-xs font-medium text-on-primary transition-colors hover:bg-primary-hover"
                >
                  <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Bài nộp</span>
                </button>
                <Link
                  href={`/teacher/exams/${exam.id}`}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
                >
                  <BarChart3 className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
                  <span>Thống kê / Theo dõi</span>
                </Link>
                <button
                  type="button"
                  onClick={() => openScheduleModal(exam)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
                >
                  <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Lịch &amp; Lượt</span>
                </button>
                <button
                  type="button"
                  disabled={busyId === exam.id}
                  onClick={() => handleToggleStatus(exam)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-60"
                >
                  {isOpen ? (
                    <>
                      <Lock className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
                      <span>Đóng</span>
                    </>
                  ) : (
                    <>
                      <LockOpen className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                      <span>Mở</span>
                    </>
                  )}
                </button>
                <Link
                  href={`/teacher/exams/${exam.id}/edit`}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
                >
                  <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sửa đề</span>
                </Link>
                <button
                  type="button"
                  disabled={busyId === exam.id}
                  onClick={() => handleDelete(exam)}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-destructive hover:bg-destructive-soft disabled:opacity-60"
                  aria-label={`Xóa ${exam.title}`}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Xóa</span>
                </button>
              </div>
            </article>
          );
        })}
          </section>

          <PaginationBar
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={pagination.total}
            totalPages={pagination.totalPages}
            itemLabel="đề thi"
            loading={loading}
            onPageChange={onPageChange}
          />
        </>
      )}

      {/* Quick Modal: Schedule & Attempts */}
      {scheduleExam && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !savingSchedule && setScheduleExam(null)}
        >
          <form
            onSubmit={handleSaveSchedule}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg"
          >
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="text-base font-semibold text-foreground">
                Cấu hình đề thi &amp; Lịch mở/đóng
              </h2>
              <button
                type="button"
                onClick={() => setScheduleExam(null)}
                aria-label="Đóng"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <p className="text-sm font-semibold text-foreground">
                {scheduleExam.title}
              </p>
              {error && (
                <div className="rounded-lg border border-destructive/30 bg-destructive-soft px-3.5 py-2 text-xs text-destructive">
                  {error}
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-foreground">
                    Thời gian làm (phút)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={360}
                    required
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(e.target.value)}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm tabular-nums text-foreground"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-foreground">
                    Số lượt tối đa
                  </label>
                  <input
                    type="number"
                    min={1}
                    placeholder="Không giới hạn"
                    value={maxAttempts}
                    onChange={(e) => setMaxAttempts(e.target.value)}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm tabular-nums text-foreground"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-foreground">
                    Mở đề lúc
                  </label>
                  <input
                    type="datetime-local"
                    value={openAt}
                    onChange={(e) => setOpenAt(e.target.value)}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-foreground">
                    Đóng đề lúc
                  </label>
                  <input
                    type="datetime-local"
                    value={closeAt}
                    onChange={(e) => setCloseAt(e.target.value)}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                  />
                </div>
              </div>

              <ExamPolicyFields
                enableProctoring={enableProctoring}
                maxTabSwitches={maxTabSwitches}
                answerVisibilityMode={answerVisibilityMode}
                answerVisibilityAfterAttempts={answerVisibilityAfterAttempts}
                onEnableProctoringChange={setEnableProctoring}
                onMaxTabSwitchesChange={setMaxTabSwitches}
                onAnswerVisibilityModeChange={setAnswerVisibilityMode}
                onAnswerVisibilityAfterAttemptsChange={
                  setAnswerVisibilityAfterAttempts
                }
              />
            </div>
            <div className="flex justify-end gap-2 border-t border-border px-5 py-3.5">
              <button
                type="button"
                onClick={() => setScheduleExam(null)}
                className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingSchedule}
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-on-primary hover:bg-primary-hover disabled:opacity-60"
              >
                {savingSchedule && (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                )}
                <span>Lưu cập nhật</span>
              </button>
            </div>
          </form>
        </div>
      )}
      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Xóa đề thi thử?"
        description={
          deleteTarget
            ? `Xóa vĩnh viễn đề "${deleteTarget.title}" cùng toàn bộ ${deleteTarget.submission_counts.total} bài nộp? Hành động này không thể hoàn tác.`
            : ""
        }
        confirmLabel="Xóa đề thi"
        loading={Boolean(deleteTarget && busyId === deleteTarget.id)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
