"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  ImageOff,
  Loader2,
  Maximize2,
  PenSquare,
  RefreshCw,
  RotateCw,
  Save,
  ShieldAlert,
  Sparkles,
  User,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { MathRenderer } from "@/components/math/MathRenderer";
import { useToast } from "@/components/ui/ToastProvider";
import { useModalBehavior } from "@/components/ui/useModalBehavior";
import {
  gradeMcq,
  gradeShortAnswer,
  gradeTrueFalse,
  toFullTrueFalseOptions,
  toMcqOptions,
} from "@/app/api/student/_grading";
import { DIFFICULTY_LABELS, findLessonByCode } from "@/lib/curriculum/kntt";
import { normalizeSolutionSteps } from "@/lib/latex/steps";
import type {
  DifficultyLevel,
  EssayGradeItem,
  QuestionPartType,
} from "@/types/database";
import type { SignedEssayImage, SubmissionDetailPayload } from "./types";
import { formatDurationVi, formatTimeDateVi, PART_TYPE_LABELS } from "./format";
import { EssayGradingModal } from "./EssayGradingModal";

type FilterKey =
  | "all"
  | "wrong"
  | "mcq"
  | "true_false"
  | "short_answer"
  | "essay";

interface TeacherSubmissionDetailClientProps {
  submissionId: string;
  fromContext?: "exam" | "student" | "submissions";
}

const FEEDBACK_CHIPS = [
  "Trình bày rõ ràng, chính xác.",
  "Thiếu điều kiện xác định.",
  "Nhầm dấu ở bước biến đổi.",
  "Chưa kết luận cuối bài.",
  "Ý tưởng đúng nhưng tính toán sai.",
];

const PART_ORDER: QuestionPartType[] = [
  "mcq",
  "true_false",
  "short_answer",
  "essay",
];

function formatNum(value: number | null | undefined, digits = 2): string {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toFixed(digits)
    : "—";
}

function getDifficultyLabel(difficulty: string | null): string | null {
  if (difficulty === "B" || difficulty === "H" || difficulty === "V") {
    return DIFFICULTY_LABELS[difficulty as DifficultyLevel] ?? difficulty;
  }
  return null;
}

/**
 * Trình xem ảnh tự luận hỗ trợ phóng to / thu nhỏ và xoay 90° bằng offscreen Canvas
 * để không bao giờ bị cắt ảnh ở vùng cuộn âm.
 */
function RotatableEssayImageViewer({
  images,
  cleaned,
  onOpenLightbox,
}: {
  images: SignedEssayImage[];
  cleaned: boolean;
  onOpenLightbox: (url: string) => void;
}) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [rotatedCache, setRotatedCache] = useState<Record<string, string>>({});

  const safeIdx = Math.min(Math.max(0, activeIdx), Math.max(0, images.length - 1));
  const activeImage = images[safeIdx] ?? null;
  const baseUrl = activeImage?.signed_url ?? null;

  const cacheKey = baseUrl && rotation !== 0 ? `${baseUrl}::${rotation}` : "";
  const rotatedUrl = cacheKey ? (rotatedCache[cacheKey] ?? null) : null;

  useEffect(() => {
    if (!baseUrl || rotation === 0) return;
    const key = `${baseUrl}::${rotation}`;
    if (rotatedCache[key]) return;

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (cancelled) return;
      try {
        const canvas = document.createElement("canvas");
        const swap = rotation === 90 || rotation === 270;
        canvas.width = swap ? img.naturalHeight : img.naturalWidth;
        canvas.height = swap ? img.naturalWidth : img.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
        const dataUrl = canvas.toDataURL("image/webp", 0.9);
        if (!cancelled) {
          setRotatedCache((prev) => ({ ...prev, [key]: dataUrl }));
        }
      } catch {
        // Fallback silently to CSS rotation
      }
    };
    img.src = baseUrl;
    return () => {
      cancelled = true;
    };
  }, [baseUrl, rotation, rotatedCache]);

  if (cleaned) {
    return (
      <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/60 px-3.5 py-3 text-xs text-muted-foreground">
        <ImageOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          Ảnh bài làm tự luận đã được dọn dẹp để giải phóng dung lượng Storage.
          Điểm số và nhận xét vẫn được giữ nguyên.
        </span>
      </div>
    );
  }

  if (images.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border bg-background px-4 py-5 text-center text-xs text-muted-foreground">
        Học sinh chưa nộp ảnh bài làm cho câu tự luận này.
      </div>
    );
  }

  const displayedUrl = rotatedUrl ?? baseUrl;
  const fallbackCssRotate = rotation !== 0 && !rotatedUrl;

  return (
    <div className="space-y-2.5 rounded-lg border border-border bg-background p-3">
      {/* Viewer controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-foreground">
            Bài làm ảnh ({safeIdx + 1}/{images.length})
          </span>
          {images.length > 1 && (
            <div className="flex items-center gap-1">
              {images.map((img, i) => (
                <button
                  key={img.id}
                  type="button"
                  onClick={() => {
                    setActiveIdx(i);
                    setRotation(0);
                    setZoom(1);
                  }}
                  className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums transition-colors ${
                    i === safeIdx
                      ? "border-secondary bg-secondary text-on-secondary"
                      : "border-border bg-card text-muted-foreground hover:bg-muted"
                  }`}
                >
                  Trang {i + 1}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() =>
              setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))
            }
            aria-label="Thu nhỏ ảnh"
            title="Thu nhỏ"
            className="rounded-md border border-border bg-card p-1.5 text-foreground hover:bg-muted"
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="rounded-md border border-border bg-card px-2 py-1 font-mono text-[11px] font-medium tabular-nums text-foreground hover:bg-muted"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() =>
              setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))
            }
            aria-label="Phóng to ảnh"
            title="Phóng to"
            className="rounded-md border border-border bg-card p-1.5 text-foreground hover:bg-muted"
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            aria-label="Xoay 90 độ"
            title="Xoay 90°"
            className="ml-1 inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Xoay 90°</span>
          </button>
          {displayedUrl && (
            <button
              type="button"
              onClick={() => onOpenLightbox(displayedUrl)}
              aria-label="Xem toàn màn hình"
              title="Phóng lớn toàn màn hình"
              className="rounded-md border border-border bg-card p-1.5 text-foreground hover:bg-muted"
            >
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable canvas area */}
      <div className="max-h-[520px] overflow-auto rounded-lg border border-border bg-muted/40 p-3">
        {!displayedUrl ? (
          <div className="flex h-36 items-center justify-center text-xs text-muted-foreground">
            Không thể tạo đường dẫn xem ảnh.
          </div>
        ) : (
          <div className="flex justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={displayedUrl}
              alt={`Ảnh bài làm tự luận trang ${safeIdx + 1}`}
              style={{
                width: `${zoom * 100}%`,
                maxWidth: zoom <= 1 ? "100%" : "none",
                ...(fallbackCssRotate
                  ? {
                      transform: `rotate(${rotation}deg)`,
                      transformOrigin: "center center",
                    }
                  : {}),
              }}
              className="h-auto rounded-md bg-white object-contain shadow-sm"
            />
          </div>
        )}
      </div>
    </div>
  );
}

