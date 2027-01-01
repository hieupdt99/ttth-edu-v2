"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Crop,
  ImageOff,
  Loader2,
  PenSquare,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Save,
  Sparkles,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { MathRenderer } from "@/components/math/MathRenderer";
import { useToast } from "@/components/ui/ToastProvider";
import { useModalBehavior } from "@/components/ui/useModalBehavior";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";
import {
  formatSolutionStepText,
  normalizeSolutionSteps,
} from "@/lib/latex/steps";
import { PART_TYPE_LABELS, formatTimeDateVi } from "./format";
import type { TrueFalseOption } from "@/types/database";
import type {
  EssayGradeDraft,
  EssayGradeItem,
  SignedEssayImage,
  SubmissionDetailPayload,
} from "./types";

interface EssayGradingModalProps {
  submissionId: string | null;
  onClose: () => void;
  onSaved: () => void;
  onNavigateSubmission: (nextId: string) => void;
}

const FEEDBACK_CHIPS = [
  "Trình bày rõ ràng, chính xác.",
  "Thiếu điều kiện xác định.",
  "Nhầm dấu ở bước biến đổi.",
  "Chưa kết luận cuối bài.",
  "Ý tưởng đúng nhưng tính toán sai.",
  "Cần bổ sung giải thích chi tiết hơn.",
];

