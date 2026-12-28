"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  FileText,
  Loader2,
  Send,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { parseTexExam, type ParsedTexExam } from "@/lib/latex/parser";
import { runWithConcurrency } from "@/lib/async-pool";
import type { AnswerVisibilityMode, SolutionStep } from "@/types/database";
import type { ExamSummary } from "./types";
import { formatDateTimeVi, fromDatetimeLocalValue } from "./format";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";
import { ExamPolicyFields } from "./ExamPolicyFields";
import { useToast } from "@/components/ui/ToastProvider";

interface UploadAndDraftsTabProps {
  draftExams: ExamSummary[];
  onRefresh: () => Promise<void>;
  onExamUpdated: (examId: string, patch: Partial<ExamSummary>) => void;
  onExamDeleted: (examId: string) => void;
}

export function UploadAndDraftsTab({
  draftExams,
  onRefresh,
  onExamUpdated,
  onExamDeleted,
}: UploadAndDraftsTabProps) {
  const router = useRouter();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [deleteTarget, setDeleteTarget] = useState<ExamSummary | null>(null);

  const [sourceFilename, setSourceFilename] = useState("");
  const [rawTexSource, setRawTexSource] = useState("");
  const [parsed, setParsed] = useState<ParsedTexExam | null>(null);
  const [title, setTitle] = useState("");
  const [grade, setGrade] = useState<10 | 11 | 12>(12);
  const [durationMinutes, setDurationMinutes] = useState("90");
  const [maxAttempts, setMaxAttempts] = useState("");
  const [openAt, setOpenAt] = useState("");
  const [closeAt, setCloseAt] = useState("");
  const [enableProctoring, setEnableProctoring] = useState(false);
  const [maxTabSwitches, setMaxTabSwitches] = useState("");
  const [answerVisibilityMode, setAnswerVisibilityMode] =
    useState<AnswerVisibilityMode>("after_close");
  const [answerVisibilityAfterAttempts, setAnswerVisibilityAfterAttempts] =
    useState("2");
  const [autoClassifyAi, setAutoClassifyAi] = useState(true);
  const [autoSplitStepsAi, setAutoSplitStepsAi] = useState(false);

  const [saving, setSaving] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [progressRatio, setProgressRatio] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyExamId, setBusyExamId] = useState<string | null>(null);

  async function handleTexFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setNotice(null);
    try {
      const raw = await file.text();
      const result = parseTexExam(raw);
      setSourceFilename(file.name);
      setRawTexSource(raw);
      setParsed(result);
      const fallbackTitle = file.name.replace(/\.tex$/i, "").replace(/[_-]+/g, " ").trim();
      setTitle(result.title?.trim() || fallbackTitle || "Đề thi thử mới");
    } catch {
      setError("Không thể phân tích file .tex. Vui lòng kiểm tra mã nguồn.");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleCreateDraft(e: React.FormEvent) {
    e.preventDefault();
    if (!parsed || parsed.questions.length === 0) {
      setError("Vui lòng chọn file .tex có ít nhất 1 câu hỏi hợp lệ.");
      return;
    }
    if (!title.trim()) {
      setError("Vui lòng nhập tiêu đề đề thi.");
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);

    try {
      const working = parsed.questions.map((q, idx) => ({
        tempId: `q-${idx}`,
        orderIndex: idx,
        partType: q.partType,
        maxPoints: q.maxPoints,
        stem: q.stem,
        options: q.options,
        correctAnswer: q.correctAnswer,
        rawSolution: q.rawSolution,
        solutionSteps: q.solutionSteps,
        topicCode: q.topicCode,
        difficulty: q.difficulty,
        id6Code: q.id6Code,
      }));

      const AI_CLIENT_CHUNK_SIZE = 6;

      // Optional AI classification (chunked 6 questions/request to prevent Vercel 504)
      if (autoClassifyAi) {
        const total = working.length;
        let invalidTotal = 0;
        let aiErrorMessage: string | null = null;
        setProgressText(`Đang phân loại 79 bài KNTT bằng AI (0/${total} câu)...`);
        setProgressRatio(0);
        for (let i = 0; i < working.length; i += AI_CLIENT_CHUNK_SIZE) {
          const chunk = working.slice(i, i + AI_CLIENT_CHUNK_SIZE);
          const aiRes = await fetch("/api/ai/classify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              questions: chunk.map((q) => ({
                id: q.tempId,
                stem: q.stem,
                options: q.options,
                correctAnswer: q.correctAnswer,
                maxPoints: q.maxPoints,
                rawSolution: q.rawSolution,
                partType: q.partType,
              })),
            }),
          });
          if (aiRes.ok) {
            const aiData = (await aiRes.json()) as {
              results?: Array<{
                id: string;
                topic_code: string | null;
                difficulty: "B" | "H" | "V" | null;
                id6_code: string | null;
                valid: boolean;
              }>;
            };
            const map = new Map((aiData.results ?? []).map((r) => [r.id, r]));
            for (const item of chunk) {
              const matched = map.get(item.tempId);
              if (matched?.valid && matched.id6_code) {
                item.topicCode = matched.topic_code;
                item.difficulty = matched.difficulty;
                item.id6Code = matched.id6_code;
              } else {
                invalidTotal += 1;
              }
            }
          } else {
            const errBody = (await aiRes.json().catch(() => ({}))) as {
              error?: string;
            };
            aiErrorMessage =
              errBody.error ||
              "Một số câu chưa thể tự động gắn mã, bạn có thể phân loại lại trong trình biên tập.";
            invalidTotal += chunk.length;
          }
          const done = Math.min(i + chunk.length, total);
          setProgressText(
            `Đang phân loại 79 bài KNTT bằng AI (${done}/${total} câu)...`,
          );
          setProgressRatio(Math.round((done / total) * 100));
        }
        if (aiErrorMessage) {
          setNotice(`Cảnh báo AI phân loại: ${aiErrorMessage}`);
        } else if (invalidTotal > 0) {
          setNotice(
            `Có ${invalidTotal}/${total} câu chưa khớp mã 79 bài KNTT — bạn có thể kiểm tra lại trong trình duyệt đề.`,
          );
        }
      }

      // Optional AI step splitting (chunked 5 questions/request, concurrency = 3, compact payload)
      if (autoSplitStepsAi) {
        const withSolutions = working.filter((q) => q.rawSolution?.trim());
        if (withSolutions.length > 0) {
          const SPLIT_CHUNK_SIZE = 5;
          const SPLIT_CONCURRENCY = 3;
          const total = withSolutions.length;
          const chunks: (typeof withSolutions)[] = [];
          for (let i = 0; i < withSolutions.length; i += SPLIT_CHUNK_SIZE) {
            chunks.push(withSolutions.slice(i, i + SPLIT_CHUNK_SIZE));
          }
          let done = 0;
          setProgressText(`Đang tách bước lời giải bằng AI (0/${total} câu)...`);
          setProgressRatio(0);

          await runWithConcurrency(chunks, SPLIT_CONCURRENCY, async (chunk) => {
            try {
              const splitRes = await fetch("/api/ai/split-steps", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  questions: chunk.map((q) => ({
                    id: q.tempId,
                    type: q.partType,
                    raw_solution: q.rawSolution ?? "",
                  })),
                }),
              });
              if (splitRes.ok) {
                const splitData = (await splitRes.json()) as {
                  results?: Array<{ id: string; steps: SolutionStep[] }>;
                };
                const map = new Map(
                  (splitData.results ?? []).map((r) => [r.id, r.steps]),
                );
                for (const item of chunk) {
                  const steps = map.get(item.tempId);
                  if (steps && steps.length > 0) {
                    item.solutionSteps = steps;
                  }
                }
              }
            } finally {
              done += chunk.length;
              const clampedDone = Math.min(done, total);
              setProgressText(`Đang tách ${clampedDone}/${total} câu...`);
              setProgressRatio(Math.round((clampedDone / total) * 100));
            }
          });
        }
      }

      setProgressText("Đang lưu đề nháp...");
      setProgressRatio(100);
      const res = await fetch("/api/teacher/exams", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          sourceFilename: sourceFilename || null,
          grade,
          durationMinutes: Number(durationMinutes) || 90,
          status: "draft",
          maxAttempts: maxAttempts.trim() ? Number(maxAttempts) : null,
          openAt: fromDatetimeLocalValue(openAt),
          closeAt: fromDatetimeLocalValue(closeAt),
          enableProctoring,
          maxTabSwitches:
            enableProctoring && maxTabSwitches.trim()
              ? Number(maxTabSwitches)
              : null,
          answerVisibilityMode,
          answerVisibilityAfterAttempts:
            answerVisibilityMode === "after_n_attempts"
              ? Number(answerVisibilityAfterAttempts)
              : null,
          questions: working,
        }),
      });
      const data = (await res.json()) as {
        exam?: { id: string };
        error?: string;
      };
      if (!res.ok || !data.exam) {
        setError(data.error || "Không thể lưu đề nháp.");
        return;
      }

      if (rawTexSource.trim()) {
        try {
          localStorage.setItem(`ttth_v2_source_tex_${data.exam.id}`, rawTexSource);
        } catch {
          // Ignore localStorage quota errors
        }
      }

      setParsed(null);
      setSourceFilename("");
      setRawTexSource("");
      setTitle("");
      await onRefresh();
      router.push(`/teacher/exams/${data.exam.id}/edit`);
    } catch {
      setError("Lỗi mạng khi lưu đề thi.");
    } finally {
      setSaving(false);
      setProgressText("");
      setProgressRatio(null);
    }
  }

  async function handlePublishDraft(examId: string) {
    setBusyExamId(examId);
    setError(null);
    try {
      const res = await fetch(`/api/teacher/exams/${examId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "published" }),
      });
      const data = (await res.json()) as {
        exam?: Partial<ExamSummary>;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Không thể xuất bản đề.");
        return;
      }
      onExamUpdated(examId, data.exam ?? { status: "published" });
      setNotice("Đã xuất bản đề thi thành công.");
      toast.success("Đã xuất bản đề thi thành công.");
    } finally {
      setBusyExamId(null);
    }
  }

  function handleDeleteDraft(exam: ExamSummary) {
    setDeleteTarget(exam);
  }

  async function handleConfirmDeleteDraft() {
    if (!deleteTarget) return;
    const exam = deleteTarget;
    setBusyExamId(exam.id);
    setError(null);
    try {
      const res = await fetch(`/api/teacher/exams/${exam.id}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        const msg = data.error || "Không thể xóa đề nháp.";
        setError(msg);
        toast.error(msg);
        return;
      }
      onExamDeleted(exam.id);
      setDeleteTarget(null);
      const msg = `Đã xóa đề nháp "${exam.title}".`;
      setNotice(msg);
      toast.success(msg);
    } finally {
      setBusyExamId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Upload & Configure Form */}
      <form
        onSubmit={handleCreateDraft}
        className="space-y-5 rounded-xl border border-border bg-card p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Tải lên đề thi .tex (ex_test)
            </h2>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-secondary px-4 py-2 text-sm font-medium text-on-secondary transition-opacity hover:opacity-90">
            <Upload className="h-4 w-4" aria-hidden="true" />
            <span>{sourceFilename ? "Đổi file .tex" : "Chọn file .tex"}</span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".tex,text/plain"
              onChange={handleTexFile}
              className="hidden"
            />
          </label>
        </div>

        {error && (
          <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive-soft px-3.5 py-2.5 text-sm text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div className="flex items-center gap-2 rounded-lg border border-success/30 bg-success-soft px-3.5 py-2.5 text-sm text-success">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}

        {parsed && (
          <div className="space-y-4">
            {/* Parse counts summary */}
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background px-4 py-3 text-xs">
              <FileText className="h-4 w-4 text-primary" aria-hidden="true" />
              <span className="font-medium text-foreground">
                {sourceFilename}
              </span>
              <span className="rounded-full bg-muted px-2.5 py-0.5 font-mono tabular-nums text-foreground">
                Tổng: {parsed.counts.total} câu
              </span>
              <span className="rounded-full bg-secondary-soft px-2.5 py-0.5 font-mono tabular-nums text-secondary">
                TN: {parsed.counts.mcq}
              </span>
              <span className="rounded-full bg-success-soft px-2.5 py-0.5 font-mono tabular-nums text-success">
                ĐS: {parsed.counts.true_false}
              </span>
              <span className="rounded-full bg-warning-soft px-2.5 py-0.5 font-mono tabular-nums text-warning">
                TLN: {parsed.counts.short_answer}
              </span>
              <span className="rounded-full bg-muted px-2.5 py-0.5 font-mono tabular-nums text-primary">
                TL: {parsed.counts.essay}
              </span>
            </div>

            {parsed.warnings.length > 0 && (
              <div className="rounded-lg border border-warning/30 bg-warning-soft px-3.5 py-2 text-xs text-warning">
                {parsed.warnings.slice(0, 4).map((w, i) => (
                  <p key={i}>{w}</p>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-medium text-foreground">
                  Tiêu đề đề thi
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-foreground">
                  Khối lớp
                </label>
                <select
                  value={grade}
                  onChange={(e) =>
                    setGrade(Number(e.target.value) as 10 | 11 | 12)
                  }
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                >
                  <option value={10}>Khối 10</option>
                  <option value={11}>Khối 11</option>
                  <option value={12}>Khối 12</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-foreground">
                  Thời gian (phút)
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
                  Mở đề lúc (tùy chọn)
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
                  Đóng đề lúc (tùy chọn)
                </label>
                <input
                  type="datetime-local"
                  value={closeAt}
                  onChange={(e) => setCloseAt(e.target.value)}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div className="md:col-span-2 lg:col-span-1">
                <label className="mb-1 block text-xs font-medium text-foreground">
                  Số lượt tối đa (trống = không giới hạn)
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

            <div className="flex flex-wrap items-center gap-5 rounded-lg border border-border bg-background px-4 py-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={autoClassifyAi}
                  onChange={(e) => setAutoClassifyAi(e.target.checked)}
                  className="h-4 w-4 rounded border-border accent-secondary"
                />
                <Sparkles className="h-4 w-4 text-secondary" aria-hidden="true" />
                <span>Tự động phân loại chuyên đề &amp; mức độ bằng AI</span>
              </label>

              <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-foreground">
                <input
                  type="checkbox"
                  checked={autoSplitStepsAi}
                  onChange={(e) => setAutoSplitStepsAi(e.target.checked)}
                  className="h-4 w-4 rounded border-border accent-secondary"
                />
                <span>Tách bước lời giải bằng AI</span>
              </label>
            </div>

            {saving && progressText && (
              <div className="space-y-1.5 rounded-lg border border-secondary/30 bg-primary-soft/70 px-4 py-3">
                <div className="flex items-center justify-between gap-2 text-xs text-primary">
                  <span className="font-medium">{progressText}</span>
                  {progressRatio !== null && (
                    <span className="font-mono font-semibold tabular-nums text-secondary">
                      {progressRatio}%
                    </span>
                  )}
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white">
                  <div
                    className="h-full rounded-full bg-secondary transition-all duration-300"
                    style={{ width: `${progressRatio ?? 15}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setParsed(null);
                  setSourceFilename("");
                  setTitle("");
                }}
                className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
              >
                Hủy bỏ
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2 text-sm font-medium text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-60"
              >
                {saving ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Upload className="h-4 w-4" aria-hidden="true" />
                )}
                <span>
                  {saving
                    ? progressText || "Đang xử lý..."
                    : "Lưu bản nháp & Mở trình duyệt đề"}
                </span>
              </button>
            </div>
          </div>
        )}
      </form>

      {/* Draft Exams List */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-foreground">
          Đề thi chờ duyệt ({draftExams.length})
        </h2>

        {draftExams.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center">
            <FileText
              className="mx-auto mb-2 h-7 w-7 text-muted-foreground"
              aria-hidden="true"
            />
            <p className="text-sm font-medium text-foreground">
              Chưa có đề thi chờ duyệt
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {draftExams.map((exam) => (
              <div
                key={exam.id}
                className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-5"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-base font-semibold text-foreground">
                      {exam.title}
                    </h3>
                    <span className="shrink-0 rounded-full bg-warning-soft px-2.5 py-0.5 text-xs font-medium text-warning">
                      Chờ duyệt
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span>Khối {exam.grade}</span>
                    <span className="font-mono tabular-nums">
                      {exam.duration_minutes} phút
                    </span>
                    <span className="font-mono tabular-nums">
                      {exam.question_counts.total} câu (TN {exam.question_counts.mcq}
                      {" · "}ĐS {exam.question_counts.true_false}
                      {" · "}TLN {exam.question_counts.short_answer}
                      {" · "}TL {exam.question_counts.essay})
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Tạo lúc: {formatDateTimeVi(exam.created_at)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                  <Link
                    href={`/teacher/exams/${exam.id}/edit`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
                  >
                    <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Sửa &amp; Duyệt đề</span>
                  </Link>
                  <button
                    type="button"
                    disabled={busyExamId === exam.id}
                    onClick={() => handlePublishDraft(exam.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-on-primary hover:bg-primary-hover disabled:opacity-60"
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Xuất bản</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyExamId === exam.id}
                    onClick={() => handleDeleteDraft(exam)}
                    className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-destructive hover:bg-destructive-soft disabled:opacity-60"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Xóa</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Xóa đề nháp?"
        description={
          deleteTarget
            ? `Bạn có chắc muốn xóa đề nháp "${deleteTarget.title}"? Hành động này không thể hoàn tác.`
            : ""
        }
        confirmLabel="Xóa đề nháp"
        loading={Boolean(deleteTarget && busyExamId === deleteTarget.id)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDeleteDraft()}
      />
    </div>
  );
}