export function TeacherSubmissionDetailClient({
  submissionId,
  fromContext,
}: TeacherSubmissionDetailClientProps) {
  const { toast } = useToast();
  const [data, setData] = useState<SubmissionDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeFilter, setActiveFilter] = useState<FilterKey>("all");
  const [showFocusLogs, setShowFocusLogs] = useState(false);
  const [openSolutions, setOpenSolutions] = useState<Record<string, boolean>>({});
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  // Inline essay grading state
  const [draftEssayGrades, setDraftEssayGrades] = useState<
    Record<string, { score: string; feedback: string }>
  >({});
  const [savingEssayId, setSavingEssayId] = useState<string | null>(null);
  const [lockConflictMessage, setLockConflictMessage] = useState<string | null>(
    null,
  );

  // Modal essay grading (with AI crop & AI draft grade)
  const [gradingModalSubId, setGradingModalSubId] = useState<string | null>(null);

  useModalBehavior(Boolean(lightboxUrl), () => setLightboxUrl(null));

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    setLockConflictMessage(null);
    try {
      const res = await fetch(`/api/teacher/submissions/${submissionId}`, {
        cache: "no-store",
      });
      const rawText = await res.text();
      let json: (SubmissionDetailPayload & { error?: string }) | null = null;
      try {
        json = JSON.parse(rawText) as SubmissionDetailPayload & { error?: string };
      } catch {
        json = null;
      }
      if (!res.ok || !json?.submission) {
        throw new Error(
          json?.error || `Không thể tải chi tiết bài làm (HTTP ${res.status}).`,
        );
      }
      setData(json);

      // Sync inline essay drafts
      const nextDrafts: Record<string, { score: string; feedback: string }> = {};
      for (const q of json.questions ?? []) {
        if (q.part_type !== "essay") continue;
        const existing = json.submission.essay_grades?.[q.id];
        nextDrafts[q.id] = {
          score:
            typeof existing?.score === "number" ? String(existing.score) : "0",
          feedback: typeof existing?.feedback === "string" ? existing.feedback : "",
        };
      }
      setDraftEssayGrades(nextDrafts);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Lỗi khi tải chi tiết bài nộp.",
      );
    } finally {
      setLoading(false);
    }
  }, [submissionId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const evaluatedQuestions = useMemo(() => {
    const questions = data?.questions ?? [];
    const answers =
      data?.submission.answers &&
      typeof data.submission.answers === "object" &&
      !Array.isArray(data.submission.answers)
        ? data.submission.answers
        : {};
    const essayGrades =
      data?.submission.essay_grades &&
      typeof data.submission.essay_grades === "object" &&
      !Array.isArray(data.submission.essay_grades)
        ? data.submission.essay_grades
        : {};
    const images = data?.essayImages ?? [];
    const partCounters: Record<string, number> = {};

    return questions.map((q) => {
      partCounters[q.part_type] = (partCounters[q.part_type] ?? 0) + 1;
      const displayNumber = partCounters[q.part_type];
      const maxPoints = Number(q.max_points ?? 0);
      const rawAns = answers[q.id];

      if (q.part_type === "mcq") {
        const g = gradeMcq(rawAns, q.correct_answer, maxPoints);
        const status: "correct" | "partial" | "wrong" | "blank" | "pending" =
          g.normalizedStudent === null
            ? "blank"
            : g.isCorrect
              ? "correct"
              : "wrong";
        return {
          question: q,
          displayNumber,
          maxPoints,
          earned: g.score,
          status,
          isWrongOrUnmet: !g.isCorrect,
          mcqOptions: toMcqOptions(q.options),
          mcqResult: g,
          tfOptions: null,
          tfResult: null,
          shortResult: null,
          essayGrade: null,
          essayImages: [] as SignedEssayImage[],
        };
      }

      if (q.part_type === "true_false") {
        const tfOptions = toFullTrueFalseOptions(q.options);
        const g = gradeTrueFalse(rawAns, tfOptions, maxPoints);
        const answeredCount = Object.keys(g.sanitizedAnswer).length;
        const status: "correct" | "partial" | "wrong" | "blank" | "pending" =
          answeredCount === 0
            ? "blank"
            : g.isFullyCorrect
              ? "correct"
              : g.correctCount > 0
                ? "partial"
                : "wrong";
        return {
          question: q,
          displayNumber,
          maxPoints,
          earned: g.score,
          status,
          isWrongOrUnmet: !g.isFullyCorrect,
          mcqOptions: null,
          mcqResult: null,
          tfOptions,
          tfResult: g,
          shortResult: null,
          essayGrade: null,
          essayImages: [] as SignedEssayImage[],
        };
      }

      if (q.part_type === "short_answer") {
        const g = gradeShortAnswer(rawAns, q.correct_answer, maxPoints);
        const status: "correct" | "partial" | "wrong" | "blank" | "pending" =
          !g.normalizedStudent
            ? "blank"
            : g.isCorrect
              ? "correct"
              : "wrong";
        return {
          question: q,
          displayNumber,
          maxPoints,
          earned: g.score,
          status,
          isWrongOrUnmet: !g.isCorrect,
          mcqOptions: null,
          mcqResult: null,
          tfOptions: null,
          tfResult: null,
          shortResult: g,
          essayGrade: null,
          essayImages: [] as SignedEssayImage[],
        };
      }

      // essay
      const g = essayGrades[q.id] as EssayGradeItem | undefined;
      const qImages = images.filter((img) => img.question_id === q.id);
      const isGraded =
        data?.submission.status === "graded" ||
        (g !== undefined && typeof g.score === "number");
      const earned =
        isGraded && g && typeof g.score === "number" ? Number(g.score) : null;
      const status: "correct" | "partial" | "wrong" | "blank" | "pending" =
        earned === null
          ? "pending"
          : qImages.length === 0 && earned === 0
            ? "blank"
            : maxPoints > 0 && earned >= maxPoints - 1e-6
              ? "correct"
              : earned > 0
                ? "partial"
                : "wrong";
      return {
        question: q,
        displayNumber,
        maxPoints,
        earned,
        status,
        isWrongOrUnmet: status !== "correct",
        mcqOptions: null,
        mcqResult: null,
        tfOptions: null,
        tfResult: null,
        shortResult: null,
        essayGrade: g ?? null,
        essayImages: qImages,
      };
    });
  }, [data]);

  const partSummary = useMemo(() => {
    const map: Record<
      QuestionPartType,
      { earned: number; max: number; count: number; correct: number; hasPending: boolean }
    > = {
      mcq: { earned: 0, max: 0, count: 0, correct: 0, hasPending: false },
      true_false: { earned: 0, max: 0, count: 0, correct: 0, hasPending: false },
      short_answer: { earned: 0, max: 0, count: 0, correct: 0, hasPending: false },
      essay: { earned: 0, max: 0, count: 0, correct: 0, hasPending: false },
    };
    for (const item of evaluatedQuestions) {
      const p = map[item.question.part_type];
      p.count += 1;
      p.max += item.maxPoints;
      if (item.earned === null) {
        p.hasPending = true;
      } else {
        p.earned += item.earned;
      }
      if (item.status === "correct") {
        p.correct += 1;
      }
    }
    return map;
  }, [evaluatedQuestions]);

  const wrongCount = useMemo(
    () => evaluatedQuestions.filter((i) => i.isWrongOrUnmet).length,
    [evaluatedQuestions],
  );

  const filteredItems = useMemo(() => {
    if (activeFilter === "all") return evaluatedQuestions;
    if (activeFilter === "wrong") {
      return evaluatedQuestions.filter((i) => i.isWrongOrUnmet);
    }
    return evaluatedQuestions.filter(
      (i) => i.question.part_type === activeFilter,
    );
  }, [evaluatedQuestions, activeFilter]);

  async function handleSaveInlineEssay(questionId: string, maxPoints: number) {
    if (!data) return;
    const draft = draftEssayGrades[questionId];
    if (!draft) return;

    const rawScore = draft.score.trim() === "" ? 0 : Number(draft.score);
    if (!Number.isFinite(rawScore) || rawScore < 0 || rawScore > maxPoints) {
      toast.error(`Điểm tự luận phải nằm trong khoảng 0 đến ${maxPoints}.`);
      return;
    }

    setSavingEssayId(questionId);
    setLockConflictMessage(null);
    try {
      const payloadGrades: Record<
        string,
        { score: number; feedback: string; aiDraft?: EssayGradeItem["aiDraft"] }
      > = {};
      for (const item of evaluatedQuestions) {
        if (item.question.part_type !== "essay") continue;
        const qid = item.question.id;
        const existing = data.submission.essay_grades?.[qid];
        if (qid === questionId) {
          payloadGrades[qid] = {
            score: Number(rawScore.toFixed(2)),
            feedback: draft.feedback.trim(),
            ...(existing?.aiDraft ? { aiDraft: existing.aiDraft } : {}),
          };
        } else {
          payloadGrades[qid] = {
            score:
              typeof existing?.score === "number" ? Number(existing.score) : 0,
            feedback: existing?.feedback ?? "",
            ...(existing?.aiDraft ? { aiDraft: existing.aiDraft } : {}),
          };
        }
      }

      const res = await fetch(
        `/api/teacher/submissions/${data.submission.id}/grade`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            essayGrades: payloadGrades,
            markGraded: true,
            expectedUpdatedAt: data.submission.updated_at,
          }),
        },
      );
      const json = (await res.json()) as {
        submission?: {
          status: "pending_essay" | "graded";
          essay_score: number;
          total_score: number;
          essay_grades: Record<string, EssayGradeItem>;
          graded_at: string | null;
          updated_at: string;
        };
        code?: string;
        error?: string;
      };
      if (!res.ok) {
        const msg = json.error || "Không thể lưu điểm tự luận.";
        if (res.status === 409 || json.code === "OPTIMISTIC_LOCK_CONFLICT") {
          setLockConflictMessage(msg);
        }
        toast.error(msg);
        return;
      }
      if (json.submission?.updated_at) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                submission: {
                  ...prev.submission,
                  status: json.submission!.status,
                  essay_score: json.submission!.essay_score,
                  total_score: json.submission!.total_score,
                  essay_grades: json.submission!.essay_grades,
                  graded_at: json.submission!.graded_at,
                  updated_at: json.submission!.updated_at,
                },
              }
            : null,
        );
      }
      toast.success("Đã lưu điểm & nhận xét tự luận.");
      await loadDetail();
    } catch {
      toast.error("Lỗi mạng khi lưu điểm tự luận.");
    } finally {
      setSavingEssayId(null);
    }
  }

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-xl border border-border bg-card py-24 text-sm text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
        <span>Đang tải toàn bộ bài làm của học sinh...</span>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <Link
          href="/teacher/exams?tab=submissions"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-secondary hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Quay lại quản lý bài nộp</span>
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-3 text-sm text-destructive">
          <span>{error || "Không thể tải dữ liệu bài nộp."}</span>
          <button
            type="button"
            onClick={() => void loadDetail()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/40 bg-card px-3 py-1.5 text-xs font-semibold text-destructive hover:bg-destructive/10"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Thử lại</span>
          </button>
        </div>
      </div>
    );
  }

  const { submission } = data;
  const exam = submission.exam;
  const student = submission.student;
  const hasEssay = partSummary.essay.count > 0;
  const examMaxPoints = data.examMaxPoints ?? 10;
  const score10 =
    typeof data.score10 === "number"
      ? data.score10
      : examMaxPoints > 0
        ? Math.min(10, (submission.total_score / examMaxPoints) * 10)
        : 0;
  const durationSeconds = data.durationSeconds ?? 0;
  const fromQuery = fromContext ? `?from=${fromContext}` : "";

  const backLink =
    fromContext === "student"
      ? {
          href: `/teacher/students/${student.id}`,
          label: `Quay lại hồ sơ ${student.full_name}`,
        }
      : fromContext === "submissions"
        ? {
            href: `/teacher/exams?tab=submissions${exam ? `&examId=${exam.id}` : ""}`,
            label: "Quay lại danh sách bài nộp",
          }
        : exam
          ? {
              href: `/teacher/exams/${exam.id}`,
              label: "Quay lại thống kê đề thi",
            }
          : {
              href: "/teacher/exams?tab=submissions",
              label: "Quay lại danh sách bài nộp",
            };

  const navButtons = (
    <div className="inline-flex items-center gap-1.5">
      {typeof data.submissionIndex === "number" &&
        typeof data.totalExamSubmissions === "number" &&
        data.totalExamSubmissions > 0 && (
          <span className="hidden font-mono text-xs tabular-nums text-muted-foreground sm:inline">
            Bài {data.submissionIndex}/{data.totalExamSubmissions}
          </span>
        )}
      {data.prevSubmissionId ? (
        <Link
          href={`/teacher/submissions/${data.prevSubmissionId}${fromQuery}`}
          className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Bài trước</span>
        </Link>
      ) : (
        <span className="inline-flex cursor-not-allowed items-center gap-1 rounded-lg border border-border bg-muted/50 px-2.5 py-1.5 text-xs font-medium text-muted-foreground opacity-60">
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Bài trước</span>
        </span>
      )}
      {data.nextSubmissionId ? (
        <Link
          href={`/teacher/submissions/${data.nextSubmissionId}${fromQuery}`}
          className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
        >
          <span>Bài tiếp</span>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      ) : (
        <span className="inline-flex cursor-not-allowed items-center gap-1 rounded-lg border border-border bg-muted/50 px-2.5 py-1.5 text-xs font-medium text-muted-foreground opacity-60">
          <span>Bài tiếp</span>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      )}
    </div>
  );

  const filterPills: Array<{ key: FilterKey; label: string }> = [
    { key: "all", label: `Tất cả (${evaluatedQuestions.length})` },
    { key: "wrong", label: `Chỉ câu sai / chưa đạt (${wrongCount})` },
    { key: "mcq", label: `Phần I (${partSummary.mcq.count})` },
    { key: "true_false", label: `Phần II (${partSummary.true_false.count})` },
    { key: "short_answer", label: `Phần III (${partSummary.short_answer.count})` },
    { key: "essay", label: `Phần IV (Tự luận) (${partSummary.essay.count})` },
  ];

  const focusLogs = Array.isArray(submission.focus_logs)
    ? submission.focus_logs
    : [];

  return (
    <div className="space-y-5">
      {lockConflictMessage && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive-soft px-4 py-3 text-xs text-destructive">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{lockConflictMessage}</span>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadDetail()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/40 bg-card px-3 py-1.5 text-xs font-semibold text-destructive hover:bg-destructive/10 disabled:opacity-60"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Tải lại bài nộp</span>
          </button>
        </div>
      )}

      {/* Header Card (NON-STICKY) */}
      <section className="space-y-4 rounded-xl border border-border bg-card p-5">
        {/* Top nav row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={backLink.href}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-secondary transition-colors hover:bg-muted"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{backLink.label}</span>
            </Link>
            {fromContext !== "student" && (
              <Link
                href={`/teacher/students/${student.id}`}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                <User className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                <span>Hồ sơ HS</span>
              </Link>
            )}
            {fromContext === "student" && exam && (
              <Link
                href={`/teacher/exams/${exam.id}`}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                <span>Thống kê đề</span>
              </Link>
            )}
          </div>
          {navButtons}
        </div>

        {/* Main student + score header */}
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                {student.full_name}
              </h1>
              <span className="rounded-md bg-muted px-2.5 py-0.5 text-xs font-semibold text-primary">
                {student.class_name}
              </span>
              {student.username && (
                <span className="rounded-md border border-border bg-background px-2 py-0.5 font-mono text-xs text-muted-foreground">
                  {student.username}
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  submission.status === "graded"
                    ? "bg-success-soft text-success"
                    : "bg-warning-soft text-warning"
                }`}
              >
                {submission.status === "graded" ? (
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {submission.status === "graded" ? "Đã chấm" : "Chờ chấm tự luận"}
              </span>
            </div>

            {exam && (
              <p className="text-sm font-medium text-foreground">
                Đề thi:{" "}
                <Link
                  href={`/teacher/exams/${exam.id}`}
                  className="text-primary hover:text-secondary hover:underline"
                >
                  {exam.title}
                </Link>{" "}
                <span className="text-xs font-normal text-muted-foreground">
                  (Khối {exam.grade} · Lần #{submission.attempt_number})
                </span>
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>
                Thời gian làm:{" "}
                <strong className="font-mono tabular-nums text-foreground">
                  {formatDurationVi(durationSeconds)}
                </strong>
              </span>
              <span>
                Nộp lúc:{" "}
                <strong className="font-mono tabular-nums text-foreground">
                  {formatTimeDateVi(submission.submitted_at)}
                </strong>
              </span>
            </div>

            {/* Proctoring badges */}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {submission.tab_switch_count > 0 ? (
                <button
                  type="button"
                  onClick={() => setShowFocusLogs((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-warning/50 bg-warning-soft px-3 py-1 font-mono text-xs font-semibold tabular-nums text-warning hover:opacity-90"
                >
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    Rời tab: {submission.tab_switch_count}
                    {exam?.max_tab_switches && exam.max_tab_switches > 0
                      ? `/${exam.max_tab_switches}`
                      : ""}{" "}
                    lần ({submission.total_away_seconds}s)
                  </span>
                  {showFocusLogs ? (
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-medium text-success">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Không ghi nhận rời tab
                </span>
              )}

              {submission.auto_submit_reason === "tab_switch_limit" && (
                <span className="inline-flex items-center gap-1 rounded-full border border-destructive/40 bg-destructive-soft px-2.5 py-0.5 text-xs font-semibold text-destructive">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  Tự nộp do vượt giới hạn rời tab
                </span>
              )}
              {submission.auto_submit_reason === "time_up" && (
                <span className="inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning-soft px-2.5 py-0.5 text-xs font-semibold text-warning">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  Tự nộp do hết giờ
                </span>
              )}
            </div>
          </div>

          {/* Score 10 Box + Open Essay Modal button */}
          <div className="flex shrink-0 flex-col items-stretch gap-2 sm:flex-row lg:flex-col lg:items-end">
            <div className="flex min-w-[168px] flex-col items-center justify-center rounded-xl border border-primary/25 bg-primary-soft px-5 py-3 text-center">
              <span className="text-[10px] font-semibold tracking-wider text-primary uppercase">
                Tổng điểm (Thang 10)
              </span>
              <span className="mt-0.5 font-mono text-3xl font-bold tabular-nums text-primary">
                {formatNum(score10)}
              </span>
              {Math.abs(examMaxPoints - 10) > 0.01 && (
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  Điểm gốc: {formatNum(submission.total_score)}/{formatNum(examMaxPoints)}
                </span>
              )}
            </div>
            {hasEssay && (
              <button
                type="button"
                onClick={() => setGradingModalSubId(submission.id)}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover"
              >
                <PenSquare className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Chấm / Chỉnh điểm tự luận</span>
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Focus Logs */}
        {showFocusLogs && submission.tab_switch_count > 0 && (
          <div className="rounded-lg border border-warning/35 bg-warning-soft/50 p-3.5">
            <p className="mb-2 text-xs font-semibold text-warning">
              Nhật ký rời màn hình ({submission.tab_switch_count} lần · tổng{" "}
              {submission.total_away_seconds}s)
            </p>
            {focusLogs.length > 0 ? (
              <div className="overflow-x-auto rounded-lg border border-border bg-card">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted text-muted-foreground">
                    <tr>
                      <th className="px-3 py-1.5 font-semibold">#</th>
                      <th className="px-3 py-1.5 font-semibold">Rời lúc</th>
                      <th className="px-3 py-1.5 font-semibold">Quay lại lúc</th>
                      <th className="px-3 py-1.5 text-right font-semibold">
                        Thời gian rời
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {focusLogs.map((log, i) => (
                      <tr key={i}>
                        <td className="px-3 py-1.5 font-mono tabular-nums text-muted-foreground">
                          {i + 1}
                        </td>
                        <td className="px-3 py-1.5 font-mono tabular-nums text-foreground">
                          {formatTimeDateVi(log.leftAt)}
                        </td>
                        <td className="px-3 py-1.5 font-mono tabular-nums text-foreground">
                          {formatTimeDateVi(log.returnedAt)}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums text-warning">
                          {log.awaySeconds}s
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Không có mốc thời gian chi tiết cho các lần rời màn hình.
              </p>
            )}
          </div>
        )}

        {/* Per-part Score Breakdown (P1, P2, P3, P4) */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {PART_ORDER.map((part) => {
            const p = partSummary[part];
            const label =
              part === "mcq"
                ? "Phần I · Trắc nghiệm"
                : part === "true_false"
                  ? "Phần II · Đúng / Sai"
                  : part === "short_answer"
                    ? "Phần III · Trả lời ngắn"
                    : "Phần IV · Tự luận";
            return (
              <div
                key={part}
                className="rounded-lg border border-border bg-background px-3.5 py-2.5"
              >
                <p className="text-[11px] font-medium text-muted-foreground">
                  {label}
                </p>
                {p.count === 0 ? (
                  <p className="mt-1 font-mono text-sm text-muted-foreground">
                    Không có câu
                  </p>
                ) : p.hasPending ? (
                  <p className="mt-1 text-xs font-semibold text-warning">
                    Chờ chấm · /{formatNum(p.max)}đ
                  </p>
                ) : (
                  <p className="mt-1 font-mono text-base font-bold tabular-nums text-foreground">
                    {formatNum(p.earned)}
                    <span className="text-xs font-normal text-muted-foreground">
                      /{formatNum(p.max)}đ
                    </span>
                  </p>
                )}
                {p.count > 0 && (
                  <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    Đúng: {p.correct}/{p.count} câu
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Filter Bar (NON-STICKY) */}
      <section className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-card px-4 py-3">
        <div
          role="tablist"
          aria-label="Lọc câu hỏi trong bài làm"
          className="flex flex-wrap items-center gap-1.5"
        >
          {filterPills.map((pill) => {
            const active = activeFilter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveFilter(pill.key)}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? pill.key === "wrong"
                      ? "border-destructive bg-destructive text-white"
                      : "border-primary bg-primary text-on-primary"
                    : "border-border bg-background text-foreground hover:bg-muted"
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
        {navButtons}
      </section>

      {/* Detailed Question List */}
      {filteredItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center text-sm text-muted-foreground">
          Không có câu hỏi nào thuộc bộ lọc hiện tại.
        </div>
      ) : (
        <div className="space-y-4">
          {filteredItems.map((item) => {
            const q = item.question;
            const lesson = findLessonByCode(
              q.topic_code ?? (q.id6_code ? q.id6_code.slice(0, 5) : null),
            );
            const diffLabel = getDifficultyLabel(q.difficulty);
            const solutionSteps = normalizeSolutionSteps(q.solution_steps);
            const hasSolution =
              solutionSteps.length > 0 ||
              Boolean(q.raw_solution && q.raw_solution.trim());
            const solOpen = Boolean(openSolutions[q.id]);

            const badgeConfig =
              item.status === "correct"
                ? {
                    label: "Đúng",
                    className: "bg-success-soft text-success",
                    icon: CheckCircle2,
                  }
                : item.status === "partial"
                  ? {
                      label: "Đạt một phần",
                      className: "bg-warning-soft text-warning",
                      icon: AlertTriangle,
                    }
                  : item.status === "pending"
                    ? {
                        label: "Chờ chấm TL",
                        className: "bg-warning-soft text-warning",
                        icon: Clock,
                      }
                    : item.status === "blank"
                      ? {
                          label: "Bỏ trống",
                          className: "bg-muted text-muted-foreground",
                          icon: XCircle,
                        }
                      : {
                          label: "Sai",
                          className: "bg-destructive-soft text-destructive",
                          icon: XCircle,
                        };
            const StatusIcon = badgeConfig.icon;
            const inlineDraft = draftEssayGrades[q.id] ?? {
              score:
                typeof item.essayGrade?.score === "number"
                  ? String(item.essayGrade.score)
                  : "0",
              feedback: item.essayGrade?.feedback ?? "",
            };

            return (
              <article
                key={q.id}
                className="rounded-xl border border-border bg-card p-5"
              >
                {/* Question Header */}
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-primary px-2.5 py-0.5 text-xs font-semibold text-on-primary">
                      {PART_TYPE_LABELS[q.part_type]} · Câu {item.displayNumber}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${badgeConfig.className}`}
                    >
                      <StatusIcon className="h-3 w-3" aria-hidden="true" />
                      <span>{badgeConfig.label}</span>
                    </span>
                    <span className="font-mono text-xs font-bold tabular-nums text-foreground">
                      {item.earned !== null ? formatNum(item.earned) : "—"}/
                      {formatNum(item.maxPoints)}đ
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {lesson && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-primary">
                        <BookOpen className="h-3 w-3" aria-hidden="true" />
                        <span>{lesson.title}</span>
                      </span>
                    )}
                    {diffLabel && (
                      <span className="rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {diffLabel}
                      </span>
                    )}
                    {q.id6_code && (
                      <span className="rounded-md bg-secondary-soft px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-secondary">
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
                      alt={`Hình minh họa câu ${item.displayNumber}`}
                      className="mx-auto max-h-80 w-auto object-contain"
                    />
                  </div>
                )}

                {/* Answer Comparison by Question Type */}
                <div className="mt-4">
                  {/* MCQ */}
                  {q.part_type === "mcq" && item.mcqResult && (
                    <div className="space-y-2.5">
                      {item.mcqOptions && (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {(["A", "B", "C", "D"] as const).map((key) => {
                            const isCorrect =
                              item.mcqResult.normalizedCorrect === key;
                            const isStudent =
                              item.mcqResult.normalizedStudent === key;
                            const cardStyle = isCorrect
                              ? "border-success bg-success-soft text-foreground"
                              : isStudent && !isCorrect
                                ? "border-destructive bg-destructive-soft text-foreground"
                                : "border-border bg-background/50 text-foreground";
                            return (
                              <div
                                key={key}
                                className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-[14.5px] ${cardStyle}`}
                              >
                                <span
                                  className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${
                                    isCorrect
                                      ? "bg-success text-white"
                                      : isStudent
                                        ? "bg-destructive text-white"
                                        : "border border-border bg-card text-muted-foreground"
                                  }`}
                                >
                                  {key}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <MathRenderer content={item.mcqOptions![key]} />
                                  {isCorrect && (
                                    <p className="mt-0.5 text-[11px] font-semibold text-success">
                                      Đáp án đúng{isStudent ? " · HS chọn" : ""}
                                    </p>
                                  )}
                                  {isStudent && !isCorrect && (
                                    <p className="mt-0.5 text-[11px] font-semibold text-destructive">
                                      HS đã chọn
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
                          HS chọn:{" "}
                          <strong className="font-mono text-foreground">
                            {item.mcqResult.normalizedStudent ?? "Bỏ trống"}
                          </strong>
                        </span>
                        <span>
                          Đáp án đúng:{" "}
                          <strong className="font-mono text-success">
                            {item.mcqResult.normalizedCorrect ?? "—"}
                          </strong>
                        </span>
                      </div>
                    </div>
                  )}

                  {/* True / False */}
                  {q.part_type === "true_false" &&
                    item.tfOptions &&
                    item.tfResult && (
                      <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                        {item.tfOptions.map((opt) => {
                          const detail = item.tfResult!.items.find(
                            (d) => d.id === opt.id,
                          );
                          const stuVal = detail?.studentAnswer ?? null;
                          const isRight = detail?.isCorrect ?? false;
                          return (
                            <div
                              key={opt.id}
                              className={`flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between ${
                                stuVal === null
                                  ? "bg-background/50"
                                  : isRight
                                    ? "bg-success-soft/60"
                                    : "bg-destructive-soft/60"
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
                              <div className="flex shrink-0 items-center gap-2 text-xs">
                                <span>
                                  HS:{" "}
                                  <strong
                                    className={
                                      stuVal === null
                                        ? "text-muted-foreground"
                                        : isRight
                                          ? "text-success"
                                          : "text-destructive"
                                    }
                                  >
                                    {stuVal === null
                                      ? "Bỏ trống"
                                      : stuVal
                                        ? "Đúng"
                                        : "Sai"}
                                  </strong>
                                </span>
                                <span className="text-muted-foreground">·</span>
                                <span>
                                  Đáp án:{" "}
                                  <strong className="text-primary">
                                    {opt.answer ? "Đúng" : "Sai"}
                                  </strong>
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                  {/* Short Answer */}
                  {q.part_type === "short_answer" && item.shortResult && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div
                        className={`rounded-lg border p-3 ${
                          item.status === "correct"
                            ? "border-success/50 bg-success-soft"
                            : item.status === "blank"
                              ? "border-border bg-muted/50"
                              : "border-destructive/40 bg-destructive-soft"
                        }`}
                      >
                        <p className="text-[11px] font-medium text-muted-foreground">
                          Đáp số học sinh
                        </p>
                        <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-foreground">
                          {item.shortResult.normalizedStudent || "Bỏ trống"}
                        </p>
                      </div>
                      <div className="rounded-lg border border-success/40 bg-success-soft/60 p-3">
                        <p className="text-[11px] font-medium text-muted-foreground">
                          Đáp án đúng
                        </p>
                        <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-success">
                          {item.shortResult.normalizedCorrect ?? "—"}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Essay */}
                  {q.part_type === "essay" && (
                    <div className="space-y-4">
                      <RotatableEssayImageViewer
                        images={item.essayImages}
                        cleaned={submission.essay_images_cleaned}
                        onOpenLightbox={setLightboxUrl}
                      />

                      {/* Inline grade & feedback editor */}
                      <div className="space-y-3 rounded-xl border border-secondary/30 bg-primary-soft/40 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                            <PenSquare className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
                            <span>Chấm điểm &amp; Nhận xét tại chỗ</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setGradingModalSubId(submission.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-secondary/50 bg-card px-2.5 py-1 text-[11px] font-semibold text-secondary hover:bg-primary-soft"
                          >
                            <Sparkles className="h-3 w-3" aria-hidden="true" />
                            <span>Mở chấm AI (EssayGradingModal)</span>
                          </button>
                        </div>

                        {item.essayGrade?.aiDraft && (
                          <div className="rounded-lg border border-border bg-card px-3 py-2 text-xs">
                            <p className="font-semibold text-foreground">
                              Gợi ý AI nháp:{" "}
                              <span className="font-mono text-secondary tabular-nums">
                                {item.essayGrade.aiDraft.suggestedScore}/
                                {formatNum(item.maxPoints)}đ
                              </span>
                            </p>
                            <p className="mt-0.5 text-muted-foreground">
                              {item.essayGrade.aiDraft.feedback}
                            </p>
                          </div>
                        )}

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[140px_1fr]">
                          <div>
                            <label className="mb-1 block text-xs font-medium text-foreground">
                              Điểm (0 – {formatNum(item.maxPoints)})
                            </label>
                            <input
                              type="number"
                              step="0.25"
                              min={0}
                              max={item.maxPoints}
                              value={inlineDraft.score}
                              onChange={(e) =>
                                setDraftEssayGrades((prev) => ({
                                  ...prev,
                                  [q.id]: {
                                    score: e.target.value,
                                    feedback: inlineDraft.feedback,
                                  },
                                }))
                              }
                              className="w-full rounded-lg border border-border bg-card px-3 py-2 font-mono text-sm font-bold tabular-nums text-primary"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-medium text-foreground">
                              Nhận xét của giáo viên
                            </label>
                            <textarea
                              rows={2}
                              value={inlineDraft.feedback}
                              onChange={(e) =>
                                setDraftEssayGrades((prev) => ({
                                  ...prev,
                                  [q.id]: {
                                    score: inlineDraft.score,
                                    feedback: e.target.value,
                                  },
                                }))
                              }
                              placeholder="Nhập nhận xét cho câu tự luận..."
                              className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap gap-1.5">
                            {FEEDBACK_CHIPS.map((chip) => (
                              <button
                                key={chip}
                                type="button"
                                onClick={() =>
                                  setDraftEssayGrades((prev) => {
                                    const cur = (
                                      prev[q.id]?.feedback ?? inlineDraft.feedback
                                    ).trim();
                                    return {
                                      ...prev,
                                      [q.id]: {
                                        score: prev[q.id]?.score ?? inlineDraft.score,
                                        feedback: cur ? `${cur} ${chip}` : chip,
                                      },
                                    };
                                  })
                                }
                                className="rounded-full border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground hover:border-secondary hover:text-foreground"
                              >
                                + {chip}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            disabled={savingEssayId === q.id}
                            onClick={() =>
                              void handleSaveInlineEssay(q.id, item.maxPoints)
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-60"
                          >
                            {savingEssayId === q.id ? (
                              <Loader2
                                className="h-3.5 w-3.5 animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <Save className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            <span>Lưu điểm &amp; nhận xét</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Collapsible reference solution */}
                {hasSolution && (
                  <div className="mt-4 border-t border-border/70 pt-3">
                    <button
                      type="button"
                      onClick={() =>
                        setOpenSolutions((prev) => ({
                          ...prev,
                          [q.id]: !prev[q.id],
                        }))
                      }
                      aria-expanded={solOpen}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-muted"
                    >
                      {solOpen ? (
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {solOpen ? "Ẩn lời giải chuẩn" : "Xem lời giải chuẩn"}
                      </span>
                    </button>

                    {solOpen && (
                      <div className="mt-2.5 space-y-2 rounded-lg border border-border bg-background p-3.5 text-sm leading-relaxed text-foreground">
                        {solutionSteps.length > 0 ? (
                          <ol className="space-y-2">
                            {solutionSteps.map((step, idx) => (
                              <li key={idx} className="flex items-start gap-2">
                                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 font-mono text-[11px] font-bold text-primary">
                                  {idx + 1}
                                </span>
                                <div className="min-w-0 flex-1 overflow-x-auto">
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
                        ) : (
                          <MathRenderer content={q.raw_solution ?? ""} />
                        )}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Essay Grading Modal with AI crop & AI draft */}
      <EssayGradingModal
        submissionId={gradingModalSubId}
        onClose={() => setGradingModalSubId(null)}
        onSaved={() => {
          void loadDetail();
        }}
        onNavigateSubmission={(nextId) => setGradingModalSubId(nextId)}
      />

      {/* Lightbox preview */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Xem lớn ảnh bài làm"
          onClick={() => setLightboxUrl(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-5xl overflow-auto rounded-xl bg-card p-3"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setLightboxUrl(null)}
              aria-label="Đóng"
              className="absolute right-3 top-3 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-muted"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxUrl}
              alt="Ảnh bài làm tự luận phóng lớn"
              className="max-h-[82vh] w-auto rounded-lg object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}
