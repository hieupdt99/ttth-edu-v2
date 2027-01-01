"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ImageOff,
  Loader2,
  MessageSquareText,
  ShieldAlert,
  X,
  XCircle,
} from "lucide-react";
import { MathRenderer } from "@/components/math/MathRenderer";
import { useModalBehavior } from "@/components/ui/useModalBehavior";
import { normalizeSolutionSteps } from "@/lib/latex/steps";
import {
  DIFFICULTY_LABELS,
  findLessonByCode,
} from "@/lib/curriculum/kntt";
import type {
  DifficultyLevel,
  McqOptions,
  StudentSafeTrueFalseOption,
  TrueFalseOption,
} from "@/types/database";
import { formatDateTimeVi, formatFileSize } from "./imageUtils";
import {
  PART_TYPE_SHORT_LABELS,
  type SubmissionDetailQuestion,
  type SubmissionDetailResponse,
} from "./types";

interface SubmissionResultClientProps {
  submissionId: string;
}

type FilterMode = "all" | "wrong" | "correct" | "essay";

function getDifficultyLabel(difficulty: string | null): string | null {
  if (!difficulty) return null;
  if (difficulty === "B" || difficulty === "H" || difficulty === "V") {
    return DIFFICULTY_LABELS[difficulty as DifficultyLevel] ?? difficulty;
  }
  return difficulty;
}

