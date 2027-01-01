"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Download,
  Edit3,
  FileText,
  FileUp,
  Loader2,
  Send,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { parseTexExam, type ParsedTexExam } from "@/lib/latex/parser";
import {
  mergeExtractedPdfPages,
  type ExtractedPdfPageResult,
} from "@/lib/latex/pdf-merge";
import {
  loadPdfFromFile,
  type LoadedPdfHandle,
  type PdfThumbnailPage,
  type RenderedPdfPage,
} from "@/lib/pdf/client";
import { runWithConcurrency } from "@/lib/async-pool";
import type { AnswerVisibilityMode, SolutionStep } from "@/types/database";
import type { ExamSummary, PaginationMeta } from "./types";
import { formatDateTimeVi, fromDatetimeLocalValue } from "./format";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";
import { ExamPolicyFields } from "./ExamPolicyFields";
import { PaginationBar } from "./PaginationBar";
import { usePdfSession } from "./PdfSessionContext";
import { useToast } from "@/components/ui/ToastProvider";

interface UploadAndDraftsTabProps {
  draftExams: ExamSummary[];
  draftTotal: number;
  pagination: PaginationMeta;
  loading?: boolean;
  onPageChange: (nextPage: number) => void;
  onRefresh: () => Promise<void>;
  onExamUpdated: (examId: string, patch: Partial<ExamSummary>) => void;
  onExamDeleted: (examId: string) => void;
}

type UploadMode = "tex" | "pdf";

const PDF_EXTRACT_CONCURRENCY = 2;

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
  return normalized || "de-thi-pdf";
}