export function EssayGradingModal({
  submissionId,
  onClose,
  onSaved,
  onNavigateSubmission,
}: EssayGradingModalProps) {
  const { toast } = useToast();
  const [data, setData] = useState<SubmissionDetailPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockConflict, setLockConflict] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Tab switcher: essay grading workspace vs full submission review
  const [modalTab, setModalTab] = useState<"essay" | "review">("essay");

  // Selected essay question & image viewer state
  const [activeQuestionId, setActiveQuestionId] = useState<string>("");
  const [activeImageId, setActiveImageId] = useState<string>("");
  const [zoom, setZoom] = useState<number>(1);
  const [rotation, setRotation] = useState<number>(0);
  const [rotatedDataUrls, setRotatedDataUrls] = useState<Record<string, string>>({});
  const [isPanning, setIsPanning] = useState(false);
  const imageScrollRef = useRef<HTMLDivElement | null>(null);
  const panStartRef = useRef<{
    x: number;
    y: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);

  // Reference block collapsible state (persists across submissions for rapid grading)
  const [showReference, setShowReference] = useState(true);

  // Canvas cropped preview per imageId
  const [croppedDataUrls, setCroppedDataUrls] = useState<Record<string, string>>({});
  const [showOriginalMap, setShowOriginalMap] = useState<Record<string, boolean>>({});
  const [cropping, setCropping] = useState(false);

  // Grades state (editable local draft until teacher explicitly clicks Lưu)
  const [grades, setGrades] = useState<Record<string, EssayGradeItem>>({});
  const [initialGradesSnapshot, setInitialGradesSnapshot] = useState<string>("");
  const [aiDrafts, setAiDrafts] = useState<Record<string, EssayGradeDraft>>({});
  const [aiGrading, setAiGrading] = useState(false);
  const [saving, setSaving] = useState(false);

  // Unsaved changes guard when closing or switching submissions
  const [pendingNavAction, setPendingNavAction] = useState<
    | { type: "close" }
    | { type: "navigate"; id: string }
    | null
  >(null);

  const loadSubmission = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    setLockConflict(false);
    setNotice(null);
    setCroppedDataUrls({});
    setShowOriginalMap({});
    setZoom(1);
    setRotation(0);

    try {
      const res = await fetch(`/api/teacher/submissions/${id}`);
      const json = (await res.json()) as SubmissionDetailPayload & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || "Không thể tải bài nộp.");
      }
      setData(json);

      const essayQs = json.questions.filter((q) => q.part_type === "essay");
      setModalTab(essayQs.length > 0 ? "essay" : "review");
      const firstQId = essayQs[0]?.id ?? json.questions[0]?.id ?? "";
      setActiveQuestionId(firstQId);

      const firstImg =
        json.essayImages.find((img) => img.question_id === firstQId) ??
        json.essayImages[0];
      setActiveImageId(firstImg?.id ?? "");

      const initGrades: Record<string, EssayGradeItem> = {};
      const initDrafts: Record<string, EssayGradeDraft> = {};
      for (const q of essayQs) {
        const existing = json.submission.essay_grades?.[q.id];
        initGrades[q.id] = {
          score: typeof existing?.score === "number" ? existing.score : 0,
          feedback: existing?.feedback ?? "",
          aiDraft: existing?.aiDraft,
        };
        if (existing?.aiDraft) {
          initDrafts[q.id] = existing.aiDraft;
        }
      }
      setGrades(initGrades);
      setInitialGradesSnapshot(
        JSON.stringify(
          essayQs.map((q) => ({
            id: q.id,
            score: Number(initGrades[q.id]?.score ?? 0),
            feedback: initGrades[q.id]?.feedback ?? "",
          })),
        ),
      );
      setAiDrafts(initDrafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi tải bài nộp.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (submissionId) {
      void loadSubmission(submissionId);
    }
  }, [submissionId, loadSubmission]);

  const essayQuestions = useMemo(
    () => (data?.questions ?? []).filter((q) => q.part_type === "essay"),
    [data],
  );

  const activeQuestion = useMemo(
    () => essayQuestions.find((q) => q.id === activeQuestionId) ?? null,
    [essayQuestions, activeQuestionId],
  );

  const imagesForQuestion = useMemo<SignedEssayImage[]>(
    () =>
      (data?.essayImages ?? []).filter(
        (img) => img.question_id === activeQuestionId,
      ),
    [data, activeQuestionId],
  );

  const activeImage = useMemo(
    () =>
      imagesForQuestion.find((img) => img.id === activeImageId) ??
      imagesForQuestion[0] ??
      null,
    [imagesForQuestion, activeImageId],
  );

  const currentTotalEssayScore = useMemo(
    () =>
      essayQuestions.reduce(
        (sum, q) => sum + (Number(grades[q.id]?.score) || 0),
        0,
      ),
    [essayQuestions, grades],
  );

  const isDirty = useMemo(() => {
    if (!initialGradesSnapshot || essayQuestions.length === 0) return false;
    const currentSnap = JSON.stringify(
      essayQuestions.map((q) => ({
        id: q.id,
        score: Number(grades[q.id]?.score ?? 0),
        feedback: grades[q.id]?.feedback ?? "",
      })),
    );
    return currentSnap !== initialGradesSnapshot;
  }, [essayQuestions, grades, initialGradesSnapshot]);

  const requestClose = useCallback(() => {
    if (saving) return;
    if (isDirty) {
      setPendingNavAction({ type: "close" });
      return;
    }
    onClose();
  }, [isDirty, onClose, saving]);

  const requestNavigate = useCallback(
    (nextId: string) => {
      if (saving || !nextId) return;
      if (isDirty) {
        setPendingNavAction({ type: "navigate", id: nextId });
        return;
      }
      onNavigateSubmission(nextId);
    },
    [isDirty, onNavigateSubmission, saving],
  );

  useModalBehavior(
    Boolean(submissionId),
    requestClose,
    saving || Boolean(pendingNavAction),
  );

  const activeImageCroppedUrl = activeImage
    ? croppedDataUrls[activeImage.id]
    : undefined;
  const showingOriginal = activeImage
    ? Boolean(showOriginalMap[activeImage.id])
    : true;
  const baseDisplayedImageUrl =
    activeImageCroppedUrl && !showingOriginal
      ? activeImageCroppedUrl
      : activeImage?.signed_url ?? null;

  // Offscreen canvas rotation so 90°/270° rectangular images never clip into negative scroll space
  const rotatedKey =
    baseDisplayedImageUrl && rotation !== 0
      ? `${baseDisplayedImageUrl}::${rotation}`
      : "";
  const rotatedUrlForCurrent = rotatedKey
    ? rotatedDataUrls[rotatedKey] ?? null
    : null;

  useEffect(() => {
    if (!submissionId || !baseDisplayedImageUrl || rotation === 0) return;
    const cacheKey = `${baseDisplayedImageUrl}::${rotation}`;
    if (rotatedDataUrls[cacheKey]) return;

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
          setRotatedDataUrls((prev) => ({ ...prev, [cacheKey]: dataUrl }));
        }
      } catch {
        // Fallback gracefully to CSS transform if canvas export fails
      }
    };
    img.src = baseDisplayedImageUrl;
    return () => {
      cancelled = true;
    };
  }, [submissionId, baseDisplayedImageUrl, rotation, rotatedDataUrls]);

  const handleSave = useCallback(
    async (goNext: boolean) => {
      if (!data) return;
      setSaving(true);
      setError(null);
      setLockConflict(false);
      setNotice(null);

      const payloadGrades: Record<
        string,
        { score: number; feedback: string; aiDraft?: EssayGradeDraft }
      > = {};
      for (const q of essayQuestions) {
        payloadGrades[q.id] = {
          score: Number(grades[q.id]?.score ?? 0),
          feedback: grades[q.id]?.feedback ?? "",
          ...(aiDrafts[q.id] ? { aiDraft: aiDrafts[q.id] } : {}),
        };
      }

      try {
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
            auto_score: number;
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
            setLockConflict(true);
          }
          setError(msg);
          toast.error(msg);
          return;
        }
        setInitialGradesSnapshot(
          JSON.stringify(
            essayQuestions.map((q) => ({
              id: q.id,
              score: Number(grades[q.id]?.score ?? 0),
              feedback: grades[q.id]?.feedback ?? "",
            })),
          ),
        );
        onSaved();

        if (goNext && data.nextPendingSubmissionId) {
          toast.success("Đã lưu điểm. Đang mở bài chờ chấm tiếp theo...");
          onNavigateSubmission(data.nextPendingSubmissionId);
        } else {
          toast.success("Đã lưu điểm tự luận thành công.");
          setNotice("Đã lưu điểm tự luận thành công.");
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  submission: {
                    ...prev.submission,
                    status: json.submission?.status ?? "graded",
                    essay_score:
                      typeof json.submission?.essay_score === "number"
                        ? json.submission.essay_score
                        : Number(currentTotalEssayScore.toFixed(2)),
                    total_score:
                      typeof json.submission?.total_score === "number"
                        ? json.submission.total_score
                        : Number(
                            (
                              prev.submission.auto_score + currentTotalEssayScore
                            ).toFixed(2),
                          ),
                    essay_grades:
                      json.submission?.essay_grades ?? prev.submission.essay_grades,
                    graded_at:
                      json.submission?.graded_at !== undefined
                        ? json.submission.graded_at
                        : prev.submission.graded_at,
                    updated_at:
                      json.submission?.updated_at ?? prev.submission.updated_at,
                  },
                }
              : null,
          );
        }
      } catch {
        const msg = "Lỗi mạng khi lưu điểm.";
        setError(msg);
        toast.error(msg);
      } finally {
        setSaving(false);
      }
    },
    [
      aiDrafts,
      currentTotalEssayScore,
      data,
      essayQuestions,
      grades,
      onNavigateSubmission,
      onSaved,
      toast,
    ],
  );

  // Keyboard shortcuts: Ctrl+S (save), Ctrl+Enter (save & next), R (rotate), +/- (zoom), 0 (reset)
  useEffect(() => {
    if (!submissionId || pendingNavAction) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        if (essayQuestions.length === 0 || saving) return;
        e.preventDefault();
        void handleSave(false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        if (essayQuestions.length === 0 || saving) return;
        e.preventDefault();
        void handleSave(Boolean(data?.nextPendingSubmissionId));
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        setRotation((r) => (r + 90) % 360);
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))));
      } else if (e.key === "-") {
        e.preventDefault();
        setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
      } else if (e.key === "0") {
        e.preventDefault();
        setZoom(1);
        setRotation(0);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    data?.nextPendingSubmissionId,
    essayQuestions.length,
    handleSave,
    pendingNavAction,
    saving,
    submissionId,
  ]);

  if (!submissionId) return null;

  function selectQuestion(qid: string) {
    setActiveQuestionId(qid);
    const first = (data?.essayImages ?? []).find((i) => i.question_id === qid);
    setActiveImageId(first?.id ?? "");
    setZoom(1);
    setRotation(0);
    setNotice(null);
    setError(null);
  }

  async function handleAiCrop() {
    if (!activeImage || !activeImage.signed_url) return;
    setCropping(true);
    setError(null);
    setNotice(null);

    try {
      const res = await fetch("/api/ai/crop-essay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storagePath: activeImage.storage_path,
        }),
      });
      const json = (await res.json()) as {
        boxes?: Array<{
          label: string;
          ymin: number;
          xmin: number;
          ymax: number;
          xmax: number;
        }>;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error || "Không thể AI cắt gọn ảnh.");
        return;
      }
      const boxes = json.boxes ?? [];
      if (boxes.length === 0) {
        setNotice("AI không tìm thấy vùng cần cắt gọn.");
        return;
      }

      // Merge bounding box covering all detected regions with slight padding
      const ymin = Math.max(0, Math.min(...boxes.map((b) => b.ymin)) - 15);
      const xmin = Math.max(0, Math.min(...boxes.map((b) => b.xmin)) - 15);
      const ymax = Math.min(1000, Math.max(...boxes.map((b) => b.ymax)) + 15);
      const xmax = Math.min(1000, Math.max(...boxes.map((b) => b.xmax)) + 15);

      const img = new Image();
      img.crossOrigin = "anonymous";
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Không thể tải ảnh để cắt trên trình duyệt."));
        img.src = activeImage.signed_url!;
      });

      const sx = Math.round((xmin / 1000) * img.naturalWidth);
      const sy = Math.round((ymin / 1000) * img.naturalHeight);
      const sw = Math.max(20, Math.round(((xmax - xmin) / 1000) * img.naturalWidth));
      const sh = Math.max(20, Math.round(((ymax - ymin) / 1000) * img.naturalHeight));

      const canvas = document.createElement("canvas");
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Không thể khởi tạo canvas cắt ảnh.");
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      const croppedUrl = canvas.toDataURL("image/webp", 0.92);

      setCroppedDataUrls((prev) => ({ ...prev, [activeImage.id]: croppedUrl }));
      setShowOriginalMap((prev) => ({ ...prev, [activeImage.id]: false }));
      setNotice("Đã cắt gọn ảnh bài làm trên Canvas.");
      toast.success("Đã cắt gọn ảnh bài làm.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi cắt gọn ảnh.");
    } finally {
      setCropping(false);
    }
  }

  async function handleAiGradeDraft() {
    if (!activeQuestion) return;
    if (imagesForQuestion.length === 0) {
      setError("Câu này chưa có ảnh bài làm để AI gợi ý chấm nháp.");
      return;
    }

    setAiGrading(true);
    setError(null);
    setNotice(null);

    try {
      const steps = normalizeSolutionSteps(activeQuestion.solution_steps).map(
        formatSolutionStepText,
      );
      const res = await fetch("/api/ai/grade-essay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          images: imagesForQuestion.map((img) => ({
            storagePath: img.storage_path,
          })),
          questionStem: activeQuestion.stem,
          maxPoints: Number(activeQuestion.max_points ?? 1),
          rawSolution: activeQuestion.raw_solution,
          solutionSteps: steps,
        }),
      });
      const json = (await res.json()) as {
        draft?: EssayGradeDraft;
        error?: string;
      };
      if (!res.ok || !json.draft) {
        setError(json.error || "Không thể tạo gợi ý chấm nháp từ AI.");
        return;
      }

      // STRICTLY draft suggestion — never auto-applies or auto-saves!
      setAiDrafts((prev) => ({ ...prev, [activeQuestion.id]: json.draft! }));
      setNotice("AI đã tạo gợi ý chấm nháp. Bấm \"Áp dụng\" nếu bạn đồng ý.");
      toast.info("AI đã tạo gợi ý điểm nháp.");
    } catch {
      setError("Lỗi kết nối khi gọi AI gợi ý chấm nháp.");
    } finally {
      setAiGrading(false);
    }
  }

  function applyAiDraft(qid: string) {
    const draft = aiDrafts[qid];
    if (!draft) return;
    setGrades((prev) => ({
      ...prev,
      [qid]: {
        score: draft.suggestedScore,
        feedback: draft.feedback,
        aiDraft: draft,
      },
    }));
    setNotice("Đã áp dụng điểm & nhận xét nháp vào ô chấm. Bấm \"Lưu điểm\" để ghi nhận.");
    toast.info("Đã áp dụng gợi ý nháp. Hãy bấm Lưu điểm để ghi nhận.");
  }

  function updateScore(qid: string, maxPoints: number, val: string) {
    const num = val === "" ? 0 : Number(val);
    const clamped = Number.isFinite(num)
      ? Math.max(0, Math.min(maxPoints, num))
      : 0;
    setGrades((prev) => ({
      ...prev,
      [qid]: {
        score: clamped,
        feedback: prev[qid]?.feedback ?? "",
        aiDraft: aiDrafts[qid] ?? prev[qid]?.aiDraft,
      },
    }));
  }

  function updateFeedback(qid: string, feedback: string) {
    setGrades((prev) => ({
      ...prev,
      [qid]: {
        score: prev[qid]?.score ?? 0,
        feedback,
        aiDraft: aiDrafts[qid] ?? prev[qid]?.aiDraft,
      },
    }));
  }

  function appendChip(qid: string, chip: string) {
    const current = grades[qid]?.feedback?.trim() ?? "";
    const next = current ? `${current} ${chip}` : chip;
    updateFeedback(qid, next);
  }

  const activeDraft = activeQuestion ? aiDrafts[activeQuestion.id] : undefined;
  const activeGrade = activeQuestion
    ? grades[activeQuestion.id] ?? { score: 0, feedback: "" }
    : null;
  const displayedImageUrl = rotatedUrlForCurrent ?? baseDisplayedImageUrl;
  const useFallbackCssRotation = rotation !== 0 && !rotatedUrlForCurrent;

  const activeSteps = normalizeSolutionSteps(activeQuestion?.solution_steps);

  const quickScoreOptions = useMemo(() => {
    if (!activeQuestion) return [];
    const maxPts = Number(activeQuestion.max_points ?? 1);
    if (!Number.isFinite(maxPts) || maxPts <= 0) return [0];
    const step = maxPts <= 2 ? 0.25 : maxPts <= 4 ? 0.5 : 1;
    const vals: number[] = [];
    for (let v = 0; v < maxPts - 1e-6; v += step) {
      vals.push(Number(v.toFixed(2)));
    }
    vals.push(Number(maxPts.toFixed(2)));
    return vals;
  }, [activeQuestion]);

  function handleImageMouseDown(e: React.MouseEvent<HTMLDivElement>) {
    if (zoom <= 1 || e.button !== 0 || !imageScrollRef.current) return;
    e.preventDefault();
    setIsPanning(true);
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      scrollLeft: imageScrollRef.current.scrollLeft,
      scrollTop: imageScrollRef.current.scrollTop,
    };
  }

  function handleImageMouseMove(e: React.MouseEvent<HTMLDivElement>) {
    if (!isPanning || !panStartRef.current || !imageScrollRef.current) return;
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    imageScrollRef.current.scrollLeft = panStartRef.current.scrollLeft - dx;
    imageScrollRef.current.scrollTop = panStartRef.current.scrollTop - dy;
  }

  function handleImageMouseUp() {
    setIsPanning(false);
    panStartRef.current = null;
  }

  function handleImageWheel(e: React.WheelEvent<HTMLDivElement>) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setZoom((z) => {
      const delta = e.deltaY < 0 ? 0.25 : -0.25;
      return Math.max(0.5, Math.min(3, Number((z + delta).toFixed(2))));
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/50 p-2"
      role="dialog"
      aria-modal="true"
      aria-label="Không gian chấm tự luận 2 cột"
    >
      <div className="flex h-[96vh] w-[98vw] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
        {/* Top Bar */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-2.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-sm font-bold text-foreground sm:text-base">
                {data?.submission.student.full_name ?? "Đang tải bài nộp..."}
              </h2>
              {data && (
                <>
                  <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
                    {data.submission.student.class_name}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    Lần #{data.submission.attempt_number}
                  </span>
                  {data.submission.tab_switch_count > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-destructive-soft px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-destructive">
                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                      <span>
                        Rời {data.submission.tab_switch_count}× (
                        {data.submission.total_away_seconds}s)
                      </span>
                    </span>
                  )}
                </>
              )}
            </div>
            {data?.submission.exam && (
              <p className="truncate text-xs text-muted-foreground">
                {data.submission.exam.title} · Tự động:{" "}
                <strong className="font-mono tabular-nums text-foreground">
                  {data.submission.auto_score.toFixed(2)}
                </strong>{" "}
                · Tự luận:{" "}
                <strong className="font-mono tabular-nums text-secondary">
                  {currentTotalEssayScore.toFixed(2)}
                </strong>{" "}
                · Tổng:{" "}
                <strong className="font-mono tabular-nums text-primary">
                  {(data.submission.auto_score + currentTotalEssayScore).toFixed(2)}
                </strong>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {data && typeof data.pendingRemainingCount === "number" && data.pendingRemainingCount > 0 && (
              <span className="hidden rounded-full bg-warning-soft px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums text-warning xl:inline-flex">
                Còn {data.pendingRemainingCount} bài chờ chấm
              </span>
            )}

            {data && (data.prevSubmissionId || data.nextSubmissionId) && (
              <div className="inline-flex items-center overflow-hidden rounded-lg border border-border bg-card">
                <button
                  type="button"
                  disabled={!data.prevSubmissionId || saving}
                  onClick={() => data.prevSubmissionId && requestNavigate(data.prevSubmissionId)}
                  title="Bài nộp trước"
                  aria-label="Bài nộp trước"
                  className="inline-flex h-8 w-8 items-center justify-center text-foreground hover:bg-muted disabled:opacity-35"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <span className="h-5 w-px bg-border" aria-hidden="true" />
                <button
                  type="button"
                  disabled={!data.nextSubmissionId || saving}
                  onClick={() => data.nextSubmissionId && requestNavigate(data.nextSubmissionId)}
                  title="Bài nộp sau"
                  aria-label="Bài nộp sau"
                  className="inline-flex h-8 w-8 items-center justify-center text-foreground hover:bg-muted disabled:opacity-35"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}

            {essayQuestions.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave(false)}
                  title="Lưu điểm (Ctrl+S)"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-60"
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Lưu điểm{isDirty ? "*" : ""}</span>
                </button>
                <button
                  type="button"
                  disabled={saving || !data?.nextPendingSubmissionId}
                  onClick={() => void handleSave(true)}
                  title="Lưu & Chấm bài tiếp theo (Ctrl+Enter)"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-on-primary hover:bg-primary-hover disabled:opacity-50"
                >
                  <span className="hidden sm:inline">Lưu &amp; Tiếp theo</span>
                  <span className="sm:hidden">Tiếp</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={requestClose}
              aria-label="Đóng"
              title="Đóng (Esc)"
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Merged Compact Tab + Essay Question Switcher Bar (saves vertical space on 1280x800) */}
        {!loading && data && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-background px-4 py-1">
            <div className="flex items-center gap-1">
              {essayQuestions.length > 0 && (
                <button
                  type="button"
                  onClick={() => setModalTab("essay")}
                  className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    modalTab === "essay"
                      ? "border-secondary text-primary"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <PenSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Chấm tự luận ({essayQuestions.length})</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setModalTab("review")}
                className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  modalTab === "review"
                    ? "border-secondary text-primary"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Chi tiết toàn bộ ({data.questions.length} câu)</span>
              </button>
            </div>

            {modalTab === "essay" && essayQuestions.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5 py-0.5">
                {essayQuestions.map((q, idx) => {
                  const selected = q.id === activeQuestionId;
                  const imgCount = (data?.essayImages ?? []).filter(
                    (i) => i.question_id === q.id,
                  ).length;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => selectQuestion(q.id)}
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                        selected
                          ? "border-secondary bg-primary text-on-primary"
                          : "border-border bg-card text-foreground hover:bg-muted"
                      }`}
                    >
                      <span>TL {idx + 1}</span>
                      <span className="font-mono tabular-nums opacity-85">
                        {Number(grades[q.id]?.score ?? 0)}/{q.max_points}đ · {imgCount} ảnh
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Alerts */}
        {(error || notice) && (
          <div className="border-b border-border px-4 py-2">
            {error && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-destructive">{error}</p>
                {lockConflict && data && (
                  <button
                    type="button"
                    disabled={loading || saving}
                    onClick={() => void loadSubmission(data.submission.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/40 bg-card px-2.5 py-1 text-xs font-semibold text-destructive hover:bg-destructive-soft disabled:opacity-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Tải lại điểm mới nhất</span>
                  </button>
                )}
              </div>
            )}
            {notice && (
              <p className="flex items-center gap-1.5 text-xs font-medium text-success">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{notice}</span>
              </p>
            )}
          </div>
        )}

        {/* Body */}
        {loading ? (
          <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            <span>Đang tải bài làm và ảnh tự luận...</span>
          </div>
        ) : modalTab === "review" && data ? (
          <div className="flex-1 space-y-5 overflow-y-auto bg-background p-4 sm:p-5">
            {/* Proctoring Focus Logs */}
            {data.submission.tab_switch_count > 0 && (
              <div className="rounded-xl border border-warning/40 bg-warning-soft/60 p-4">
                <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-warning">
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  <span>
                    Nhật ký rời màn hình ({data.submission.tab_switch_count} lần · tổng{" "}
                    {data.submission.total_away_seconds}s)
                  </span>
                </div>
                {Array.isArray(data.submission.focus_logs) &&
                data.submission.focus_logs.length > 0 ? (
                  <div className="overflow-x-auto rounded-lg border border-border bg-card">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-muted text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-semibold">#</th>
                          <th className="px-3 py-2 font-semibold">Rời lúc</th>
                          <th className="px-3 py-2 font-semibold">Quay lại lúc</th>
                          <th className="px-3 py-2 text-right font-semibold">Thời gian rời</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {data.submission.focus_logs.map((log, idx) => (
                          <tr key={idx}>
                            <td className="px-3 py-2 font-mono tabular-nums text-muted-foreground">
                              {idx + 1}
                            </td>
                            <td className="px-3 py-2 font-mono tabular-nums text-foreground">
                              {formatTimeDateVi(log.leftAt)}
                            </td>
                            <td className="px-3 py-2 font-mono tabular-nums text-foreground">
                              {formatTimeDateVi(log.returnedAt)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-warning">
                              {log.awaySeconds}s
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Hệ thống ghi nhận rời màn hình nhưng không có chi tiết mốc giờ.
                  </p>
                )}
              </div>
            )}

            {/* All Questions Breakdown */}
            <div className="space-y-3">
              {data.questions.map((q, idx) => {
                const maxPts = Number(q.max_points ?? 0);
                const stuRaw = data.submission.answers?.[q.id];
                let earned: number | null = null;
                let stuSummary = "Chưa trả lời";
                let correctSummary = q.correct_answer ?? "—";
                let isFullRight: boolean | null = null;

                if (q.part_type === "mcq") {
                  const s = typeof stuRaw === "string" ? stuRaw.trim().toUpperCase() : "";
                  const c = q.correct_answer?.trim().toUpperCase() ?? "";
                  stuSummary = s || "Chưa chọn";
                  correctSummary = c || "—";
                  isFullRight = Boolean(s && c && s === c);
                  earned = isFullRight ? maxPts : 0;
                } else if (q.part_type === "true_false") {
                  const opts = Array.isArray(q.options)
                    ? (q.options as unknown as TrueFalseOption[])
                    : [];
                  const map =
                    stuRaw && typeof stuRaw === "object" && !Array.isArray(stuRaw)
                      ? (stuRaw as Record<string, unknown>)
                      : {};
                  let rightCount = 0;
                  for (const opt of opts) {
                    if (typeof map[opt.id] === "boolean" && map[opt.id] === opt.answer) {
                      rightCount += 1;
                    }
                  }
                  const ratio =
                    opts.length === 4
                      ? rightCount === 4
                        ? 1
                        : rightCount === 3
                          ? 0.5
                          : rightCount === 2
                            ? 0.25
                            : rightCount === 1
                              ? 0.1
                              : 0
                      : opts.length > 0
                        ? rightCount / opts.length
                        : 0;
                  earned = Number((maxPts * ratio).toFixed(2));
                  isFullRight = opts.length > 0 && rightCount === opts.length;
                  stuSummary = opts
                    .map((opt) => {
                      const val = map[opt.id];
                      return `${opt.id}:${typeof val === "boolean" ? (val ? "Đ" : "S") : "—"}`;
                    })
                    .join(" · ");
                  correctSummary = opts
                    .map((opt) => `${opt.id}:${opt.answer ? "Đ" : "S"}`)
                    .join(" · ");
                } else if (q.part_type === "short_answer") {
                  const s = typeof stuRaw === "string" ? stuRaw.trim() : "";
                  const c = q.correct_answer?.trim() ?? "";
                  stuSummary = s || "Chưa nhập";
                  correctSummary = c || "—";
                  const norm = (v: string) =>
                    v.trim().replace(/\s+/g, "").replace(/,/g, ".").toLowerCase();
                  const ns = norm(s);
                  const nc = norm(c);
                  isFullRight = Boolean(
                    ns &&
                      nc &&
                      (ns === nc ||
                        (Number.isFinite(Number(ns)) &&
                          Number.isFinite(Number(nc)) &&
                          Math.abs(Number(ns) - Number(nc)) <= 1e-6)),
                  );
                  earned = isFullRight ? maxPts : 0;
                } else {
                  const g = grades[q.id] ?? data.submission.essay_grades?.[q.id];
                  if (g && typeof g.score === "number" && data.submission.status === "graded") {
                    earned = g.score;
                    isFullRight = earned >= maxPts - 1e-6;
                  } else if (g && typeof g.score === "number" && g.score > 0) {
                    earned = g.score;
                    isFullRight = earned >= maxPts - 1e-6;
                  }
                  const imgCount = (data.essayImages ?? []).filter(
                    (img) => img.question_id === q.id,
                  ).length;
                  stuSummary = imgCount > 0 ? `${imgCount} ảnh bài làm` : "Chưa nộp ảnh";
                  correctSummary = "Chấm tự luận";
                }

                return (
                  <article
                    key={q.id}
                    className="rounded-xl border border-border bg-card p-4"
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-primary">
                          Câu {idx + 1}
                        </span>
                        <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                          {PART_TYPE_LABELS[q.part_type]}
                        </span>
                        {q.id6_code && (
                          <span className="rounded-md bg-secondary-soft px-2 py-0.5 font-mono text-[11px] font-medium text-secondary">
                            {q.id6_code}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        {isFullRight === true && (
                          <CheckCircle2
                            className="h-4 w-4 text-success"
                            aria-hidden="true"
                          />
                        )}
                        {isFullRight === false && (
                          <XCircle
                            className="h-4 w-4 text-destructive"
                            aria-hidden="true"
                          />
                        )}
                        <span
                          className={`rounded-md px-2 py-0.5 font-mono text-xs font-bold tabular-nums ${
                            earned === null
                              ? "bg-warning-soft text-warning"
                              : isFullRight
                                ? "bg-success-soft text-success"
                                : "bg-destructive-soft text-destructive"
                          }`}
                        >
                          {earned === null
                            ? `Chờ chấm / ${maxPts}đ`
                            : `${earned} / ${maxPts}đ`}
                        </span>
                      </div>
                    </div>

                    <div className="text-sm leading-relaxed text-foreground">
                      <MathRenderer content={q.stem} />
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-border pt-2.5 text-xs">
                      <p className="text-muted-foreground">
                        HS trả lời:{" "}
                        <strong className="font-mono text-foreground">
                          {stuSummary}
                        </strong>
                      </p>
                      <p className="text-muted-foreground">
                        Đáp án chuẩn:{" "}
                        <strong className="font-mono text-success">
                          {correctSummary}
                        </strong>
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        ) : essayQuestions.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
            <CheckCircle2 className="h-8 w-8 text-success" aria-hidden="true" />
            <p className="text-sm font-semibold text-foreground">
              Đề thi này không có câu hỏi Tự luận
            </p>
            <p className="text-xs text-muted-foreground">
              Điểm tự động đã được hệ thống chấm hoàn tất:{" "}
              <strong className="font-mono tabular-nums text-primary">
                {data?.submission.auto_score.toFixed(2)}
              </strong>
            </p>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
            {/* LEFT 62%: Image Viewer */}
            <div className="flex min-h-[300px] flex-col border-b border-border bg-muted/50 lg:w-[62%] lg:border-b-0 lg:border-r">
              {/* Viewer Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                    title="Thu nhỏ"
                    aria-label="Thu nhỏ"
                    className="rounded-md border border-border bg-card p-1.5 text-foreground hover:bg-muted"
                  >
                    <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom(1)}
                    className="rounded-md border border-border bg-card px-2 py-1 font-mono text-[11px] font-medium tabular-nums text-foreground hover:bg-muted"
                  >
                    {Math.round(zoom * 100)}% · Vừa chiều rộng
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                    title="Phóng to"
                    aria-label="Phóng to"
                    className="rounded-md border border-border bg-card p-1.5 text-foreground hover:bg-muted"
                  >
                    <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    title="Xoay 90 độ (Phím R)"
                    aria-label="Xoay 90 độ"
                    className="ml-1 inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                  >
                    <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Xoay 90°</span>
                  </button>
                  {(zoom !== 1 || rotation !== 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setZoom(1);
                        setRotation(0);
                      }}
                      title="Đặt lại góc xoay & zoom (Phím 0)"
                      className="rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      Đặt lại
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {activeImageCroppedUrl && activeImage && (
                    <button
                      type="button"
                      onClick={() =>
                        setShowOriginalMap((prev) => ({
                          ...prev,
                          [activeImage.id]: !prev[activeImage.id],
                        }))
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{showingOriginal ? "Xem ảnh đã cắt" : "Ảnh gốc"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!activeImage?.signed_url || cropping}
                    onClick={handleAiCrop}
                    className="inline-flex items-center gap-1 rounded-md bg-secondary px-2.5 py-1 text-[11px] font-medium text-on-secondary hover:opacity-90 disabled:opacity-50"
                  >
                    {cropping ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{cropping ? "Đang cắt..." : "AI cắt gọn"}</span>
                  </button>
                </div>
              </div>

              {/* Image Scroll Canvas (supports drag-to-pan when zoomed & Ctrl+Wheel) */}
              <div
                ref={imageScrollRef}
                onMouseDown={handleImageMouseDown}
                onMouseMove={handleImageMouseMove}
                onMouseUp={handleImageMouseUp}
                onMouseLeave={handleImageMouseUp}
                onWheel={handleImageWheel}
                className={`flex-1 overflow-auto p-3 ${
                  zoom > 1 ? (isPanning ? "cursor-grabbing select-none" : "cursor-grab") : ""
                }`}
              >
                {data?.submission.essay_images_cleaned ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-muted-foreground">
                    <ImageOff className="h-8 w-8" aria-hidden="true" />
                    <p className="text-sm font-medium text-foreground">
                      Ảnh bài làm đã được dọn để giải phóng dung lượng Storage
                    </p>
                    <p className="text-xs">
                      Điểm và nhận xét vẫn được lưu trữ đầy đủ.
                    </p>
                  </div>
                ) : !displayedImageUrl ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-muted-foreground">
                    <ImageOff className="h-8 w-8" aria-hidden="true" />
                    <p className="text-sm">
                      Học sinh chưa tải ảnh cho câu tự luận này.
                    </p>
                  </div>
                ) : (
                  <div className="flex min-h-full items-start justify-center">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={displayedImageUrl}
                      alt="Ảnh bài làm tự luận của học sinh"
                      draggable={false}
                      style={{
                        width: `${zoom * 100}%`,
                        maxWidth: "none",
                        ...(useFallbackCssRotation
                          ? {
                              transform: `rotate(${rotation}deg)`,
                              transformOrigin: "center center",
                            }
                          : {}),
                      }}
                      className="rounded-lg border border-border bg-white shadow-sm"
                    />
                  </div>
                )}
              </div>

              {/* Thumbnails if multiple images */}
              {imagesForQuestion.length > 1 && (
                <div className="flex items-center gap-2 overflow-x-auto border-t border-border bg-card px-3 py-2">
                  {imagesForQuestion.map((img, i) => (
                    <button
                      key={img.id}
                      type="button"
                      onClick={() => {
                        setActiveImageId(img.id);
                        setRotation(0);
                      }}
                      className={`shrink-0 overflow-hidden rounded-md border-2 p-0.5 text-[10px] ${
                        img.id === activeImage?.id
                          ? "border-secondary"
                          : "border-transparent opacity-70 hover:opacity-100"
                      }`}
                    >
                      {img.signed_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={img.signed_url}
                          alt={`Ảnh ${i + 1}`}
                          className="h-12 w-16 rounded object-cover"
                        />
                      ) : (
                        <span className="flex h-12 w-16 items-center justify-center bg-muted">
                          Ảnh {i + 1}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* RIGHT 38%: Collapsible Reference + AI Draft + Score Input */}
            <div className="flex flex-1 flex-col overflow-y-auto bg-card p-3.5 lg:w-[38%]">
              {activeQuestion && activeGrade && (
                <div className="space-y-3">
                  {/* Collapsible Stem & Reference Solution (saves vertical space on 1280x800 / 1366x768) */}
                  <div className="rounded-lg border border-border bg-background">
                    <button
                      type="button"
                      onClick={() => setShowReference((prev) => !prev)}
                      aria-expanded={showReference}
                      className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-primary hover:bg-muted/60"
                    >
                      <span>
                        Đề bài &amp; Hướng dẫn chấm (Tối đa{" "}
                        <span className="font-mono tabular-nums">
                          {activeQuestion.max_points}đ
                        </span>
                        )
                      </span>
                      {showReference ? (
                        <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      )}
                    </button>

                    {showReference && (
                      <div className="space-y-3 border-t border-border p-3.5">
                        <div className="text-sm leading-relaxed text-foreground">
                          <MathRenderer content={activeQuestion.stem} />
                        </div>
                        {activeQuestion.image_url && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={activeQuestion.image_url}
                            alt="Hình minh họa câu hỏi"
                            className="max-h-44 rounded-lg border border-border bg-white object-contain"
                          />
                        )}

                        {(activeSteps.length > 0 || activeQuestion.raw_solution) && (
                          <div className="space-y-2 border-t border-border/70 pt-3">
                            <p className="text-xs font-semibold text-foreground">
                              Hướng dẫn chấm / Lời giải
                            </p>
                            {activeSteps.length > 0 ? (
                              <ol className="space-y-1.5 text-xs leading-relaxed text-foreground">
                                {activeSteps.map((step, i) => (
                                  <li
                                    key={i}
                                    className="space-y-0.5 rounded-md border border-border bg-card px-2.5 py-2"
                                  >
                                    {step.title && (
                                      <p className="font-semibold text-primary">
                                        {step.title}
                                      </p>
                                    )}
                                    <MathRenderer content={step.content} />
                                  </li>
                                ))}
                              </ol>
                            ) : (
                              <div className="text-xs leading-relaxed text-foreground">
                                <MathRenderer
                                  content={activeQuestion.raw_solution ?? ""}
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* AI Grading Suggestion (Strictly Draft Only) */}
                  <div className="space-y-2 rounded-lg border border-secondary/30 bg-primary-soft/60 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                        <Sparkles
                          className="h-3.5 w-3.5 text-secondary"
                          aria-hidden="true"
                        />
                        <span>AI gợi ý chấm nháp</span>
                      </span>
                      <button
                        type="button"
                        disabled={aiGrading || imagesForQuestion.length === 0}
                        onClick={handleAiGradeDraft}
                        className="inline-flex items-center gap-1 rounded-md bg-secondary px-2.5 py-1 text-[11px] font-medium text-on-secondary hover:opacity-90 disabled:opacity-50"
                      >
                        {aiGrading ? (
                          <Loader2
                            className="h-3 w-3 animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <Sparkles className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>{aiGrading ? "Đang phân tích..." : "Gợi ý điểm"}</span>
                      </button>
                    </div>

                    {activeDraft ? (
                      <div className="space-y-2 rounded-md border border-border bg-card p-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            Điểm đề xuất:{" "}
                            <span className="font-mono text-sm tabular-nums text-secondary">
                              {activeDraft.suggestedScore} / {activeQuestion.max_points}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => applyAiDraft(activeQuestion.id)}
                            className="rounded-md bg-primary px-2.5 py-1 text-[11px] font-medium text-on-primary hover:bg-primary-hover"
                          >
                            Áp dụng
                          </button>
                        </div>
                        <p className="text-foreground">{activeDraft.feedback}</p>
                        {activeDraft.stepNotes &&
                          activeDraft.stepNotes.length > 0 && (
                            <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-muted-foreground">
                              {activeDraft.stepNotes.map((n, i) => (
                                <li key={i}>{n}</li>
                              ))}
                            </ul>
                          )}
                        <p className="text-[10px] text-muted-foreground">
                          Chỉ mang tính gợi ý nháp — điểm chỉ được lưu khi giáo
                          viên bấm &ldquo;Lưu điểm&rdquo;.
                        </p>
                      </div>
                    ) : (
                      <p className="text-[11px] text-muted-foreground">
                        AI đối chiếu ảnh bài làm với hướng dẫn chấm và chỉ đề xuất
                        điểm nháp để giáo viên duyệt.
                      </p>
                    )}
                  </div>

                  {/* Official Teacher Score & Feedback */}
                  <div className="space-y-3 rounded-lg border border-border bg-card p-3.5">
                    <div>
                      <label
                        htmlFor="essay-score-input"
                        className="mb-1 block text-xs font-semibold text-foreground"
                      >
                        Điểm chính thức (0 – {activeQuestion.max_points})
                      </label>
                      <input
                        id="essay-score-input"
                        type="number"
                        step="0.25"
                        min={0}
                        max={activeQuestion.max_points}
                        value={activeGrade.score}
                        onChange={(e) =>
                          updateScore(
                            activeQuestion.id,
                            Number(activeQuestion.max_points),
                            e.target.value,
                          )
                        }
                        className="w-32 rounded-lg border border-border bg-background px-3 py-2 font-mono text-base font-bold tabular-nums text-primary"
                      />
                      {quickScoreOptions.length > 1 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {quickScoreOptions.map((val) => {
                            const selected =
                              Math.abs(Number(activeGrade.score) - val) < 1e-6;
                            return (
                              <button
                                key={val}
                                type="button"
                                onClick={() =>
                                  updateScore(
                                    activeQuestion.id,
                                    Number(activeQuestion.max_points),
                                    String(val),
                                  )
                                }
                                className={`min-h-[34px] min-w-[44px] rounded-md border px-2 font-mono text-xs font-semibold tabular-nums transition-colors ${
                                  selected
                                    ? "border-primary bg-primary text-on-primary"
                                    : "border-border bg-background text-foreground hover:bg-muted"
                                }`}
                              >
                                {val}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="essay-feedback-input"
                        className="mb-1 block text-xs font-semibold text-foreground"
                      >
                        Nhận xét của giáo viên
                      </label>
                      <textarea
                        id="essay-feedback-input"
                        rows={4}
                        value={activeGrade.feedback}
                        onChange={(e) =>
                          updateFeedback(activeQuestion.id, e.target.value)
                        }
                        placeholder="Nhập nhận xét chi tiết cho học sinh..."
                        className="w-full rounded-lg border border-border bg-background p-2.5 text-sm text-foreground"
                      />
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {FEEDBACK_CHIPS.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => appendChip(activeQuestion.id, chip)}
                          className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-secondary hover:text-foreground"
                        >
                          + {chip}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <ConfirmDeleteModal
        open={Boolean(pendingNavAction)}
        title="Bỏ thay đổi điểm chưa lưu?"
        description="Bạn đã chỉnh sửa điểm hoặc nhận xét nhưng chưa bấm Lưu điểm. Nếu tiếp tục, các thay đổi này sẽ bị mất."
        confirmLabel="Bỏ thay đổi"
        onCancel={() => setPendingNavAction(null)}
        onConfirm={() => {
          const action = pendingNavAction;
          setPendingNavAction(null);
          if (!action) return;
          if (action.type === "close") {
            onClose();
          } else {
            onNavigateSubmission(action.id);
          }
        }}
      />
    </div>
  );
}