export function SubmissionResultClient({
  submissionId,
}: SubmissionResultClientProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<SubmissionDetailResponse | null>(null);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [openSolutions, setOpenSolutions] = useState<Record<string, boolean>>(
    {},
  );
  const [revealedStepCounts, setRevealedStepCounts] = useState<
    Record<string, number>
  >({});
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

  useModalBehavior(Boolean(previewImageUrl), () => setPreviewImageUrl(null));

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/student/submissions/${submissionId}`, {
          cache: "no-store",
        });
        const payload = (await res.json()) as SubmissionDetailResponse & {
          error?: string;
        };
        if (!res.ok) {
          if (!cancelled) {
            setError(payload.error ?? "Không thể tải kết quả bài làm.");
          }
          return;
        }
        if (!cancelled) {
          setData(payload);
        }
      } catch {
        if (!cancelled) {
          setError("Lỗi kết nối mạng khi tải kết quả. Vui lòng thử lại.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [submissionId]);

  const hasEssay = useMemo(
    () => (data?.questions ?? []).some((q) => q.part_type === "essay"),
    [data],
  );

  const summaryCounts = useMemo(() => {
    const questions = data?.questions ?? [];
    let correct = 0;
    let wrong = 0;
    let pendingEssay = 0;
    let answered = 0;
    let unanswered = 0;
    for (const q of questions) {
      if (q.is_answered) {
        answered += 1;
      } else {
        unanswered += 1;
      }
      if (q.part_type === "essay" && q.is_correct === null) {
        pendingEssay += 1;
      } else if (q.is_correct === true) {
        correct += 1;
      } else if (q.is_correct === false) {
        wrong += 1;
      }
    }
    return {
      total: questions.length,
      correct,
      wrong,
      pendingEssay,
      answered,
      unanswered,
    };
  }, [data]);

  const indexedQuestions = useMemo(() => {
    const questions = data?.questions ?? [];
    const counters: Record<string, number> = {};
    return questions.map((q) => {
      counters[q.part_type] = (counters[q.part_type] ?? 0) + 1;
      return { question: q, displayNumber: counters[q.part_type] };
    });
  }, [data]);

  const filteredQuestions = useMemo(() => {
    if (filter === "all") return indexedQuestions;
    if (
      data?.answers_revealed === false &&
      (filter === "correct" || filter === "wrong")
    ) {
      return indexedQuestions;
    }
    if (filter === "correct") {
      return indexedQuestions.filter((item) => item.question.is_correct === true);
    }
    if (filter === "wrong") {
      return indexedQuestions.filter((item) => {
        const q = item.question;
        if (q.part_type === "essay" && q.is_correct === null) return false;
        return q.is_correct === false;
      });
    }
    if (filter === "essay") {
      return indexedQuestions.filter(
        (item) => item.question.part_type === "essay",
      );
    }
    return indexedQuestions;
  }, [indexedQuestions, filter, data?.answers_revealed]);

  const partBreakdown = useMemo(() => {
    const questions = data?.questions ?? [];
    const order: Array<"mcq" | "true_false" | "short_answer" | "essay"> = [
      "mcq",
      "true_false",
      "short_answer",
      "essay",
    ];
    const items: Array<{
      partType: "mcq" | "true_false" | "short_answer" | "essay";
      label: string;
      earned: number;
      max: number;
      hasPending: boolean;
      count: number;
    }> = [];

    for (const partType of order) {
      const partQs = questions.filter((q) => q.part_type === partType);
      if (partQs.length === 0) continue;
      let earned = 0;
      let max = 0;
      let hasPending = false;
      for (const q of partQs) {
        max += Number(q.max_points ?? 0);
        if (q.part_type === "essay" && q.earned_score === null) {
          hasPending = true;
        } else if (q.earned_score !== null) {
          earned += Number(q.earned_score);
        }
      }
      const label =
        partType === "mcq"
          ? "Phần I · TN"
          : partType === "true_false"
            ? "Phần II · ĐS"
            : partType === "short_answer"
              ? "Phần III · TLN"
              : "Phần IV · TL";
      items.push({
        partType,
        label,
        earned,
        max,
        hasPending,
        count: partQs.length,
      });
    }
    return items;
  }, [data]);

  const filteredWithSolution = useMemo(
    () =>
      filteredQuestions.filter(
        ({ question: q }) =>
          q.solution_steps.length > 0 ||
          Boolean(q.raw_solution && q.raw_solution.trim()),
      ),
    [filteredQuestions],
  );

  const allFilteredSolutionsOpen =
    filteredWithSolution.length > 0 &&
    filteredWithSolution.every(({ question: q }) => Boolean(openSolutions[q.id]));

  function toggleSolution(questionId: string, stepCount: number) {
    setOpenSolutions((prev) => {
      const nextOpen = !prev[questionId];
      if (nextOpen && stepCount > 1) {
        setRevealedStepCounts((stepPrev) => ({
          ...stepPrev,
          [questionId]: stepPrev[questionId] ?? 1,
        }));
      }
      return { ...prev, [questionId]: nextOpen };
    });
  }

  function toggleAllSolutions() {
    if (allFilteredSolutionsOpen) {
      setOpenSolutions((prev) => {
        const next = { ...prev };
        for (const { question: q } of filteredWithSolution) {
          next[q.id] = false;
        }
        return next;
      });
      return;
    }

    const nextOpen: Record<string, boolean> = { ...openSolutions };
    const nextSteps: Record<string, number> = { ...revealedStepCounts };
    for (const { question: q } of filteredWithSolution) {
      nextOpen[q.id] = true;
      const stepCount = normalizeSolutionSteps(q.solution_steps).length;
      if (stepCount > 0) {
        nextSteps[q.id] = stepCount;
      }
    }
    setOpenSolutions(nextOpen);
    setRevealedStepCounts(nextSteps);
  }

  if (loading) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <Loader2
          className="h-8 w-8 animate-spin text-secondary"
          aria-hidden="true"
        />
        <p className="text-sm font-medium text-muted-foreground">
          Đang tải kết quả bài làm...
        </p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-lg rounded-xl border border-border bg-card p-8 text-center">
        <AlertTriangle
          className="mx-auto mb-3 h-8 w-8 text-warning"
          aria-hidden="true"
        />
        <h1 className="text-lg font-bold text-foreground">
          Không thể xem kết quả
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {error ?? "Không tìm thấy dữ liệu bài nộp."}
        </p>
        <Link
          href="/student"
          className="mt-5 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary hover:bg-primary-hover"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Quay lại danh sách đề
        </Link>
      </div>
    );
  }

  const { submission, exam } = data;
  const answersRevealed = data.answers_revealed !== false;
  const isPendingEssay = submission.status === "pending_essay";
  const durationSeconds = Math.max(
    0,
    Math.round(
      (Date.parse(submission.submitted_at) - Date.parse(submission.started_at)) /
        1000,
    ),
  );
  const durationMinutes = Math.max(1, Math.round(durationSeconds / 60));

  return (
    <div className="space-y-6 pb-10">
      {/* Back navigation */}
      <div>
        <Link
          href="/student"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-primary"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Quay lại danh sách đề thi
        </Link>
      </div>

      {/* Summary card */}
      <section className="rounded-xl border border-border bg-card p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-primary">
                Toán {exam.grade}
              </span>
              <span className="rounded-md bg-background px-2 py-0.5 font-mono text-xs font-medium tabular-nums text-muted-foreground">
                Lần làm #{submission.attempt_number}
              </span>
              {isPendingEssay ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2.5 py-0.5 text-xs font-semibold text-warning">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  Chờ giáo viên chấm tự luận
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Đã hoàn tất chấm điểm
                </span>
              )}
            </div>
            <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              {exam.title}
            </h1>
            <p className="text-xs text-muted-foreground">
              Nộp lúc{" "}
              <span className="font-mono tabular-nums text-foreground">
                {formatDateTimeVi(submission.submitted_at)}
              </span>{" "}
              · Thời gian làm bài:{" "}
              <span className="font-mono tabular-nums text-foreground">
                ~{durationMinutes} phút
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {submission.auto_submit_reason === "tab_switch_limit" && (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/40 bg-destructive-soft px-3 py-2 text-xs font-medium text-destructive">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Tự động nộp do rời màn hình vượt giới hạn</span>
              </div>
            )}
            {submission.auto_submit_reason === "time_up" && (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs font-medium text-warning">
                <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Tự động nộp khi hết giờ làm bài</span>
              </div>
            )}
            {exam.enable_proctoring && submission.tab_switch_count > 0 && (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs font-medium text-warning">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Rời màn hình:{" "}
                  <strong className="font-mono tabular-nums">
                    {submission.tab_switch_count}
                  </strong>{" "}
                  lần (
                  <strong className="font-mono tabular-nums">
                    {submission.total_away_seconds}s
                  </strong>
                  )
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Score grid */}
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-border bg-background p-4">
            <p className="text-xs font-medium text-muted-foreground">
              Điểm tự động (TN / ĐS / TLN)
            </p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-foreground">
              {submission.auto_score.toFixed(2)}
              <span className="ml-1 text-sm font-normal text-muted-foreground">
                đ
              </span>
            </p>
          </div>

          <div className="rounded-xl border border-border bg-background p-4">
            <p className="text-xs font-medium text-muted-foreground">
              Điểm tự luận
            </p>
            {hasEssay ? (
              isPendingEssay ? (
                <p className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-warning-soft px-2.5 py-1 text-xs font-semibold text-warning">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  Chờ giáo viên chấm tự luận
                </p>
              ) : (
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-foreground">
                  {submission.essay_score.toFixed(2)}
                  <span className="ml-1 text-sm font-normal text-muted-foreground">
                    đ
                  </span>
                </p>
              )
            ) : (
              <p className="mt-2 text-sm font-medium text-muted-foreground">
                Đề không có phần tự luận
              </p>
            )}
          </div>

          <div className="rounded-xl border border-primary/25 bg-primary/5 p-4">
            <p className="text-xs font-medium text-primary">
              {isPendingEssay ? "Tổng điểm tạm tính" : "Tổng điểm"}
            </p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-primary">
              {submission.total_score.toFixed(2)}
              <span className="ml-1 text-sm font-normal text-primary/70">
                đ
              </span>
            </p>
          </div>
        </div>

        {/* Per-part score breakdown */}
        {answersRevealed && partBreakdown.length > 0 && (
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {partBreakdown.map((part) => (
              <div
                key={part.partType}
                className="flex flex-col rounded-lg border border-border/80 bg-background/70 px-3 py-2"
              >
                <span className="text-[11px] font-medium text-muted-foreground">
                  {part.label} ({part.count} câu)
                </span>
                {part.hasPending ? (
                  <span className="mt-0.5 text-xs font-semibold text-warning">
                    Chờ chấm · /{part.max.toFixed(2)} đ
                  </span>
                ) : (
                  <span className="mt-0.5 font-mono text-sm font-bold tabular-nums text-foreground">
                    {part.earned.toFixed(2)}
                    <span className="font-normal text-muted-foreground">
                      /{part.max.toFixed(2)} đ
                    </span>
                  </span>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Summary pills */}
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border/70 pt-4 text-xs">
          {answersRevealed ? (
            <>
              <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2.5 py-1 font-medium text-success">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Đúng hoàn toàn:{" "}
                <strong className="font-mono tabular-nums">
                  {summaryCounts.correct}
                </strong>
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-destructive-soft px-2.5 py-1 font-medium text-destructive">
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                Sai / chưa đạt:{" "}
                <strong className="font-mono tabular-nums">
                  {summaryCounts.wrong}
                </strong>
              </span>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-1 rounded-full bg-secondary/10 px-2.5 py-1 font-medium text-secondary">
                Đã trả lời:{" "}
                <strong className="font-mono tabular-nums">
                  {summaryCounts.answered}
                </strong>
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 font-medium text-muted-foreground">
                Chưa làm:{" "}
                <strong className="font-mono tabular-nums">
                  {summaryCounts.unanswered}
                </strong>
              </span>
            </>
          )}
          {summaryCounts.pendingEssay > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2.5 py-1 font-medium text-warning">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              Tự luận chờ chấm:{" "}
              <strong className="font-mono tabular-nums">
                {summaryCounts.pendingEssay}
              </strong>
            </span>
          )}
        </div>
      </section>

      {/* Hidden answers notice while student still has remaining attempts */}
      {!answersRevealed && data.answers_hidden_reason && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-secondary/30 bg-secondary/10 px-4 py-3 text-xs text-primary sm:text-sm"
        >
          <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-secondary" aria-hidden="true" />
          <span>{data.answers_hidden_reason}</span>
        </div>
      )}

      {/* Filter pills + expand/collapse all solutions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2" role="tablist">
          <FilterPill
            active={filter === "all"}
            onClick={() => setFilter("all")}
            label={`Tất cả (${summaryCounts.total})`}
          />
          {answersRevealed && (
            <>
              <FilterPill
                active={filter === "wrong"}
                onClick={() => setFilter("wrong")}
                label={`Chỉ xem câu sai / chưa đạt (${summaryCounts.wrong})`}
                tone="destructive"
              />
              <FilterPill
                active={filter === "correct"}
                onClick={() => setFilter("correct")}
                label={`Câu đúng (${summaryCounts.correct})`}
                tone="success"
              />
            </>
          )}
          {hasEssay && (
            <FilterPill
              active={filter === "essay"}
              onClick={() => setFilter("essay")}
              label={`Tự luận (${indexedQuestions.filter((i) => i.question.part_type === "essay").length})`}
            />
          )}
        </div>

        {answersRevealed && filteredWithSolution.length > 0 && (
          <button
            type="button"
            onClick={toggleAllSolutions}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-muted"
          >
            {allFilteredSolutionsOpen ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {allFilteredSolutionsOpen
                ? "Thu gọn tất cả lời giải"
                : "Mở tất cả lời giải"}
            </span>
          </button>
        )}
      </div>

      {/* Question review list */}
      {filteredQuestions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
          Không có câu hỏi nào thuộc bộ lọc này.
        </div>
      ) : (
        <div className="space-y-4">
          {filteredQuestions.map(({ question: q, displayNumber }) => {
            const lesson = findLessonByCode(
              q.topic_code ?? (q.id6_code ? q.id6_code.slice(0, 5) : null),
            );
            const difficultyLabel = getDifficultyLabel(q.difficulty);
            const hasSolution =
              q.solution_steps.length > 0 ||
              Boolean(q.raw_solution && q.raw_solution.trim());
            const solutionOpen = Boolean(openSolutions[q.id]);

            return (
              <article
                key={q.id}
                className="rounded-xl border border-border bg-card p-5"
              >
                {/* Top metadata row */}
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-primary px-2.5 py-0.5 text-xs font-semibold text-on-primary">
                      {PART_TYPE_SHORT_LABELS[q.part_type]} · Câu{" "}
                      {displayNumber}
                    </span>

                    {answersRevealed || q.part_type === "essay" ? (
                      <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                        {q.earned_score !== null
                          ? q.earned_score.toFixed(2)
                          : "—"}
                        /{q.max_points.toFixed(2)} đ
                      </span>
                    ) : (
                      <span className="font-mono text-xs font-semibold tabular-nums text-muted-foreground">
                        {q.max_points.toFixed(2)} đ
                      </span>
                    )}

                    {q.part_type === "essay" && q.is_correct === null ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        Chờ giáo viên chấm tự luận
                      </span>
                    ) : !answersRevealed && q.part_type !== "essay" ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          q.is_answered
                            ? "bg-secondary/10 text-secondary"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {q.is_answered ? "Đã trả lời" : "Chưa làm"}
                      </span>
                    ) : q.is_correct ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-semibold text-success">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        Đúng
                      </span>
                    ) : q.part_type === "true_false" &&
                      (q.true_false_correct_count ?? 0) > 0 ? (
                      <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning">
                        Đúng {q.true_false_correct_count}/
                        {q.true_false_total_count} ý
                      </span>
                    ) : q.part_type === "essay" &&
                      q.earned_score !== null &&
                      q.earned_score > 0 &&
                      q.earned_score < q.max_points ? (
                      <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning">
                        Đạt một phần
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-destructive-soft px-2 py-0.5 text-[11px] font-semibold text-destructive">
                        <XCircle className="h-3 w-3" aria-hidden="true" />
                        {q.is_answered ? "Sai" : "Chưa làm"}
                      </span>
                    )}
                  </div>

                  {/* KNTT Lesson & Difficulty */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {lesson && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-primary">
                        <BookOpen className="h-3 w-3" aria-hidden="true" />
                        {lesson.title}
                      </span>
                    )}
                    {difficultyLabel && (
                      <span className="rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {difficultyLabel}
                      </span>
                    )}
                    {q.id6_code && (
                      <span className="rounded-md bg-background px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                        {q.id6_code}
                      </span>
                    )}
                  </div>
                </div>

                {/* Stem */}
                <div className="min-w-0 max-w-full overflow-x-auto text-[15px] leading-relaxed text-foreground">
                  <MathRenderer content={q.stem} />
                </div>

                {q.image_url && (
                  <div className="my-3 overflow-hidden rounded-lg border border-border bg-white p-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={q.image_url}
                      alt={`Hình minh họa câu ${displayNumber}`}
                      className="mx-auto max-h-80 w-auto object-contain"
                    />
                  </div>
                )}

                {/* Answer comparison by type */}
                <div className="mt-4">
                  <QuestionAnswerComparison
                    question={q}
                    answersRevealed={answersRevealed}
                    essayImagesCleaned={submission.essay_images_cleaned}
                    onPreviewImage={setPreviewImageUrl}
                  />
                </div>

                {/* Expandable step-by-step solution */}
                {hasSolution && (() => {
                  const normalizedSteps = normalizeSolutionSteps(
                    q.solution_steps,
                  );
                  const totalSteps = normalizedSteps.length;
                  const visibleCount = Math.min(
                    totalSteps,
                    Math.max(1, revealedStepCounts[q.id] ?? 1),
                  );
                  return (
                    <div className="mt-4 border-t border-border/70 pt-3">
                      <button
                        type="button"
                        onClick={() => toggleSolution(q.id, totalSteps)}
                        aria-expanded={solutionOpen}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-muted"
                      >
                        {solutionOpen ? (
                          <ChevronUp className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-4 w-4" aria-hidden="true" />
                        )}
                        {solutionOpen
                          ? "Ẩn lời giải"
                          : totalSteps > 1
                            ? `Xem lời giải từng bước (${totalSteps} bước)`
                            : "Xem lời giải"}
                      </button>

                      {solutionOpen && (
                        <div className="mt-3 space-y-2.5 rounded-xl border border-border bg-background p-4 text-[14.5px] leading-relaxed text-foreground">
                          {totalSteps > 0 ? (
                            <>
                              <ol className="space-y-2.5">
                                {normalizedSteps
                                  .slice(0, visibleCount)
                                  .map((step, idx) => (
                                    <li
                                      key={idx}
                                      className="flex min-w-0 items-start gap-2.5"
                                    >
                                      <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 font-mono text-[11px] font-bold text-primary">
                                        {idx + 1}
                                      </span>
                                      <div className="min-w-0 flex-1 space-y-0.5 overflow-x-auto">
                                        {step.title && (
                                          <p className="text-xs font-semibold text-primary">
                                            {step.title}
                                          </p>
                                        )}
                                        <MathRenderer content={step.content} />
                                      </div>
                                    </li>
                                  ))}
                              </ol>

                              {totalSteps > 1 && (
                                <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2.5">
                                  {visibleCount < totalSteps ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setRevealedStepCounts((prev) => ({
                                            ...prev,
                                            [q.id]: visibleCount + 1,
                                          }))
                                        }
                                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-on-primary hover:bg-primary-hover"
                                      >
                                        Hiện bước tiếp theo ({visibleCount + 1}/
                                        {totalSteps})
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setRevealedStepCounts((prev) => ({
                                            ...prev,
                                            [q.id]: totalSteps,
                                          }))
                                        }
                                        className="inline-flex min-h-[36px] items-center rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
                                      >
                                        Xem toàn bộ ({totalSteps} bước)
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setRevealedStepCounts((prev) => ({
                                          ...prev,
                                          [q.id]: 1,
                                        }))
                                      }
                                      className="inline-flex min-h-[32px] items-center rounded-lg px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                                    >
                                      Thu gọn về bước 1
                                    </button>
                                  )}
                                </div>
                              )}
                            </>
                          ) : q.raw_solution ? (
                            <div className="min-w-0 max-w-full overflow-x-auto">
                              <MathRenderer content={q.raw_solution} />
                            </div>
                          ) : null}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </article>
            );
          })}
        </div>
      )}

      {/* Lightbox preview */}
      {previewImageUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Xem lớn ảnh bài làm"
          onClick={() => setPreviewImageUrl(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-4xl rounded-xl bg-card p-3"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setPreviewImageUrl(null)}
              className="absolute right-3 top-3 inline-flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-muted"
              aria-label="Đóng"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewImageUrl}
              alt="Ảnh bài làm tự luận"
              className="max-h-[82vh] w-auto rounded-lg object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}

function FilterPill({
  active,
  onClick,
  label,
  tone = "default",
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  tone?: "default" | "success" | "destructive";
}) {
  const activeClass =
    tone === "success"
      ? "border-success bg-success text-white"
      : tone === "destructive"
        ? "border-destructive bg-destructive text-white"
        : "border-primary bg-primary text-on-primary";

  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
        active
          ? activeClass
          : "border-border bg-card text-foreground hover:bg-muted"
      }`}
    >
      {label}
    </button>
  );
}

