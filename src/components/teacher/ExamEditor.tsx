"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowUp,
  BarChart3,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  Loader2,
  Lock,
  Plus,
  Save,
  Send,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import { useToast } from "@/components/ui/ToastProvider";
import { useModalBehavior } from "@/components/ui/useModalBehavior";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";
import {
  detectMissingImage,
  extractMissingImagePage,
  extractRawExBlocks,
  normalizeSolutionSteps,
  parseTexExam,
  reconstructTexFromQuestions,
} from "@/lib/latex/parser";
import { compressImageToBlob } from "@/lib/image-compress";
import { runWithConcurrency } from "@/lib/async-pool";
import { validateId6 } from "@/lib/curriculum/kntt";
import type {
  AnswerVisibilityMode,
  DifficultyLevel,
  ExamStatus,
  GradeLevel,
  McqOptions,
  QuestionPartType,
  SolutionStep,
  TrueFalseOption,
} from "@/types/database";
import type { QuestionEditable } from "./types";
import {
  DEFAULT_POINTS_BY_PART,
  PART_TYPE_LABELS,
  fromDatetimeLocalValue,
  toDatetimeLocalValue,
} from "./format";
import { ExamQuestionCard } from "./ExamQuestionCard";
import { ExamPolicyFields } from "./ExamPolicyFields";
import { usePdfSession } from "./PdfSessionContext";
import { PdfFigureCropModal } from "./PdfFigureCropModal";

interface ExamEditorProps {
  examId: string;
}

interface RawExamQuestion {
  id: string;
  order_index: number;
  part_type: QuestionPartType;
  max_points: number;
  topic_code: string | null;
  difficulty: DifficultyLevel | null;
  id6_code: string | null;
  stem: string;
  image_url: string | null;
  options: McqOptions | TrueFalseOption[] | null;
  correct_answer: string | null;
  raw_solution: string | null;
  solution_steps: unknown;
}

type FilterKey =
  | "all"
  | "mcq"
  | "true_false"
  | "short_answer"
  | "essay"
  | "missing_image"
  | "unsplit"
  | "unclassified";

const AI_CLIENT_CHUNK_SIZE = 6;
const SPLIT_CHUNK_SIZE = 5;
const SPLIT_CONCURRENCY = 3;

function getSourceTexStorageKey(examId: string): string {
  return `ttth_v2_source_tex_${examId}`;
}

