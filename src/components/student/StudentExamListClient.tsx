"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Eye,
  FileEdit,
  FileText,
  Lock,
  Play,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import { formatDateTimeVi } from "./imageUtils";
import { getDraftStorageKey, type ExamDraftPayload } from "./types";

export type StudentExamAvailability =
  | "upcoming"
  | "open"
  | "closed"
  | "exhausted";

export interface StudentExamSubmissionItem {
  id: string;
  attempt_number: number;
  status: string;
  auto_score: number;
  essay_score: number;
  total_score: number;
  submitted_at: string;
}

export interface StudentExamListItem {
  id: string;
  title: string;
  grade: number;
  duration_minutes: number;
  open_at: string | null;
  close_at: string | null;
  max_attempts: number | null;
  enable_proctoring: boolean;
  published_at: string | null;
  availability: StudentExamAvailability;
  submissions: StudentExamSubmissionItem[];
}

type ExamFilterKey = "all" | "open" | "submitted" | "closed";

interface StudentExamListClientProps {
  userId: string | null;
  exams: StudentExamListItem[];
}

function AvailabilityBadge({ state }: { state: StudentExamAvailability }) {
  switch (state) {
    case "open":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          Đang mở
        </span>
      );
    case "upcoming":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2.5 py-0.5 text-xs font-semibold text-warning">
          <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
          Chưa đến giờ mở
        </span>
      );
    case "closed":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          Đã đóng đề
        </span>
      );
    case "exhausted":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-destructive-soft px-2.5 py-0.5 text-xs font-semibold text-destructive">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          Đã hết lượt
        </span>
      );
  }
}