function createClientRequestKey(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function revokePages(pages: RenderedPdfPage[]) {
  for (const page of pages) {
    try {
      URL.revokeObjectURL(page.objectUrl);
    } catch {
      // Ignore revoke errors
    }
  }
}

export function UploadAndDraftsTab({
  draftExams,
  draftTotal,
  pagination,
  loading = false,
  onPageChange,
  onRefresh,
  onExamUpdated,
  onExamDeleted,
}: UploadAndDraftsTabProps) {
  const router = useRouter();
  const { toast } = useToast();
  const { setPdfSession } = usePdfSession();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const pdfHandleRef = useRef<LoadedPdfHandle | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const pendingPdfPagesRef = useRef<RenderedPdfPage[]>([]);
  const transferredToSessionRef = useRef(false);
  const draftRequestKeyRef = useRef<string>("");
  const submittingRef = useRef(false);

  const [uploadMode, setUploadMode] = useState<UploadMode>("tex");
  const [deleteTarget, setDeleteTarget] = useState<ExamSummary | null>(null);

  // Common parsed exam & config states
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

  // PDF extraction states
  const [pdfFilename, setPdfFilename] = useState("");
  const [pdfThumbnails, setPdfThumbnails] = useState<PdfThumbnailPage[]>([]);
  const [selectedPages, setSelectedPages] = useState<Set<number>>(
    () => new Set(),
  );
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [thumbnailProgress, setThumbnailProgress] = useState("");
  const [hasAnswerKey, setHasAnswerKey] = useState(false);
  const [extractingPdf, setExtractingPdf] = useState(false);
  const [extractProgress, setExtractProgress] = useState<{
    done: number;
    total: number;
    label: string;
  } | null>(null);
  const [pendingPdfPagesCount, setPendingPdfPagesCount] = useState(0);

  const [saving, setSaving] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [progressRatio, setProgressRatio] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyExamId, setBusyExamId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      const handle = pdfHandleRef.current;
      pdfHandleRef.current = null;
      if (handle) {
        void handle.destroy();
      }
      if (!transferredToSessionRef.current && pendingPdfPagesRef.current.length > 0) {
        revokePages(pendingPdfPagesRef.current);
        pendingPdfPagesRef.current = [];
      }
    };
  }, []);

  function clearPendingPdfPages() {
    if (pendingPdfPagesRef.current.length > 0) {
      revokePages(pendingPdfPagesRef.current);
      pendingPdfPagesRef.current = [];
    }
    setPendingPdfPagesCount(0);
    transferredToSessionRef.current = false;
  }

  function resetPdfDocument() {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    const handle = pdfHandleRef.current;
    pdfHandleRef.current = null;
    if (handle) {
      void handle.destroy();
    }
    setPdfFilename("");
    setPdfThumbnails([]);
    setSelectedPages(new Set());
    setExtractProgress(null);
    setThumbnailProgress("");
    setExtractingPdf(false);
    clearPendingPdfPages();
  }

  async function handleTexFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setNotice(null);
    clearPendingPdfPages();
    try {
      const raw = await file.text();
      const result = parseTexExam(raw);
      draftRequestKeyRef.current = createClientRequestKey();
      setSourceFilename(file.name);
      setRawTexSource(raw);
      setParsed(result);
      const fallbackTitle = file.name
        .replace(/\.tex$/i, "")
        .replace(/[_-]+/g, " ")
        .trim();
      setTitle(result.title?.trim() || fallbackTitle || "Đề thi thử mới");
    } catch {
      setError("Không thể phân tích file .tex. Vui lòng kiểm tra mã nguồn.");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handlePdfFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setNotice(null);
    setParsed(null);
    setRawTexSource("");
    setSourceFilename("");
    draftRequestKeyRef.current = "";
    resetPdfDocument();

    setLoadingPdf(true);
    setThumbnailProgress("Đang đọc cấu trúc file PDF...");
    try {
      const handle = await loadPdfFromFile(file);
      pdfHandleRef.current = handle;
      setPdfFilename(file.name);

      if (handle.numPages <= 0) {
        setError("File PDF không có trang nào.");
        return;
      }

      const thumbs = await handle.renderThumbnails((done, total) => {
        setThumbnailProgress(`Đang tạo ảnh xem trước (${done}/${total} trang)...`);
      });

      setPdfThumbnails(thumbs);
      setSelectedPages(new Set(thumbs.map((t) => t.pageNumber)));
      const fallbackTitle = file.name
        .replace(/\.pdf$/i, "")
        .replace(/[_-]+/g, " ")
        .trim();
      setTitle(fallbackTitle || "Đề thi thử PDF");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Không thể đọc file PDF. Vui lòng kiểm tra lại tệp.",
      );
      resetPdfDocument();
    } finally {
      setLoadingPdf(false);
      setThumbnailProgress("");
      if (pdfInputRef.current) pdfInputRef.current.value = "";
    }
  }

  function togglePageSelection(pageNumber: number) {
    setSelectedPages((prev) => {
      const next = new Set(prev);
      if (next.has(pageNumber)) next.delete(pageNumber);
      else next.add(pageNumber);
      return next;
    });
  }

  async function handleExtractPdf() {
    const handle = pdfHandleRef.current;
    if (!handle) {
      setError("Vui lòng chọn file .pdf trước khi trích xuất.");
      return;
    }

    const orderedPages = Array.from(selectedPages).sort((a, b) => a - b);
    if (orderedPages.length === 0) {
      setError("Vui lòng chọn ít nhất 1 trang PDF để trích xuất.");
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setError(null);
    setNotice(null);
    setParsed(null);
    setRawTexSource("");
    clearPendingPdfPages();
    setExtractingPdf(true);

    const total = orderedPages.length;
    let doneCount = 0;
    let activePageLabel = orderedPages[0];
    setExtractProgress({
      done: 0,
      total,
      label: `Đang chuẩn bị trang ${activePageLabel} (0/${total})...`,
    });

    const renderedPages: RenderedPdfPage[] = [];
    const extractedResults: ExtractedPdfPageResult[] = [];
    let firstError: string | null = null;

    try {
      await runWithConcurrency(
        orderedPages,
        PDF_EXTRACT_CONCURRENCY,
        async (pageNumber) => {
          if (controller.signal.aborted) return;

          activePageLabel = pageNumber;
          setExtractProgress({
            done: doneCount,
            total,
            label: `Đang trích xuất trang ${pageNumber}/${total}...`,
          });

          const rendered = await handle.renderPageHighRes(pageNumber);
          if (controller.signal.aborted) {
            URL.revokeObjectURL(rendered.objectUrl);
            return;
          }

          renderedPages.push({
            pageNumber: rendered.pageNumber,
            width: rendered.width,
            height: rendered.height,
            blob: rendered.blob,
            objectUrl: rendered.objectUrl,
          });

          const res = await fetch("/api/ai/extract-pdf", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              pageNumber,
              imageBase64: rendered.base64,
              mimeType: rendered.mimeType,
              hasAnswerKey,
            }),
          });

          const data = (await res.json().catch(() => ({}))) as {
            texContent?: string;
            detectedTitle?: string | null;
            startsWithContinuation?: boolean;
            endsIncomplete?: boolean;
            error?: string;
          };

          if (!res.ok) {
            throw new Error(
              data.error ||
                `Không thể trích xuất trang ${pageNumber}. Vui lòng thử lại.`,
            );
          }

          extractedResults.push({
            pageNumber,
            texContent: data.texContent ?? "",
            detectedTitle: data.detectedTitle ?? null,
            startsWithContinuation: Boolean(data.startsWithContinuation),
            endsIncomplete: Boolean(data.endsIncomplete),
          });

          doneCount += 1;
          setExtractProgress({
            done: doneCount,
            total,
            label:
              doneCount < total
                ? `Đang trích xuất trang ${doneCount + 1}/${total}...`
                : `Đã hoàn tất trích xuất ${total}/${total} trang`,
          });
        },
      );

      if (controller.signal.aborted) {
        revokePages(renderedPages);
        setNotice("Đã hủy quá trình trích xuất PDF.");
        return;
      }

      const sortedRendered = renderedPages.sort(
        (a, b) => a.pageNumber - b.pageNumber,
      );
      pendingPdfPagesRef.current = sortedRendered;
      transferredToSessionRef.current = false;
      setPendingPdfPagesCount(sortedRendered.length);

      const { mergedTex, title: detectedTitle } =
        mergeExtractedPdfPages(extractedResults);
      const parsedExam = parseTexExam(mergedTex);

      draftRequestKeyRef.current = createClientRequestKey();
      setSourceFilename(pdfFilename);
      setRawTexSource(mergedTex);
      setParsed(parsedExam);

      const fallbackTitle = pdfFilename
        .replace(/\.pdf$/i, "")
        .replace(/[_-]+/g, " ")
        .trim();
      setTitle(
        detectedTitle?.trim() ||
          parsedExam.title?.trim() ||
          fallbackTitle ||
          "Đề thi thử từ PDF",
      );

      const missingImageTotal = parsedExam.questions.filter(
        (q) => q.needsImage,
      ).length;

      if (parsedExam.questions.length === 0) {
        setError(
          "AI đã đọc xong nhưng chưa phát hiện khối câu hỏi \\begin{ex}...\\end{ex}. Bạn có thể tải file .tex về để kiểm tra hoặc thử chọn lại trang.",
        );
      } else {
        const msg =
          missingImageTotal > 0
            ? `Đã trích xuất ${parsedExam.questions.length} câu hỏi từ ${total} trang PDF (${missingImageTotal} câu có gợi ý cắt hình vẽ trực tiếp trong trình duyệt đề).`
            : `Đã trích xuất ${parsedExam.questions.length} câu hỏi từ ${total} trang PDF. Kiểm tra lại cấu hình rồi bấm lưu bản nháp.`;
        setNotice(msg);
        toast.success(
          `Đã trích xuất ${parsedExam.questions.length} câu từ PDF!`,
        );
      }
    } catch (err) {
      revokePages(renderedPages);
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
        setNotice("Đã hủy quá trình trích xuất PDF.");
        return;
      }
      firstError =
        err instanceof Error
          ? err.message
          : "Lỗi kết nối khi trích xuất đề PDF.";
      setError(firstError);
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setExtractingPdf(false);
      setExtractProgress(null);
    }
  }

  function handleCancelExtraction() {
    abortControllerRef.current?.abort();
  }

  function handleDownloadCurrentTex() {
    if (!rawTexSource.trim()) {
      toast.error("Chưa có nội dung mã .tex để tải.");
      return;
    }
    const blob = new Blob([rawTexSource], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slugifyFilename(title || sourceFilename)}.tex`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success("Đã tải file .tex về máy.");
  }

  async function handleCreateDraft(e: React.FormEvent) {
    e.preventDefault();
    if (submittingRef.current) return;
    if (!parsed || parsed.questions.length === 0) {
      setError("Vui lòng chọn file .tex hoặc trích xuất .pdf có ít nhất 1 câu hỏi hợp lệ.");
      return;
    }
    if (!title.trim()) {
      setError("Vui lòng nhập tiêu đề đề thi.");
      return;
    }

    // Giữ ổn định clientRequestKey cho cùng 1 bản đề nháp để retry/bấm lại không tạo bản sao
    if (!draftRequestKeyRef.current) {
      draftRequestKeyRef.current = createClientRequestKey();
    }
    const clientRequestKey = draftRequestKeyRef.current;

    submittingRef.current = true;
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
          clientRequestKey,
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
        deduplicated?: boolean;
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

      // Hand off rendered PDF page images strictly via RAM context (never localStorage)
      if (pendingPdfPagesRef.current.length > 0) {
        transferredToSessionRef.current = true;
        setPdfSession(data.exam.id, {
          filename: pdfFilename || sourceFilename || "exam.pdf",
          pages: pendingPdfPagesRef.current,
        });
        pendingPdfPagesRef.current = [];
        setPendingPdfPagesCount(0);
      }

      draftRequestKeyRef.current = "";
      setParsed(null);
      setSourceFilename("");
      setRawTexSource("");
      setTitle("");
      await onRefresh();
      router.push(`/teacher/exams/${data.exam.id}/edit`);
    } catch {
      setError("Lỗi mạng khi lưu đề thi.");
    } finally {
      submittingRef.current = false;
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

  const allPagesSelected =
    pdfThumbnails.length > 0 && selectedPages.size === pdfThumbnails.length;

  return (
    <div className="space-y-6">
      {/* Upload & Configure Form */}
      <form
        onSubmit={handleCreateDraft}
        className="space-y-5 rounded-xl border border-border bg-card p-5"
      >
        {/* Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Chọn nguồn đề thi"
            className="inline-flex flex-wrap rounded-lg border border-border bg-muted p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={uploadMode === "tex"}
              disabled={extractingPdf || saving}
              onClick={() => {
                setUploadMode("tex");
                setError(null);
                setNotice(null);
              }}
              className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors ${
                uploadMode === "tex"
                  ? "bg-card text-primary shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <FileText className="h-4 w-4" aria-hidden="true" />
              <span>Tải file .tex (ex_test)</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={uploadMode === "pdf"}
              disabled={extractingPdf || saving}
              onClick={() => {
                setUploadMode("pdf");
                setError(null);
                setNotice(null);
              }}
              className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors ${
                uploadMode === "pdf"
                  ? "bg-card text-primary shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <FileUp className="h-4 w-4" aria-hidden="true" />
              <span>Tải file .pdf (AI trích xuất sang .tex)</span>
            </button>
          </div>

          {uploadMode === "tex" ? (
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-secondary px-4 py-2 text-sm font-medium text-on-secondary transition-opacity hover:opacity-90">
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>{sourceFilename && !pdfFilename ? "Đổi file .tex" : "Chọn file .tex"}</span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".tex,text/plain"
                onChange={handleTexFile}
                className="hidden"
              />
            </label>
          ) : (
            <label
              className={`inline-flex items-center gap-2 rounded-lg bg-secondary px-4 py-2 text-sm font-medium text-on-secondary transition-opacity ${
                extractingPdf || loadingPdf
                  ? "cursor-not-allowed opacity-60"
                  : "cursor-pointer hover:opacity-90"
              }`}
            >
              <FileUp className="h-4 w-4" aria-hidden="true" />
              <span>{pdfFilename ? "Đổi file .pdf" : "Chọn file .pdf"}</span>
              <input
                ref={pdfInputRef}
                type="file"
                accept="application/pdf,.pdf"
                disabled={extractingPdf || loadingPdf}
                onChange={handlePdfFile}
                className="hidden"
              />
            </label>
          )}
        </div>

        {/* PDF Thumbnail Picker & Extract Controls */}
        {uploadMode === "pdf" && (
          <div className="space-y-4">
            {loadingPdf && (
              <div className="flex items-center gap-2.5 rounded-lg border border-secondary/30 bg-primary-soft px-4 py-3 text-sm text-primary">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>{thumbnailProgress || "Đang xử lý file PDF..."}</span>
              </div>
            )}

            {!loadingPdf && pdfThumbnails.length === 0 && (
              <div className="rounded-xl border border-dashed border-border bg-background p-6 text-center">
                <FileUp
                  className="mx-auto mb-2 h-7 w-7 text-secondary"
                  aria-hidden="true"
                />
                <p className="text-sm font-medium text-foreground">
                  Chọn file đề thi .pdf để xem trước từng trang và trích xuất sang
                  mã .tex bằng AI
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  PDF được render trực tiếp trên trình duyệt (chống lỗi 413/504),
                  có thể chọn bỏ trang bìa hoặc trang thừa trước khi trích xuất.
                </p>
              </div>
            )}

            {pdfThumbnails.length > 0 && (
              <div className="space-y-4 rounded-xl border border-border bg-background p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <FileText
                      className="h-4 w-4 text-primary"
                      aria-hidden="true"
                    />
                    <span className="font-semibold text-foreground">
                      {pdfFilename}
                    </span>
                    <span className="rounded-full bg-secondary-soft px-2.5 py-0.5 font-mono font-semibold tabular-nums text-secondary">
                      Đã chọn {selectedPages.size}/{pdfThumbnails.length} trang
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={extractingPdf}
                      onClick={() =>
                        setSelectedPages(
                          new Set(pdfThumbnails.map((t) => t.pageNumber)),
                        )
                      }
                      className="rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
                    >
                      Chọn tất cả
                    </button>
                    <button
                      type="button"
                      disabled={extractingPdf || selectedPages.size === 0}
                      onClick={() => setSelectedPages(new Set())}
                      className="rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
                    >
                      Bỏ chọn tất cả
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {pdfThumbnails.map((thumb) => {
                    const checked = selectedPages.has(thumb.pageNumber);
                    return (
                      <label
                        key={thumb.pageNumber}
                        className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-lg border bg-card transition-colors ${
                          checked
                            ? "border-primary ring-1 ring-primary/30"
                            : "border-border opacity-70 hover:opacity-100"
                        } ${extractingPdf ? "pointer-events-none" : ""}`}
                      >
                        <div className="flex aspect-[1/1.414] items-center justify-center bg-white p-1.5">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={thumb.thumbnailDataUrl}
                            alt={`Xem trước trang ${thumb.pageNumber}`}
                            className="max-h-full max-w-full object-contain"
                          />
                        </div>
                        <div className="flex items-center justify-between border-t border-border bg-card px-2.5 py-1.5 text-xs">
                          <span className="font-mono font-semibold tabular-nums text-foreground">
                            Trang {thumb.pageNumber}
                          </span>
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={extractingPdf}
                            onChange={() =>
                              togglePageSelection(thumb.pageNumber)
                            }
                            aria-label={`Chọn trang ${thumb.pageNumber}`}
                            className="h-4 w-4 rounded border-border accent-primary"
                          />
                        </div>
                      </label>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground sm:text-sm">
                    <input
                      type="checkbox"
                      checked={hasAnswerKey}
                      disabled={extractingPdf}
                      onChange={(e) => setHasAnswerKey(e.target.checked)}
                      className="h-4 w-4 rounded border-border accent-primary"
                    />
                    <span>
                      Đề PDF có sẵn đáp án (tô đậm/gạch chân/bảng đáp án) hoặc
                      lời giải
                    </span>
                  </label>

                  <div className="flex items-center gap-2">
                    {extractingPdf ? (
                      <button
                        type="button"
                        onClick={handleCancelExtraction}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/40 bg-destructive-soft px-4 py-2 text-xs font-semibold text-destructive hover:opacity-90"
                      >
                        <Ban className="h-4 w-4" aria-hidden="true" />
                        <span>Hủy</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={selectedPages.size === 0 || saving}
                        onClick={() => void handleExtractPdf()}
                        className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-50"
                      >
                        <Sparkles className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {parsed && pendingPdfPagesCount > 0
                            ? "Trích xuất lại PDF"
                            : `Bắt đầu trích xuất (${allPagesSelected ? "tất cả " : ""}${selectedPages.size} trang)`}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {extractingPdf && extractProgress && (
                  <div className="space-y-1.5 rounded-lg border border-secondary/30 bg-primary-soft/70 px-4 py-3">
                    <div className="flex items-center justify-between gap-2 text-xs text-primary">
                      <span className="inline-flex items-center gap-2 font-medium">
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin text-secondary"
                          aria-hidden="true"
                        />
                        {extractProgress.label}
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-secondary">
                        {extractProgress.total > 0
                          ? Math.round(
                              (extractProgress.done / extractProgress.total) *
                                100,
                            )
                          : 0}
                        %
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white">
                      <div
                        className="h-full rounded-full bg-secondary transition-all duration-300"
                        style={{
                          width: `${
                            extractProgress.total > 0
                              ? Math.max(
                                  6,
                                  Math.round(
                                    (extractProgress.done /
                                      extractProgress.total) *
                                      100,
                                  ),
                                )
                              : 10
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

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
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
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
                {pendingPdfPagesCount > 0 && (
                  <span className="rounded-full border border-primary/30 bg-primary-soft px-2.5 py-0.5 font-mono font-semibold tabular-nums text-primary">
                    Nguồn cắt hình: {pendingPdfPagesCount} trang PDF
                  </span>
                )}
              </div>

              {rawTexSource.trim() && (
                <button
                  type="button"
                  onClick={handleDownloadCurrentTex}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted"
                >
                  <Download className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  <span>Tải file .tex</span>
                </button>
              )}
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
                  setRawTexSource("");
                  setTitle("");
                  clearPendingPdfPages();
                }}
                className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
              >
                Hủy bỏ
              </button>
              <button
                type="submit"
                disabled={saving || parsed.questions.length === 0}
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
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-foreground">
            Đề thi chờ duyệt ({draftTotal})
          </h2>
          {loading && draftExams.length > 0 && (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Đang cập nhật...</span>
            </span>
          )}
        </div>

        {loading && draftExams.length === 0 ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-border bg-card py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Đang tải đề thi chờ duyệt...</span>
          </div>
        ) : draftExams.length === 0 ? (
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

        <PaginationBar
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          itemLabel="đề nháp"
          loading={loading}
          onPageChange={onPageChange}
        />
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