function formatTimeHHMM(dateOrIso: Date | string | null | undefined): string {
  if (!dateOrIso) return "";
  const d = typeof dateOrIso === "string" ? new Date(dateOrIso) : dateOrIso;
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

function slugifyFilename(title: string): string {
  const normalized = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return normalized || "de-thi-thu";
}

function defaultMcqOptions(): McqOptions {
  return { A: "", B: "", C: "", D: "" };
}

function defaultTrueFalseOptions(): TrueFalseOption[] {
  return [
    { id: "a", text: "", answer: false },
    { id: "b", text: "", answer: false },
    { id: "c", text: "", answer: false },
    { id: "d", text: "", answer: false },
  ];
}

function mapRawQuestion(q: RawExamQuestion): QuestionEditable {
  return {
    id: q.id,
    localId: q.id,
    order_index: q.order_index,
    part_type: q.part_type,
    max_points: Number(q.max_points ?? 0.25),
    topic_code: q.topic_code,
    difficulty: q.difficulty,
    id6_code: q.id6_code,
    stem: q.stem,
    image_url: q.image_url,
    options: q.options,
    correct_answer: q.correct_answer,
    raw_solution: q.raw_solution,
    solution_steps: normalizeSolutionSteps(q.solution_steps),
    ai_warning: null,
  };
}

export function ExamEditor({ examId }: ExamEditorProps) {
  const router = useRouter();
  const { toast } = useToast();
  const { getPdfSession } = usePdfSession();
  const pdfSession = getPdfSession(examId);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [activeFilter, setActiveFilter] = useState<FilterKey>("all");
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [deleteQuestionTarget, setDeleteQuestionTarget] = useState<{
    localId: string;
    index: number;
  } | null>(null);

  const [batchAiBusy, setBatchAiBusy] = useState(false);
  const [batchAiProgress, setBatchAiProgress] = useState<{
    label: string;
    completed: number;
    total: number;
  } | null>(null);
  const [busyQuestionAi, setBusyQuestionAi] = useState<string | null>(null);
  const [uploadingQuestionId, setUploadingQuestionId] = useState<string | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Source TeX cached locally (never stored in mock_exams so students cannot read it)
  const [sourceTex, setSourceTex] = useState<string>("");
  const [fullTexModalOpen, setFullTexModalOpen] = useState(false);
  const [fullTexDraft, setFullTexDraft] = useState("");
  const [viewTexTarget, setViewTexTarget] = useState<{
    label: string;
    content: string;
  } | null>(null);
  const [cropModalTarget, setCropModalTarget] = useState<{
    localId: string;
    label: string;
    suggestedPage: number | null;
  } | null>(null);

  // Exam metadata
  const [title, setTitle] = useState("");
  const [grade, setGrade] = useState<GradeLevel>(12);
  const [durationMinutes, setDurationMinutes] = useState("90");
  const [status, setStatus] = useState<ExamStatus>("draft");
  const [maxAttempts, setMaxAttempts] = useState("");
  const [openAt, setOpenAt] = useState("");
  const [closeAt, setCloseAt] = useState("");
  const [enableProctoring, setEnableProctoring] = useState(false);
  const [maxTabSwitches, setMaxTabSwitches] = useState("");
  const [answerVisibilityMode, setAnswerVisibilityMode] =
    useState<AnswerVisibilityMode>("after_close");
  const [answerVisibilityAfterAttempts, setAnswerVisibilityAfterAttempts] =
    useState("2");

  const [questions, setQuestions] = useState<QuestionEditable[]>([]);

  const loadExam = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/teacher/exams/${examId}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as {
        exam?: {
          title: string;
          grade: number;
          duration_minutes: number;
          status: ExamStatus;
          max_attempts: number | null;
          open_at: string | null;
          close_at: string | null;
          enable_proctoring: boolean;
          max_tab_switches?: number | null;
          answer_visibility_mode?: AnswerVisibilityMode;
          answer_visibility_after_attempts?: number | null;
          updated_at?: string;
          created_at?: string;
        };
        questions?: RawExamQuestion[];
        error?: string;
      };
      if (!res.ok || !data.exam) {
        throw new Error(data.error || "Không thể tải dữ liệu đề thi.");
      }
      setTitle(data.exam.title);
      setGrade(
        data.exam.grade === 10 ||
          data.exam.grade === 11 ||
          data.exam.grade === 12
          ? data.exam.grade
          : 12,
      );
      setDurationMinutes(String(data.exam.duration_minutes));
      setStatus(data.exam.status);
      setMaxAttempts(
        data.exam.max_attempts ? String(data.exam.max_attempts) : "",
      );
      setOpenAt(toDatetimeLocalValue(data.exam.open_at));
      setCloseAt(toDatetimeLocalValue(data.exam.close_at));
      setEnableProctoring(data.exam.enable_proctoring);
      setMaxTabSwitches(
        data.exam.max_tab_switches && data.exam.max_tab_switches > 0
          ? String(data.exam.max_tab_switches)
          : "",
      );
      setAnswerVisibilityMode(
        data.exam.answer_visibility_mode === "after_submit" ||
          data.exam.answer_visibility_mode === "after_n_attempts"
          ? data.exam.answer_visibility_mode
          : "after_close",
      );
      setAnswerVisibilityAfterAttempts(
        data.exam.answer_visibility_after_attempts &&
          data.exam.answer_visibility_after_attempts >= 1
          ? String(data.exam.answer_visibility_after_attempts)
          : "2",
      );
      setLastSavedAt(data.exam.updated_at ?? data.exam.created_at ?? null);
      setQuestions((data.questions ?? []).map(mapRawQuestion));
      setIsDirty(false);

      try {
        const cachedTex = localStorage.getItem(getSourceTexStorageKey(examId));
        if (cachedTex) setSourceTex(cachedTex);
      } catch {
        // Ignore storage read errors
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi tải đề thi.");
    } finally {
      setLoading(false);
    }
  }, [examId]);

  useEffect(() => {
    void loadExam();
  }, [loadExam]);

  useModalBehavior(fullTexModalOpen, () => setFullTexModalOpen(false));
  useModalBehavior(Boolean(viewTexTarget), () => setViewTexTarget(null));

  // Warn before closing tab with unsaved edits
  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  // Show compact scroll-to-top button when scrolled past 500px
  useEffect(() => {
    const handleScroll = () => {
      setShowScrollTop(window.scrollY > 500);
    };
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const rawExBlocks = useMemo(
    () => (sourceTex ? extractRawExBlocks(sourceTex) : []),
    [sourceTex],
  );

  // Derived metadata & filter counts
  const questionMeta = useMemo(() => {
    const missingImageSet = new Set<string>();
    const unsplitSet = new Set<string>();
    const unclassifiedSet = new Set<string>();
    const pdfPageHintMap = new Map<string, number | null>();

    const counts = {
      total: questions.length,
      mcq: 0,
      true_false: 0,
      short_answer: 0,
      essay: 0,
      missing_image: 0,
      unsplit: 0,
      unclassified: 0,
      totalPoints: 0,
    };

    questions.forEach((q, idx) => {
      counts[q.part_type] += 1;
      counts.totalPoints += Number(q.max_points) || 0;

      const rawBlock =
        rawExBlocks.length === questions.length ? rawExBlocks[idx] : null;
      const hintedPage =
        q.pdf_page_hint ?? extractMissingImagePage(rawBlock);
      pdfPageHintMap.set(q.localId, hintedPage);
      if (detectMissingImage(q, rawBlock)) {
        missingImageSet.add(q.localId);
        counts.missing_image += 1;
      }
      if (q.solution_steps.length === 0) {
        unsplitSet.add(q.localId);
        counts.unsplit += 1;
      }
      if (!q.id6_code || !validateId6(q.id6_code)) {
        unclassifiedSet.add(q.localId);
        counts.unclassified += 1;
      }
    });

    return {
      counts,
      missingImageSet,
      unsplitSet,
      unclassifiedSet,
      pdfPageHintMap,
    };
  }, [questions, rawExBlocks]);

  const visibleEntries = useMemo(() => {
    return questions
      .map((question, originalIndex) => ({ question, originalIndex }))
      .filter(({ question }) => {
        if (activeFilter === "all") return true;
        if (activeFilter === "missing_image") {
          return questionMeta.missingImageSet.has(question.localId);
        }
        if (activeFilter === "unsplit") {
          return questionMeta.unsplitSet.has(question.localId);
        }
        if (activeFilter === "unclassified") {
          return questionMeta.unclassifiedSet.has(question.localId);
        }
        return question.part_type === activeFilter;
      });
  }, [questions, activeFilter, questionMeta]);

  async function handleSave(targetStatus?: ExamStatus) {
    if (answerVisibilityMode === "after_n_attempts") {
      const parsedN = Number(answerVisibilityAfterAttempts);
      if (!Number.isInteger(parsedN) || parsedN < 1) {
        const msg =
          "Vui lòng nhập số lượt làm bài tối thiểu (số nguyên ≥ 1) cho chế độ mở đáp án sau n lượt.";
        setError(msg);
        toast.error(msg);
        return;
      }
    }
    if (enableProctoring && maxTabSwitches.trim()) {
      const parsedTab = Number(maxTabSwitches);
      if (!Number.isInteger(parsedTab) || parsedTab < 0) {
        const msg =
          "Số lần rời tab tối đa phải là số nguyên dương (hoặc để trống = chỉ cảnh báo).";
        setError(msg);
        toast.error(msg);
        return;
      }
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    const nextStatus = targetStatus ?? status;
    try {
      const res = await fetch(`/api/teacher/exams/${examId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          grade,
          duration_minutes: Number(durationMinutes) || 90,
          status: nextStatus,
          max_attempts: maxAttempts.trim() ? Number(maxAttempts) : null,
          open_at: fromDatetimeLocalValue(openAt),
          close_at: fromDatetimeLocalValue(closeAt),
          enable_proctoring: enableProctoring,
          max_tab_switches:
            enableProctoring && maxTabSwitches.trim()
              ? Number(maxTabSwitches)
              : null,
          answer_visibility_mode: answerVisibilityMode,
          answer_visibility_after_attempts:
            answerVisibilityMode === "after_n_attempts"
              ? Number(answerVisibilityAfterAttempts)
              : null,
          questions: questions.map((q, idx) => ({
            id: q.id,
            order_index: idx,
            part_type: q.part_type,
            max_points: q.max_points,
            topic_code: q.topic_code,
            difficulty: q.difficulty,
            id6_code: q.id6_code,
            stem: q.stem,
            image_url: q.image_url,
            options: q.options,
            correct_answer: q.correct_answer,
            raw_solution: q.raw_solution,
            solution_steps: q.solution_steps,
          })),
        }),
      });
      const data = (await res.json()) as {
        exam?: { status: ExamStatus; updated_at?: string };
        questions?: RawExamQuestion[];
        error?: string;
      };
      if (!res.ok) {
        const msg = data.error || "Không thể lưu đề thi.";
        setError(msg);
        toast.error(msg);
        return;
      }
      if (data.exam) {
        setStatus(data.exam.status);
        setLastSavedAt(data.exam.updated_at ?? new Date().toISOString());
      } else {
        setLastSavedAt(new Date().toISOString());
      }
      if (data.questions) {
        setQuestions(data.questions.map(mapRawQuestion));
      }
      setIsDirty(false);
      const savedMsg =
        targetStatus === "published"
          ? "Đã xuất bản đề thi thành công."
          : targetStatus === "closed"
            ? "Đã đóng đề thi."
            : "Đã lưu nháp đề thi thành công.";
      setNotice(savedMsg);
      toast.success(savedMsg);
    } catch {
      const msg = "Lỗi mạng khi lưu đề thi.";
      setError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  }

  // Keyboard shortcut: Ctrl/Cmd + S saves draft
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (!saving && !loading) {
          void handleSave();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  function handleCloseClick() {
    if (isDirty) {
      setLeaveConfirmOpen(true);
      return;
    }
    router.push("/teacher/exams");
  }

  async function handleUploadImage(
    localId: string,
    file: File,
    options?: { skipCompress?: boolean },
  ) {
    setUploadingQuestionId(localId);
    setError(null);
    setNotice(null);
    try {
      let uploadFile = file;
      if (!options?.skipCompress) {
        const compressed = await compressImageToBlob(file);
        uploadFile = new File(
          [compressed.blob],
          `question-${Date.now()}.${compressed.ext}`,
          { type: compressed.mimeType },
        );
      }

      const formData = new FormData();
      formData.append("file", uploadFile);
      const res = await fetch("/api/teacher/uploads/exam-asset", {
        method: "POST",
        body: formData,
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        const msg = data.error || "Không thể tải ảnh minh họa lên.";
        setError(msg);
        throw new Error(msg);
      }
      setQuestions((prev) =>
        prev.map((q) =>
          q.localId === localId ? { ...q, image_url: data.url! } : q,
        ),
      );
      setIsDirty(true);
      setNotice("Đã nén WebP & tải ảnh minh họa lên exam-assets.");
      toast.success("Đã tải ảnh minh họa câu hỏi lên.");
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Lỗi xử lý hoặc tải ảnh minh họa lên.";
      setError(msg);
      if (options?.skipCompress) {
        throw err instanceof Error ? err : new Error(msg);
      }
    } finally {
      setUploadingQuestionId(null);
    }
  }

  async function handleAiClassifySingle(target: QuestionEditable) {
    setBusyQuestionAi(target.localId);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/ai/classify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questions: [
            {
              id: target.localId,
              stem: target.stem,
              options: target.options,
              correctAnswer: target.correct_answer,
              maxPoints: target.max_points,
              rawSolution: target.raw_solution,
              partType: target.part_type,
            },
          ],
        }),
      });
      const data = (await res.json()) as {
        results?: Array<{
          id: string;
          topic_code: string | null;
          difficulty: DifficultyLevel | null;
          id6_code: string | null;
          warning?: string | null;
          valid: boolean;
        }>;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Lỗi AI phân loại.");
        return;
      }
      const r = data.results?.[0];
      if (r?.valid && r.id6_code) {
        setQuestions((prev) =>
          prev.map((q) =>
            q.localId === target.localId
              ? {
                  ...q,
                  topic_code: r.topic_code,
                  difficulty: r.difficulty,
                  id6_code: r.id6_code,
                  ai_warning: null,
                }
              : q,
          ),
        );
        setIsDirty(true);
        setNotice(`Đã gắn mã ${r.id6_code} và đồng bộ 4 ô phân loại.`);
      } else {
        const warnMsg =
          r?.warning || "AI chưa trả mã khớp danh sách 79 bài KNTT — vui lòng chọn lại thủ công.";
        setQuestions((prev) =>
          prev.map((q) =>
            q.localId === target.localId ? { ...q, ai_warning: warnMsg } : q,
          ),
        );
        setError(warnMsg);
      }
    } finally {
      setBusyQuestionAi(null);
    }
  }

  async function handleAiClassifyAll() {
    if (questions.length === 0) return;
    setBatchAiBusy(true);
    setError(null);
    setNotice(null);
    const total = questions.length;
    setBatchAiProgress({
      label: "AI đang phân loại 79 bài KNTT (cả 4 dạng câu)",
      completed: 0,
      total,
    });
    let updatedCount = 0;
    let invalidCount = 0;
    try {
      for (let i = 0; i < questions.length; i += AI_CLIENT_CHUNK_SIZE) {
        const chunk = questions.slice(i, i + AI_CLIENT_CHUNK_SIZE);
        const res = await fetch("/api/ai/classify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            questions: chunk.map((q) => ({
              id: q.localId,
              stem: q.stem,
              options: q.options,
              correctAnswer: q.correct_answer,
              maxPoints: q.max_points,
              rawSolution: q.raw_solution,
              partType: q.part_type,
            })),
          }),
        });
        const data = (await res.json()) as {
          results?: Array<{
            id: string;
            topic_code: string | null;
            difficulty: DifficultyLevel | null;
            id6_code: string | null;
            warning?: string | null;
            valid: boolean;
          }>;
          error?: string;
        };
        if (!res.ok) {
          setError(
            `${data.error || "Lỗi AI phân loại toàn bộ."} (đã xử lý ${Math.min(i, total)}/${total} câu)`,
          );
          return;
        }
        const map = new Map((data.results ?? []).map((r) => [r.id, r]));
        for (const q of chunk) {
          const r = map.get(q.localId);
          if (r?.valid && r.id6_code) {
            updatedCount += 1;
          } else {
            invalidCount += 1;
          }
        }
        setQuestions((prev) =>
          prev.map((q) => {
            const r = map.get(q.localId);
            if (!r) return q;
            if (r.valid && r.id6_code) {
              return {
                ...q,
                topic_code: r.topic_code,
                difficulty: r.difficulty,
                id6_code: r.id6_code,
                ai_warning: null,
              };
            }
            return {
              ...q,
              ai_warning:
                r.warning ||
                "AI chưa trả mã khớp danh sách 79 bài KNTT — vui lòng chọn lại thủ công.",
            };
          }),
        );
        setIsDirty(true);
        setBatchAiProgress({
          label: "AI đang phân loại 79 bài KNTT (cả 4 dạng câu)",
          completed: Math.min(i + chunk.length, total),
          total,
        });
      }
      if (invalidCount > 0) {
        setNotice(
          `AI đã phân loại hợp lệ ${updatedCount}/${total} câu. Có ${invalidCount} câu cần kiểm tra/chọn lại thủ công (đã đánh dấu vàng).`,
        );
      } else {
        setNotice(`AI đã phân loại hợp lệ toàn bộ ${updatedCount}/${total} câu.`);
      }
    } catch {
      setError("Lỗi mạng khi AI phân loại toàn bộ.");
    } finally {
      setBatchAiBusy(false);
      setBatchAiProgress(null);
    }
  }

  async function handleAiSplitSingle(target: QuestionEditable) {
    if (!target.raw_solution?.trim()) return;
    setBusyQuestionAi(target.localId);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/ai/split-steps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questions: [
            {
              id: target.localId,
              type: target.part_type,
              raw_solution: target.raw_solution,
            },
          ],
        }),
      });
      const data = (await res.json()) as {
        results?: Array<{ id: string; steps: SolutionStep[] }>;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Lỗi AI tách bước.");
        return;
      }
      const steps = normalizeSolutionSteps(data.results?.[0]?.steps);
      if (steps.length > 0) {
        setQuestions((prev) =>
          prev.map((q) =>
            q.localId === target.localId ? { ...q, solution_steps: steps } : q,
          ),
        );
        setIsDirty(true);
        setNotice(`Đã tách ${steps.length} bước lời giải bằng AI.`);
      }
    } finally {
      setBusyQuestionAi(null);
    }
  }

  async function handleAiSplitAll() {
    // Skip questions with no raw_solution or already split
    const pending = questions.filter(
      (q) => q.raw_solution?.trim() && q.solution_steps.length === 0,
    );
    if (pending.length === 0) {
      setNotice(
        'Tất cả câu có lời giải đều đã có bước tách (bấm "Tách lại bằng AI" trên từng câu nếu muốn tách lại).',
      );
      return;
    }

    setBatchAiBusy(true);
    setError(null);
    setNotice(null);
    const total = pending.length;
    setBatchAiProgress({
      label: `Đang tách 0/${total} câu`,
      completed: 0,
      total,
    });

    const chunks: QuestionEditable[][] = [];
    for (let i = 0; i < pending.length; i += SPLIT_CHUNK_SIZE) {
      chunks.push(pending.slice(i, i + SPLIT_CHUNK_SIZE));
    }

    let completed = 0;
    let succeededCount = 0;
    let firstError: string | null = null;
    let failedCount = 0;

    try {
      await runWithConcurrency(chunks, SPLIT_CONCURRENCY, async (chunk) => {
        try {
          const res = await fetch("/api/ai/split-steps", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              questions: chunk.map((q) => ({
                id: q.localId,
                type: q.part_type,
                raw_solution: q.raw_solution ?? "",
              })),
            }),
          });
          const data = (await res.json()) as {
            results?: Array<{ id: string; steps: SolutionStep[] }>;
            error?: string;
          };
          if (!res.ok) {
            failedCount += chunk.length;
            if (!firstError) {
              firstError = data.error || "Lỗi AI tách bước.";
            }
            return;
          }

          const map = new Map(
            (data.results ?? []).map((r) => [
              r.id,
              normalizeSolutionSteps(r.steps),
            ]),
          );
          let chunkUpdated = 0;
          for (const q of chunk) {
            const steps = map.get(q.localId);
            if (steps && steps.length > 0) chunkUpdated += 1;
          }
          succeededCount += chunkUpdated;

          // Progressive UI: update this chunk's cards immediately upon arrival
          setQuestions((prev) =>
            prev.map((q) => {
              const steps = map.get(q.localId);
              if (steps && steps.length > 0) {
                return { ...q, solution_steps: steps };
              }
              return q;
            }),
          );
          setIsDirty(true);
        } catch {
          failedCount += chunk.length;
          if (!firstError) {
            firstError = "Lỗi mạng khi gọi AI tách bước.";
          }
        } finally {
          completed += chunk.length;
          setBatchAiProgress({
            label: `Đang tách ${Math.min(completed, total)}/${total} câu`,
            completed: Math.min(completed, total),
            total,
          });
        }
      });

      if (failedCount > 0) {
        setError(
          `${firstError || "Một số lô tách bước bị lỗi."} (Thành công ${succeededCount}/${total} câu, lỗi ${failedCount} câu)`,
        );
      } else {
        setNotice(`AI đã tách bước cho ${succeededCount}/${total} câu.`);
      }
    } finally {
      setBatchAiBusy(false);
      setBatchAiProgress(null);
    }
  }

  function handleJumpToQuestion(localId: string) {
    const scrollNow = () => {
      const el = document.getElementById(`question-card-${localId}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
    const currentlyVisible = visibleEntries.some(
      (entry) => entry.question.localId === localId,
    );
    if (!currentlyVisible) {
      setActiveFilter("all");
      window.setTimeout(scrollNow, 60);
    } else {
      scrollNow();
    }
  }

  function handleOpenFullTexModal() {
    const initial =
      sourceTex.trim() || reconstructTexFromQuestions(questions, title);
    setFullTexDraft(initial);
    setFullTexModalOpen(true);
  }

  function handleReparseFullTex() {
    const parsed = parseTexExam(fullTexDraft);
    if (parsed.questions.length === 0) {
      setError("Không tìm thấy câu hỏi \\begin{ex}...\\end{ex} hợp lệ trong mã .tex.");
      return;
    }

    const updated: QuestionEditable[] = parsed.questions.map((pq, idx) => {
      const prev = questions[idx];
      const keepPrevIdentity = prev && prev.part_type === pq.partType;
      return {
        id: keepPrevIdentity ? prev.id : undefined,
        localId: keepPrevIdentity ? prev.localId : `reparse-${crypto.randomUUID()}`,
        order_index: idx,
        part_type: pq.partType,
        max_points: keepPrevIdentity ? prev.max_points : pq.maxPoints,
        topic_code: pq.topicCode ?? (keepPrevIdentity ? prev.topic_code : null),
        difficulty: pq.difficulty ?? (keepPrevIdentity ? prev.difficulty : null),
        id6_code: pq.id6Code ?? (keepPrevIdentity ? prev.id6_code : null),
        stem: pq.stem,
        image_url: keepPrevIdentity ? prev.image_url : null,
        options: pq.options,
        correct_answer: pq.correctAnswer,
        raw_solution: pq.rawSolution,
        solution_steps: pq.solutionSteps,
        ai_warning: null,
        pdf_page_hint: pq.missingImagePage,
      };
    });

    setSourceTex(fullTexDraft);
    try {
      localStorage.setItem(getSourceTexStorageKey(examId), fullTexDraft);
    } catch {
      // Ignore storage quota errors
    }
    setQuestions(updated);
    setIsDirty(true);
    setFullTexModalOpen(false);
    setNotice(
      `Đã phân tích lại ${updated.length} câu từ mã .tex gốc. Bấm "Lưu nháp" để ghi nhận thay đổi.`,
    );
    toast.success(`Đã phân tích lại ${updated.length} câu từ mã .tex gốc.`);
  }

  function handleDownloadTex(overrideContent?: string) {
    const content =
      overrideContent?.trim() ||
      sourceTex.trim() ||
      reconstructTexFromQuestions(questions, title);
    if (!content) {
      toast.error("Chưa có nội dung mã .tex để tải xuống.");
      return;
    }
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slugifyFilename(title)}.tex`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success("Đã tải file .tex về máy.");
  }

  function handleViewQuestionTex(q: QuestionEditable, idx: number) {
    const rawBlock =
      rawExBlocks.length === questions.length ? rawExBlocks[idx] : null;
    const content = rawBlock ?? reconstructTexFromQuestions([q]);
    setViewTexTarget({
      label: `Mã TeX — Câu #${idx + 1}`,
      content,
    });
  }

  function handleAddQuestion(part: QuestionPartType) {
    const id = `new-${crypto.randomUUID()}`;
    const nextItem: QuestionEditable = {
      localId: id,
      order_index: questions.length,
      part_type: part,
      max_points: DEFAULT_POINTS_BY_PART[part],
      topic_code: null,
      difficulty: null,
      id6_code: null,
      stem: "",
      image_url: null,
      options:
        part === "mcq"
          ? defaultMcqOptions()
          : part === "true_false"
            ? defaultTrueFalseOptions()
            : null,
      correct_answer: part === "mcq" ? "A" : null,
      raw_solution: null,
      solution_steps: [],
      ai_warning: null,
    };
    setQuestions((prev) => [...prev, nextItem]);
    setIsDirty(true);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
        <span>Đang tải trình duyệt &amp; sửa đề thi...</span>
      </div>
    );
  }

  const { counts } = questionMeta;
  const savedTimeLabel = formatTimeHHMM(lastSavedAt);

  const filterPills: Array<{
    key: FilterKey;
    label: string;
    highlightWarning?: boolean;
  }> = [
    { key: "all", label: `Tất cả (${counts.total})` },
    { key: "mcq", label: `Phần I (${counts.mcq})` },
    { key: "true_false", label: `Phần II (${counts.true_false})` },
    { key: "short_answer", label: `Phần III (${counts.short_answer})` },
    { key: "essay", label: `Phần IV (${counts.essay})` },
    {
      key: "missing_image",
      label: `Thiếu hình (${counts.missing_image})`,
      highlightWarning: counts.missing_image > 0,
    },
    { key: "unsplit", label: `Chưa tách bước (${counts.unsplit})` },
    {
      key: "unclassified",
      label: `Chưa phân loại (${counts.unclassified})`,
      highlightWarning: counts.unclassified > 0,
    },
  ];

  return (
    <div className="space-y-4">
      {/* 1. NON-STICKY Top Overview Bar */}
      <section className="rounded-xl border border-border bg-card px-5 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono text-sm font-bold tabular-nums text-primary">
              {counts.total} câu{" "}
              <span className="font-medium text-muted-foreground">
                (P1: {counts.mcq} • P2: {counts.true_false} • P3:{" "}
                {counts.short_answer} • P4: {counts.essay})
              </span>
            </span>

            {isDirty ? (
              <span className="rounded-full border border-warning/40 bg-warning-soft px-3 py-1 text-xs font-semibold text-warning">
                Có thay đổi chưa lưu
              </span>
            ) : savedTimeLabel ? (
              <span className="rounded-full border border-success/30 bg-success-soft px-3 py-1 text-xs font-semibold text-success">
                Đã lưu nháp lúc {savedTimeLabel}
              </span>
            ) : null}

            <button
              type="button"
              onClick={() => setShowSettings((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                showSettings
                  ? "border-primary bg-muted text-primary"
                  : "border-border bg-background text-foreground hover:bg-muted"
              }`}
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cấu hình đề</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {status !== "draft" && (
              <Link
                href={`/teacher/exams/${examId}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted"
              >
                <BarChart3
                  className="h-3.5 w-3.5 text-secondary"
                  aria-hidden="true"
                />
                <span>Thống kê</span>
              </Link>
            )}
            <button
              type="button"
              onClick={handleCloseClick}
              className="inline-flex items-center rounded-lg border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              title="Lưu nháp (Ctrl+S)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-secondary bg-card px-4 py-2 text-xs font-semibold text-secondary transition-colors hover:bg-primary-soft disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Lưu nháp</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave("published")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Xuất bản đề thi</span>
            </button>
          </div>
        </div>

        {/* Collapsible Exam Metadata Panel */}
        {showSettings && (
          <div className="mt-4 space-y-4 border-t border-border pt-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-6">
              <div className="md:col-span-2 lg:col-span-3">
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Tiêu đề đề thi
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setIsDirty(true);
                  }}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Khối lớp
                </label>
                <select
                  value={grade}
                  onChange={(e) => {
                    setGrade(Number(e.target.value) as GradeLevel);
                    setIsDirty(true);
                  }}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                >
                  <option value={10}>Khối 10</option>
                  <option value={11}>Khối 11</option>
                  <option value={12}>Khối 12</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Thời gian (phút)
                </label>
                <input
                  type="number"
                  min={1}
                  max={360}
                  value={durationMinutes}
                  onChange={(e) => {
                    setDurationMinutes(e.target.value);
                    setIsDirty(true);
                  }}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm tabular-nums text-foreground"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Số lượt tối đa
                </label>
                <input
                  type="number"
                  min={1}
                  placeholder="∞"
                  value={maxAttempts}
                  onChange={(e) => {
                    setMaxAttempts(e.target.value);
                    setIsDirty(true);
                  }}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm tabular-nums text-foreground"
                />
              </div>

              <div className="lg:col-span-2">
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Mở đề lúc
                </label>
                <input
                  type="datetime-local"
                  value={openAt}
                  onChange={(e) => {
                    setOpenAt(e.target.value);
                    setIsDirty(true);
                  }}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              <div className="lg:col-span-2">
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Đóng đề lúc
                </label>
                <input
                  type="datetime-local"
                  value={closeAt}
                  onChange={(e) => {
                    setCloseAt(e.target.value);
                    setIsDirty(true);
                  }}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>

              {status === "published" && (
                <div className="flex items-end pb-1 lg:col-span-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave("closed")}
                    className="inline-flex items-center gap-1 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs font-semibold text-warning hover:opacity-90 disabled:opacity-60"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Đóng đề ngay</span>
                  </button>
                </div>
              )}
            </div>

            <ExamPolicyFields
              enableProctoring={enableProctoring}
              maxTabSwitches={maxTabSwitches}
              answerVisibilityMode={answerVisibilityMode}
              answerVisibilityAfterAttempts={answerVisibilityAfterAttempts}
              onEnableProctoringChange={(next) => {
                setEnableProctoring(next);
                setIsDirty(true);
              }}
              onMaxTabSwitchesChange={(next) => {
                setMaxTabSwitches(next);
                setIsDirty(true);
              }}
              onAnswerVisibilityModeChange={(next) => {
                setAnswerVisibilityMode(next);
                setIsDirty(true);
              }}
              onAnswerVisibilityAfterAttemptsChange={(next) => {
                setAnswerVisibilityAfterAttempts(next);
                setIsDirty(true);
              }}
            />
          </div>
        )}
      </section>

      {/* 2. NON-STICKY Filter & Quick Jump Panel */}
      <section className="space-y-3 rounded-xl border border-border bg-card px-5 py-4">
        {/* Row 1: Filter pills + global action buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {filterPills.map((pill) => {
              const selected = activeFilter === pill.key;
              const styleClass = selected
                ? "border-primary bg-primary text-on-primary"
                : pill.highlightWarning
                  ? "border-warning/60 bg-warning-soft text-warning hover:opacity-90"
                  : "border-border bg-background text-foreground hover:bg-muted";
              return (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setActiveFilter(pill.key)}
                  className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${styleClass}`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={batchAiBusy || questions.length === 0}
              onClick={() => void handleAiClassifyAll()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-secondary px-3 py-1.5 text-xs font-semibold text-on-secondary transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {batchAiBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>AI phân loại toàn bộ</span>
            </button>

            <button
              type="button"
              disabled={batchAiBusy || questions.length === 0}
              onClick={() => void handleAiSplitAll()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
              <span>AI tách bước cả đề</span>
            </button>

            <button
              type="button"
              onClick={handleOpenFullTexModal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-secondary/50 bg-card px-3 py-1.5 text-xs font-semibold text-secondary hover:bg-primary-soft"
            >
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sửa toàn bộ mã .tex gốc</span>
            </button>

            <button
              type="button"
              onClick={() => handleDownloadTex()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
            >
              <Download className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <span>Tải file .tex</span>
            </button>
          </div>
        </div>

        {/* Row 2: Quick Jump */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-3">
          <span className="mr-1 text-xs font-semibold text-muted-foreground">
            Nhảy nhanh:
          </span>
          {questions.map((q, idx) => {
            const isWarn =
              questionMeta.missingImageSet.has(q.localId) ||
              questionMeta.unclassifiedSet.has(q.localId);
            return (
              <button
                key={q.localId}
                type="button"
                onClick={() => handleJumpToQuestion(q.localId)}
                title={`Nhảy tới Câu #${idx + 1}${isWarn ? " (cần bổ sung hình/phân loại)" : ""}`}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border font-mono text-xs font-bold tabular-nums transition-colors ${
                  isWarn
                    ? "border-warning/60 bg-warning-soft text-warning hover:bg-warning/20"
                    : "border-success/35 bg-success-soft text-success hover:bg-success/15"
                }`}
              >
                {idx + 1}
              </button>
            );
          })}
        </div>

        {/* Batch AI Progress Bar */}
        {batchAiProgress && (
          <div className="space-y-1 border-t border-border/70 pt-3">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-medium text-primary">
                {batchAiProgress.label}...
              </span>
              <span className="font-mono font-semibold tabular-nums text-secondary">
                {batchAiProgress.completed}/{batchAiProgress.total} câu
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-secondary transition-all duration-300"
                style={{
                  width: `${
                    batchAiProgress.total > 0
                      ? Math.round(
                          (batchAiProgress.completed / batchAiProgress.total) *
                            100,
                        )
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        )}
      </section>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-2.5 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-success/30 bg-success-soft px-4 py-2.5 text-sm text-success">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {/* 3. Question Cards */}
      {visibleEntries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center text-sm text-muted-foreground">
          Không có câu hỏi nào khớp bộ lọc hiện tại.
        </div>
      ) : (
        <div className="space-y-4">
          {visibleEntries.map(({ question: q, originalIndex }) => (
            <ExamQuestionCard
              key={q.localId}
              question={q}
              index={originalIndex}
              defaultGrade={grade}
              isMissingImage={questionMeta.missingImageSet.has(q.localId)}
              busyAi={batchAiBusy || busyQuestionAi === q.localId}
              uploadingImage={uploadingQuestionId === q.localId}
              onChange={(next) => {
                setQuestions((prev) =>
                  prev.map((item) =>
                    item.localId === q.localId ? next : item,
                  ),
                );
                setIsDirty(true);
              }}
              onDelete={() =>
                setDeleteQuestionTarget({
                  localId: q.localId,
                  index: originalIndex,
                })
              }
              onAiClassify={() => void handleAiClassifySingle(q)}
              onAiSplit={() => void handleAiSplitSingle(q)}
              onUploadImage={(file) => void handleUploadImage(q.localId, file)}
              onViewTex={() => handleViewQuestionTex(q, originalIndex)}
              onNotice={(msg) => setNotice(msg)}
              hasPdfSource={Boolean(pdfSession && pdfSession.pages.length > 0)}
              suggestedPdfPage={questionMeta.pdfPageHintMap.get(q.localId) ?? null}
              onOpenPdfCrop={() =>
                setCropModalTarget({
                  localId: q.localId,
                  label: `Câu #${originalIndex + 1}`,
                  suggestedPage:
                    questionMeta.pdfPageHintMap.get(q.localId) ?? null,
                })
              }
            />
          ))}
        </div>
      )}

      {/* Add Question Buttons */}
      <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-card p-4">
        <span className="mr-1 text-xs font-medium text-muted-foreground">
          Thêm câu hỏi mới:
        </span>
        {(Object.keys(PART_TYPE_LABELS) as QuestionPartType[]).map((pt) => (
          <button
            key={pt}
            type="button"
            onClick={() => handleAddQuestion(pt)}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
          >
            <Plus className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
            <span>{PART_TYPE_LABELS[pt]}</span>
          </button>
        ))}
      </div>

      {/* Bottom Save / Publish Action Bar (NON-STICKY) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-5 py-3.5">
        <div className="text-xs">
          {isDirty ? (
            <span className="font-semibold text-warning">
              Có thay đổi chưa lưu — hãy bấm Lưu nháp trước khi rời trang.
            </span>
          ) : savedTimeLabel ? (
            <span className="font-medium text-success">
              Đã lưu nháp lúc {savedTimeLabel}
            </span>
          ) : (
            <span className="text-muted-foreground">
              Tổng cộng {counts.total} câu hỏi
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCloseClick}
            className="inline-flex min-h-[38px] items-center rounded-lg border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted"
          >
            Đóng
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            title="Lưu nháp (Ctrl+S)"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-secondary bg-card px-4 py-2 text-xs font-semibold text-secondary transition-colors hover:bg-primary-soft disabled:opacity-60"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Lưu nháp</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave("published")}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-60"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Xuất bản đề thi</span>
          </button>
        </div>
      </div>

      {/* Compact scroll-to-top button (not a toolbar) */}
      {showScrollTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          aria-label="Cuộn lên đầu trang"
          title="Lên đầu trang"
          className="fixed right-6 bottom-6 z-30 inline-flex h-11 w-11 items-center justify-center rounded-full border border-border bg-card text-primary shadow-md transition-colors hover:bg-muted"
        >
          <ArrowUp className="h-5 w-5" aria-hidden="true" />
        </button>
      )}

      {/* Modal: Sửa toàn bộ mã .tex gốc */}
      {fullTexModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Sửa toàn bộ mã .tex gốc"
        >
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <h2 className="text-base font-bold text-primary">
                Sửa toàn bộ mã .tex gốc
              </h2>
              <button
                type="button"
                onClick={() => setFullTexModalOpen(false)}
                aria-label="Đóng"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <textarea
                rows={18}
                value={fullTexDraft}
                onChange={(e) => setFullTexDraft(e.target.value)}
                className="w-full rounded-lg border border-border bg-background p-3 font-mono text-xs leading-relaxed text-foreground"
              />
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-3">
              <button
                type="button"
                onClick={() => handleDownloadTex(fullTexDraft)}
                className="mr-auto inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted"
              >
                <Download className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>Tải file .tex</span>
              </button>
              <button
                type="button"
                onClick={() => setFullTexModalOpen(false)}
                className="rounded-lg border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleReparseFullTex}
                className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-on-primary hover:bg-primary-hover"
              >
                Phân tích lại đề từ .tex
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Xem mã TeX của 1 câu */}
      {viewTexTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={viewTexTarget.label}
          onClick={() => setViewTexTarget(null)}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <h2 className="text-base font-bold text-primary">
                {viewTexTarget.label}
              </h2>
              <button
                type="button"
                onClick={() => setViewTexTarget(null)}
                aria-label="Đóng"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <pre className="whitespace-pre-wrap break-words rounded-lg border border-border bg-background p-4 font-mono text-xs leading-relaxed text-foreground">
                {viewTexTarget.content}
              </pre>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(viewTexTarget.content);
                  setNotice("Đã sao chép mã TeX vào Clipboard.");
                  toast.success("Đã sao chép mã TeX vào Clipboard.");
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-secondary/40 bg-secondary-soft px-3.5 py-2 text-xs font-semibold text-secondary hover:bg-primary-soft"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sao chép</span>
              </button>
              <button
                type="button"
                onClick={() => setViewTexTarget(null)}
                className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-on-primary hover:bg-primary-hover"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteQuestionTarget)}
        title={
          deleteQuestionTarget
            ? `Xóa Câu #${deleteQuestionTarget.index + 1}?`
            : "Xóa câu hỏi?"
        }
        description="Câu hỏi sẽ bị xóa khỏi bản nháp hiện tại. Bạn vẫn cần bấm Lưu nháp để ghi nhận thay đổi lên máy chủ."
        confirmLabel="Xóa câu hỏi"
        onCancel={() => setDeleteQuestionTarget(null)}
        onConfirm={() => {
          if (!deleteQuestionTarget) return;
          setQuestions((prev) =>
            prev.filter((item) => item.localId !== deleteQuestionTarget.localId),
          );
          setIsDirty(true);
          setDeleteQuestionTarget(null);
          toast.info("Đã xóa câu hỏi khỏi bản nháp.");
        }}
      />

      <ConfirmDeleteModal
        open={leaveConfirmOpen}
        title="Rời trang khi chưa lưu?"
        description="Bạn có thay đổi chưa lưu trong trình duyệt đề. Nếu rời trang ngay, các thay đổi vừa sửa sẽ bị mất."
        confirmLabel="Rời trang"
        onCancel={() => setLeaveConfirmOpen(false)}
        onConfirm={() => {
          setLeaveConfirmOpen(false);
          router.push("/teacher/exams");
        }}
      />

      {pdfSession && pdfSession.pages.length > 0 && (
        <PdfFigureCropModal
          open={Boolean(cropModalTarget)}
          pages={pdfSession.pages}
          initialPageNumber={cropModalTarget?.suggestedPage ?? null}
          questionLabel={cropModalTarget?.label ?? "Câu hỏi"}
          onClose={() => setCropModalTarget(null)}
          onConfirmCrop={async (croppedFile) => {
            if (!cropModalTarget) return;
            await handleUploadImage(cropModalTarget.localId, croppedFile, {
              skipCompress: true,
            });
          }}
        />
      )}
    </div>
  );
}