export function StudentExamListClient({
  userId,
  exams,
}: StudentExamListClientProps) {
  const [filter, setFilter] = useState<ExamFilterKey>("all");
  const [draftExamIds, setDraftExamIds] = useState<Set<string>>(() => new Set());

  // Check localStorage drafts strictly on client after mount to avoid hydration mismatches
  useEffect(() => {
    if (!userId || exams.length === 0) return;
    const found = new Set<string>();
    for (const exam of exams) {
      if (exam.availability !== "open") continue;
      try {
        const raw = window.localStorage.getItem(
          getDraftStorageKey(exam.id, userId),
        );
        if (!raw) continue;
        const parsed = JSON.parse(raw) as Partial<ExamDraftPayload>;
        const hasAnswers =
          parsed.answers &&
          typeof parsed.answers === "object" &&
          Object.keys(parsed.answers).length > 0;
        const hasEssay =
          parsed.essayImages &&
          typeof parsed.essayImages === "object" &&
          Object.values(parsed.essayImages).some(
            (arr) => Array.isArray(arr) && arr.length > 0,
          );
        if (hasAnswers || hasEssay) {
          found.add(exam.id);
        }
      } catch {
        // Ignore storage errors
      }
    }
    setDraftExamIds(found);
  }, [userId, exams]);

  const counts = useMemo(() => {
    const open = exams.filter((e) => e.availability === "open").length;
    const submitted = exams.filter((e) => e.submissions.length > 0).length;
    const closed = exams.filter(
      (e) => e.availability === "closed" || e.availability === "exhausted",
    ).length;
    return { all: exams.length, open, submitted, closed };
  }, [exams]);

  const sortedAndFiltered = useMemo(() => {
    const priorityRank = (exam: StudentExamListItem) => {
      if (exam.availability === "open") {
        return draftExamIds.has(exam.id) ? 0 : 1;
      }
      if (exam.availability === "upcoming") return 2;
      if (exam.availability === "exhausted") return 3;
      return 4;
    };

    const sorted = [...exams].sort((a, b) => {
      const pDiff = priorityRank(a) - priorityRank(b);
      if (pDiff !== 0) return pDiff;
      const tA = a.published_at ? Date.parse(a.published_at) : 0;
      const tB = b.published_at ? Date.parse(b.published_at) : 0;
      return tB - tA;
    });

    if (filter === "open") {
      return sorted.filter((e) => e.availability === "open");
    }
    if (filter === "submitted") {
      return sorted.filter((e) => e.submissions.length > 0);
    }
    if (filter === "closed") {
      return sorted.filter(
        (e) => e.availability === "closed" || e.availability === "exhausted",
      );
    }
    return sorted;
  }, [exams, filter, draftExamIds]);

  if (exams.length === 0) {
    return (
      <section className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
        <FileText
          className="mx-auto mb-3 h-8 w-8 text-muted-foreground"
          aria-hidden="true"
        />
        <p className="text-sm font-semibold text-foreground">
          Hiện chưa có đề thi thử nào được xuất bản
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Khi giáo viên xuất bản đề thi cho khối lớp của bạn, đề sẽ xuất hiện
          tại đây.
        </p>
      </section>
    );
  }

  const filterTabs: Array<{ key: ExamFilterKey; label: string; count: number }> = [
    { key: "all", label: "Tất cả", count: counts.all },
    { key: "open", label: "Đang mở", count: counts.open },
    { key: "submitted", label: "Đã nộp", count: counts.submitted },
    { key: "closed", label: "Đã đóng", count: counts.closed },
  ];

  return (
    <div className="space-y-4">
      <div
        className="flex flex-wrap items-center gap-2"
        role="tablist"
        aria-label="Lọc danh sách đề thi"
      >
        {filterTabs.map((tab) => {
          const active = filter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilter(tab.key)}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                active
                  ? "border-primary bg-primary text-on-primary"
                  : "border-border bg-card text-foreground hover:bg-muted"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
                  active
                    ? "bg-white/20 text-on-primary"
                    : "bg-muted text-muted-foreground"
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {sortedAndFiltered.length === 0 ? (
        <section className="rounded-xl border border-dashed border-border bg-card p-8 text-center">
          <p className="text-sm font-medium text-foreground">
            Không có đề thi nào trong mục này
          </p>
          <button
            type="button"
            onClick={() => setFilter("all")}
            className="mt-3 inline-flex min-h-[40px] items-center rounded-lg border border-border bg-card px-4 py-2 text-xs font-semibold text-primary hover:bg-muted"
          >
            Xem tất cả đề thi
          </button>
        </section>
      ) : (
        <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {sortedAndFiltered.map((exam) => {
            const examSubmissions = exam.submissions;
            const usedAttempts = examSubmissions.length;
            const availability = exam.availability;
            const canStart = availability === "open";
            const hasDraft = canStart && draftExamIds.has(exam.id);
            const isMutedCard =
              availability === "closed" || availability === "exhausted";

            const attemptLabel =
              exam.max_attempts !== null
                ? `${usedAttempts}/${exam.max_attempts} lượt`
                : `Đã làm ${usedAttempts} lượt`;
            const ctaLabel = hasDraft
              ? "Tiếp tục làm bài"
              : usedAttempts > 0
                ? "Làm lại"
                : "Bắt đầu làm bài";

            const cardClass = canStart
              ? hasDraft
                ? "border-border border-l-4 border-l-secondary bg-card hover:border-secondary"
                : "border-border border-l-4 border-l-success bg-card hover:border-secondary/70"
              : isMutedCard
                ? "border-border/80 bg-card/70 opacity-90"
                : "border-border bg-card hover:border-border";

            return (
              <article
                key={exam.id}
                className={`flex flex-col justify-between rounded-xl border p-5 transition-colors ${cardClass}`}
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <AvailabilityBadge state={availability} />
                      {hasDraft && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-secondary/10 px-2.5 py-0.5 text-xs font-semibold text-secondary">
                          <FileEdit className="h-3 w-3" aria-hidden="true" />
                          Đang làm dở
                        </span>
                      )}
                      <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-primary">
                        Toán {exam.grade}
                      </span>
                      {exam.enable_proctoring && (
                        <span
                          className="inline-flex items-center gap-1 rounded-md bg-warning-soft px-2 py-0.5 text-[11px] font-medium text-warning"
                          title="Đề thi có bật giám sát rời màn hình"
                        >
                          <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                          Giám sát
                        </span>
                      )}
                    </div>

                    <span className="inline-flex items-center gap-1 font-mono text-xs font-medium tabular-nums text-muted-foreground">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      {exam.duration_minutes} phút
                    </span>
                  </div>

                  <h2 className="text-base font-semibold leading-snug text-foreground">
                    {exam.title}
                  </h2>

                  <dl className="space-y-1 text-xs text-muted-foreground">
                    <div className="flex items-center justify-between gap-2">
                      <dt>Mở đề:</dt>
                      <dd className="font-mono tabular-nums text-foreground">
                        {exam.open_at ? formatDateTimeVi(exam.open_at) : "Mở ngay"}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt>Đóng đề:</dt>
                      <dd className="font-mono tabular-nums text-foreground">
                        {exam.close_at
                          ? formatDateTimeVi(exam.close_at)
                          : "Không giới hạn"}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt>Số lượt:</dt>
                      <dd className="font-mono font-semibold tabular-nums text-primary">
                        {attemptLabel}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="mt-4 space-y-3 border-t border-border/70 pt-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {canStart ? (
                      <Link
                        href={`/student/exams/${exam.id}`}
                        className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors sm:text-sm ${
                          hasDraft
                            ? "bg-secondary text-on-secondary hover:opacity-90"
                            : "bg-primary text-on-primary hover:bg-primary-hover"
                        }`}
                      >
                        {hasDraft ? (
                          <FileEdit className="h-4 w-4" aria-hidden="true" />
                        ) : usedAttempts > 0 ? (
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Play className="h-4 w-4" aria-hidden="true" />
                        )}
                        {ctaLabel}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        disabled
                        className="inline-flex min-h-[40px] flex-1 cursor-not-allowed items-center justify-center gap-1.5 rounded-lg bg-muted px-4 py-2 text-xs font-semibold text-muted-foreground sm:text-sm"
                      >
                        <Lock className="h-4 w-4" aria-hidden="true" />
                        {availability === "upcoming"
                          ? "Chưa đến giờ mở"
                          : availability === "closed"
                            ? "Đã đóng đề"
                            : "Đã hết lượt"}
                      </button>
                    )}

                    {examSubmissions.length === 1 && (
                      <Link
                        href={`/student/submissions/${examSubmissions[0].id}`}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground transition-colors hover:bg-muted sm:text-sm"
                      >
                        <Eye className="h-4 w-4 text-secondary" aria-hidden="true" />
                        Xem lại bài đã làm
                      </Link>
                    )}
                  </div>

                  {examSubmissions.length === 1 && (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-background px-3 py-1.5 text-xs">
                      <span className="truncate text-muted-foreground">
                        Lần 1 ·{" "}
                        <span className="font-mono tabular-nums">
                          {formatDateTimeVi(examSubmissions[0].submitted_at)}
                        </span>
                      </span>
                      {examSubmissions[0].status === "pending_essay" ? (
                        <span className="shrink-0 rounded bg-warning-soft px-2 py-0.5 font-medium text-warning">
                          Chờ chấm TL · TĐ:{" "}
                          <span className="font-mono tabular-nums">
                            {examSubmissions[0].auto_score.toFixed(2)}
                          </span>
                        </span>
                      ) : (
                        <span className="shrink-0 font-mono font-semibold tabular-nums text-success">
                          {examSubmissions[0].total_score.toFixed(2)} đ
                        </span>
                      )}
                    </div>
                  )}

                  {examSubmissions.length > 1 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Xem lại bài đã làm
                      </p>
                      <div className="space-y-1">
                        {examSubmissions.map((sub) => (
                          <Link
                            key={sub.id}
                            href={`/student/submissions/${sub.id}`}
                            className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-3 py-1.5 text-xs transition-colors hover:border-secondary hover:bg-muted/50"
                          >
                            <span className="flex min-w-0 items-center gap-2 text-foreground">
                              <span className="shrink-0 font-semibold">
                                Lần {sub.attempt_number}
                              </span>
                              <span className="truncate font-mono tabular-nums text-muted-foreground">
                                {formatDateTimeVi(sub.submitted_at)}
                              </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-2">
                              {sub.status === "pending_essay" ? (
                                <span className="rounded bg-warning-soft px-1.5 py-0.5 font-medium text-warning">
                                  Chờ chấm TL
                                </span>
                              ) : (
                                <span className="font-mono font-semibold tabular-nums text-success">
                                  {sub.total_score.toFixed(2)} đ
                                </span>
                              )}
                              <Eye
                                className="h-3.5 w-3.5 text-secondary"
                                aria-hidden="true"
                              />
                            </span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}