function QuestionAnswerComparison({
  question: q,
  answersRevealed,
  essayImagesCleaned,
  onPreviewImage,
}: {
  question: SubmissionDetailQuestion;
  answersRevealed: boolean;
  essayImagesCleaned: boolean;
  onPreviewImage: (url: string) => void;
}) {
  if (q.part_type === "mcq") {
    const options =
      q.options && !Array.isArray(q.options) ? (q.options as McqOptions) : null;
    const studentChoice =
      typeof q.student_answer === "string" ? q.student_answer : null;
    const correctChoice = answersRevealed ? q.correct_answer : null;

    return (
      <div className="space-y-3">
        {options && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(["A", "B", "C", "D"] as const).map((key) => {
              const isCorrectOption = answersRevealed && correctChoice === key;
              const isStudentOption = studentChoice === key;
              const style = isCorrectOption
                ? "border-success bg-success-soft text-foreground"
                : isStudentOption && answersRevealed && !isCorrectOption
                  ? "border-destructive bg-destructive-soft text-foreground"
                  : isStudentOption && !answersRevealed
                    ? "border-secondary bg-secondary/10 text-foreground"
                    : "border-border bg-background/50 text-foreground";

              return (
                <div
                  key={key}
                  className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-[14.5px] ${style}`}
                >
                  <span
                    className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${
                      isCorrectOption
                        ? "bg-success text-white"
                        : isStudentOption && answersRevealed
                          ? "bg-destructive text-white"
                          : isStudentOption && !answersRevealed
                            ? "bg-secondary text-on-secondary"
                            : "border border-border bg-card text-muted-foreground"
                    }`}
                  >
                    {key}
                  </span>
                  <div className="min-w-0 flex-1">
                    <MathRenderer content={options[key]} />
                    {isCorrectOption && (
                      <p className="mt-0.5 text-[11px] font-semibold text-success">
                        Đáp án đúng
                      </p>
                    )}
                    {isStudentOption && answersRevealed && !isCorrectOption && (
                      <p className="mt-0.5 text-[11px] font-semibold text-destructive">
                        Bạn đã chọn
                      </p>
                    )}
                    {isStudentOption && !answersRevealed && (
                      <p className="mt-0.5 text-[11px] font-semibold text-secondary">
                        Bạn đã chọn
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap gap-4 text-xs">
          <span>
            Bạn chọn:{" "}
            <strong className="font-mono text-foreground">
              {studentChoice ?? "Bỏ trống"}
            </strong>
          </span>
          {answersRevealed ? (
            <span>
              Đáp án đúng:{" "}
              <strong className="font-mono text-success">
                {correctChoice ?? "—"}
              </strong>
            </span>
          ) : (
            <span className="text-muted-foreground">Đáp án đúng: Đang ẩn</span>
          )}
        </div>
      </div>
    );
  }

  if (q.part_type === "true_false") {
    const options = Array.isArray(q.options)
      ? (q.options as Array<TrueFalseOption | StudentSafeTrueFalseOption>)
      : [];
    const details = q.true_false_details ?? [];
    const studentMap =
      q.student_answer && typeof q.student_answer === "object"
        ? q.student_answer
        : {};

    return (
      <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
        {options.map((opt) => {
          const detail = details.find((d) => d.id === opt.id);
          const studentVal = answersRevealed
            ? (detail?.studentAnswer ?? null)
            : (typeof studentMap[opt.id] === "boolean"
                ? studentMap[opt.id]!
                : null);
          const hasCorrectBool =
            answersRevealed && "answer" in opt && typeof opt.answer === "boolean";
          const correctVal = hasCorrectBool ? opt.answer : null;
          const isRight = detail?.isCorrect ?? false;

          return (
            <div
              key={opt.id}
              className={`flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between ${
                !answersRevealed
                  ? "bg-background/40"
                  : isRight
                    ? "bg-success-soft/60"
                    : studentVal !== null
                      ? "bg-destructive-soft/60"
                      : "bg-background/40"
              }`}
            >
              <div className="flex items-start gap-2 text-[14.5px]">
                <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded bg-muted font-mono text-xs font-semibold text-primary">
                  {opt.id})
                </span>
                <div className="min-w-0 flex-1">
                  <MathRenderer content={opt.text} />
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs">
                <span className="text-muted-foreground">
                  Bạn chọn:{" "}
                  <strong
                    className={
                      studentVal === null
                        ? "text-muted-foreground"
                        : !answersRevealed
                          ? "text-foreground"
                          : isRight
                            ? "text-success"
                            : "text-destructive"
                    }
                  >
                    {studentVal === null
                      ? "Bỏ trống"
                      : studentVal
                        ? "Đúng"
                        : "Sai"}
                  </strong>
                </span>
                {hasCorrectBool && (
                  <>
                    <span className="text-muted-foreground">·</span>
                    <span className="text-muted-foreground">
                      Đáp án:{" "}
                      <strong className="text-primary">
                        {correctVal ? "Đúng" : "Sai"}
                      </strong>
                    </span>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  if (q.part_type === "short_answer") {
    const studentVal =
      typeof q.student_answer === "string" ? q.student_answer : null;
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div
          className={`rounded-lg border p-3 ${
            !answersRevealed
              ? "border-secondary/40 bg-secondary/10"
              : q.is_correct
                ? "border-success/50 bg-success-soft"
                : "border-destructive/40 bg-destructive-soft"
          }`}
        >
          <p className="text-[11px] font-medium text-muted-foreground">
            Bài làm của bạn
          </p>
          <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-foreground">
            {studentVal ?? "Bỏ trống"}
          </p>
        </div>
        <div
          className={`rounded-lg border p-3 ${
            answersRevealed
              ? "border-success/40 bg-success-soft/60"
              : "border-border bg-muted/40"
          }`}
        >
          <p className="text-[11px] font-medium text-muted-foreground">
            Đáp án đúng
          </p>
          <p
            className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${
              answersRevealed ? "text-success" : "text-muted-foreground"
            }`}
          >
            {answersRevealed ? (q.correct_answer ?? "—") : "Đang ẩn"}
          </p>
        </div>
      </div>
    );
  }

  // essay
  const essayImages = q.essay_images ?? [];
  return (
    <div className="space-y-3">
      {/* Teacher grading box */}
      <div className="rounded-lg border border-secondary/35 bg-card p-3.5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
            <MessageSquareText
              className="h-4 w-4 text-secondary"
              aria-hidden="true"
            />
            Đánh giá của giáo viên
          </span>
          {q.earned_score !== null ? (
            <span className="font-mono font-bold tabular-nums text-primary">
              {q.earned_score.toFixed(2)}/{q.max_points.toFixed(2)} đ
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              Chờ giáo viên chấm tự luận
            </span>
          )}
        </div>
        {q.teacher_feedback ? (
          <p className="mt-2 whitespace-pre-line text-sm text-foreground">
            {q.teacher_feedback}
          </p>
        ) : (
          q.earned_score !== null && (
            <p className="mt-1 text-xs text-muted-foreground">
              Giáo viên không để lại nhận xét thêm.
            </p>
          )
        )}
      </div>

      {/* Essay images or cleaned notice */}
      {essayImagesCleaned ? (
        <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/60 px-3.5 py-3 text-xs text-muted-foreground">
          <ImageOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Ảnh bài làm tự luận đã được dọn dẹp để tối ưu dung lượng lưu trữ.
            Điểm số và nhận xét của giáo viên vẫn được giữ nguyên.
          </span>
        </div>
      ) : essayImages.length > 0 ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {essayImages.map((img, idx) => (
            <div
              key={img.id}
              className="overflow-hidden rounded-lg border border-border bg-card"
            >
              {img.signed_url ? (
                <button
                  type="button"
                  onClick={() => onPreviewImage(img.signed_url!)}
                  className="block aspect-[4/3] w-full overflow-hidden bg-muted"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={img.signed_url}
                    alt={`Ảnh tự luận trang ${idx + 1}`}
                    className="h-full w-full object-cover"
                  />
                </button>
              ) : (
                <div className="flex aspect-[4/3] items-center justify-center bg-muted text-xs text-muted-foreground">
                  Không tải được ảnh
                </div>
              )}
              <div className="flex items-center justify-between px-2.5 py-1.5 text-[11px] text-muted-foreground">
                <span>Trang {idx + 1}</span>
                <span className="font-mono tabular-nums">
                  {formatFileSize(img.file_size_bytes)}
                </span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          Bạn chưa nộp ảnh bài làm cho câu tự luận này.
        </p>
      )}
    </div>
  );
}
