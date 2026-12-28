"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Code2,
  Crop,
  ImagePlus,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  DIFFICULTY_LABELS,
  buildId6,
  findLessonByCode,
  getKnttChapters,
  parseId6,
  validateId6,
} from "@/lib/curriculum/kntt";
import { splitSolutionQuick } from "@/lib/latex/steps";
import { MathRenderer } from "@/components/math/MathRenderer";
import type {
  DifficultyLevel,
  GradeLevel,
  McqOptions,
  QuestionPartType,
  TrueFalseOption,
} from "@/types/database";
import type { QuestionEditable } from "./types";
import { DEFAULT_POINTS_BY_PART, PART_TYPE_LABELS } from "./format";
import { SolutionStepsEditor } from "./SolutionStepsEditor";

const PART_BADGE_LABELS: Record<QuestionPartType, string> = {
  mcq: "Phần I • TN 4 PA",
  true_false: "Phần II • Đúng/Sai",
  short_answer: "Phần III • TLN",
  essay: "Phần IV • Tự luận",
};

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

interface ExamQuestionCardProps {
  question: QuestionEditable;
  index: number;
  defaultGrade: GradeLevel;
  isMissingImage: boolean;
  busyAi: boolean;
  uploadingImage: boolean;
  onChange: (next: QuestionEditable) => void;
  onDelete: () => void;
  onAiClassify: () => void;
  onAiSplit: () => void;
  onUploadImage: (file: File) => void;
  onViewTex: () => void;
  onNotice?: (message: string) => void;
  hasPdfSource?: boolean;
  suggestedPdfPage?: number | null;
  onOpenPdfCrop?: () => void;
}

export function ExamQuestionCard({
  question,
  index,
  defaultGrade,
  isMissingImage,
  busyAi,
  uploadingImage,
  onChange,
  onDelete,
  onAiClassify,
  onAiSplit,
  onUploadImage,
  onViewTex,
  onNotice,
  hasPdfSource = false,
  suggestedPdfPage = null,
  onOpenPdfCrop,
}: ExamQuestionCardProps) {
  const [showLatexEditor, setShowLatexEditor] = useState(false);
  const [showSteps, setShowSteps] = useState(
    question.solution_steps.length > 0 || Boolean(question.raw_solution?.trim()),
  );
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [id6Input, setId6Input] = useState(question.id6_code ?? "");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pasteBoxRef = useRef<HTMLDivElement | null>(null);

  // Derive grade / chapter directly from current id6_code or topic_code (2-way sync with AI & parent!)
  const parsedFromId6 = useMemo(
    () => (question.id6_code ? parseId6(question.id6_code) : null),
    [question.id6_code],
  );
  const lessonFromTopic = useMemo(
    () =>
      parsedFromId6?.lesson ??
      (question.topic_code ? findLessonByCode(question.topic_code) : null),
    [parsedFromId6, question.topic_code],
  );

  const [selGrade, setSelGrade] = useState<GradeLevel>(
    lessonFromTopic?.grade ?? defaultGrade,
  );
  const [selChapter, setSelChapter] = useState<number>(
    lessonFromTopic?.chapterNumber ?? 0,
  );

  useEffect(() => {
    setId6Input(question.id6_code ?? "");
    if (lessonFromTopic) {
      setSelGrade(lessonFromTopic.grade);
      setSelChapter(lessonFromTopic.chapterNumber);
    }
  }, [question.id6_code, lessonFromTopic]);

  const chapters = useMemo(() => getKnttChapters(selGrade), [selGrade]);
  const lessonsInChapter = useMemo(() => {
    const grp = chapters.find((c) => c.chapterNumber === selChapter);
    return grp?.lessons ?? [];
  }, [chapters, selChapter]);

  const effectiveGrade: GradeLevel = lessonFromTopic?.grade ?? selGrade;
  const effectiveDifficulty: DifficultyLevel | null =
    parsedFromId6?.difficulty ?? question.difficulty;
  const isUnclassified = !question.id6_code || !validateId6(question.id6_code);
  const hasWarningState =
    isMissingImage || isUnclassified || Boolean(question.ai_warning);

  const id6Valid =
    !id6Input.trim() || validateId6(id6Input.trim().toUpperCase());

  function handleId6Typing(val: string) {
    const upper = val.toUpperCase().slice(0, 6);
    setId6Input(upper);
    if (upper.trim() === "") {
      onChange({
        ...question,
        id6_code: null,
        topic_code: null,
        difficulty: null,
        ai_warning: null,
      });
      return;
    }
    if (validateId6(upper)) {
      const parsed = parseId6(upper);
      if (parsed) {
        setSelGrade(parsed.grade);
        setSelChapter(parsed.chapterNumber);
        onChange({
          ...question,
          id6_code: parsed.id6,
          topic_code: parsed.topicCode,
          difficulty: parsed.difficulty,
          ai_warning: null,
        });
      }
    }
  }

  function handleSelectGrade(nextGrade: GradeLevel) {
    setSelGrade(nextGrade);
    setSelChapter(0);
    setId6Input("");
    onChange({
      ...question,
      topic_code: null,
      id6_code: null,
      ai_warning: null,
    });
  }

  function handleSelectChapter(nextChapter: number) {
    setSelChapter(nextChapter);
    const nextGroup = chapters.find((c) => c.chapterNumber === nextChapter);
    const stillInChapter = nextGroup?.lessons.some(
      (l) => l.code === question.topic_code,
    );
    if (!stillInChapter) {
      setId6Input("");
      onChange({
        ...question,
        topic_code: null,
        id6_code: null,
        ai_warning: null,
      });
    }
  }

  function handleSelectLesson(topicCode: string) {
    if (!topicCode) {
      setId6Input("");
      onChange({
        ...question,
        topic_code: null,
        id6_code: null,
        ai_warning: null,
      });
      return;
    }
    const diff: DifficultyLevel = effectiveDifficulty ?? "B";
    const built = buildId6(topicCode, diff);
    setId6Input(built ?? "");
    onChange({
      ...question,
      topic_code: topicCode,
      difficulty: diff,
      id6_code: built,
      ai_warning: null,
    });
  }

  function handleSelectDifficulty(diff: DifficultyLevel | "") {
    if (diff !== "B" && diff !== "H" && diff !== "V") {
      setId6Input("");
      onChange({
        ...question,
        difficulty: null,
        id6_code: null,
      });
      return;
    }
    if (question.topic_code) {
      const built = buildId6(question.topic_code, diff);
      setId6Input(built ?? "");
      onChange({
        ...question,
        difficulty: diff,
        id6_code: built,
        ai_warning: null,
      });
    } else {
      onChange({ ...question, difficulty: diff });
    }
  }

  function handlePartChange(nextPart: QuestionPartType) {
    let nextOptions: McqOptions | TrueFalseOption[] | null = null;
    let nextAnswer = question.correct_answer;
    if (nextPart === "mcq") {
      nextOptions =
        question.options && !Array.isArray(question.options)
          ? question.options
          : defaultMcqOptions();
      nextAnswer =
        nextAnswer && ["A", "B", "C", "D"].includes(nextAnswer.toUpperCase())
          ? nextAnswer.toUpperCase()
          : "A";
    } else if (nextPart === "true_false") {
      nextOptions = Array.isArray(question.options)
        ? question.options
        : defaultTrueFalseOptions();
      nextAnswer = null;
    } else if (nextPart === "short_answer") {
      nextOptions = null;
    } else {
      nextOptions = null;
      nextAnswer = null;
    }
    onChange({
      ...question,
      part_type: nextPart,
      max_points: DEFAULT_POINTS_BY_PART[nextPart],
      options: nextOptions,
      correct_answer: nextAnswer,
    });
  }

  function handlePasteEvent(e: React.ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          onUploadImage(file);
          return;
        }
      }
    }
  }

  async function handleClipboardButtonClick() {
    pasteBoxRef.current?.focus();
    if (typeof navigator !== "undefined" && navigator.clipboard?.read) {
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imageType = item.types.find((t) => t.startsWith("image/"));
          if (imageType) {
            const blob = await item.getType(imageType);
            const ext = imageType.split("/")[1] || "png";
            const file = new File([blob], `pasted-image.${ext}`, {
              type: imageType,
            });
            onUploadImage(file);
            return;
          }
        }
        onNotice?.("Clipboard chưa có ảnh. Hãy chụp màn hình rồi nhấn Ctrl + V.");
        return;
      } catch {
        // Browser permission fallback
      }
    }
    onNotice?.("Đã focus vào khung — hãy nhấn Ctrl + V để dán ảnh từ Clipboard.");
  }

  function handleDropImage(e: React.DragEvent) {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (file && file.type.startsWith("image/")) {
      onUploadImage(file);
    }
  }

  function handleQuickSplit() {
    if (!question.raw_solution?.trim()) return;
    const nextSteps = splitSolutionQuick(
      question.raw_solution,
      question.part_type,
    );
    onChange({ ...question, solution_steps: nextSteps });
    setShowSteps(true);
    onNotice?.(`Đã tách nhanh ${nextSteps.length} bước lời giải.`);
  }

  const mcqOpts =
    question.part_type === "mcq"
      ? question.options && !Array.isArray(question.options)
        ? question.options
        : defaultMcqOptions()
      : null;

  const tfOpts =
    question.part_type === "true_false"
      ? Array.isArray(question.options)
        ? question.options
        : defaultTrueFalseOptions()
      : null;

  const shouldRenderPastePanel =
    !question.image_url && (isMissingImage || showPasteBox);

  return (
    <article
      id={`question-card-${question.localId}`}
      onPaste={handlePasteEvent}
      className={`space-y-4 rounded-xl border bg-card p-5 transition-colors ${
        hasWarningState ? "border-warning/60" : "border-border"
      }`}
    >
      {/* Hidden file input for selecting question image */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onUploadImage(file);
          e.target.value = "";
        }}
      />

      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-base font-bold tabular-nums text-primary">
            Câu #{index + 1}
          </span>

          <span className="rounded-md bg-muted px-2.5 py-0.5 text-xs font-semibold text-foreground">
            {PART_BADGE_LABELS[question.part_type]}
          </span>

          <span className="rounded-md border border-secondary/25 bg-secondary-soft px-2.5 py-0.5 text-xs font-semibold text-secondary">
            Khối {effectiveGrade}
          </span>

          {effectiveDifficulty ? (
            <span className="rounded-md bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success">
              {DIFFICULTY_LABELS[effectiveDifficulty]}
            </span>
          ) : (
            <span className="rounded-md border border-warning/40 bg-warning-soft px-2.5 py-0.5 text-xs font-semibold text-warning">
              Chưa phân loại
            </span>
          )}

          {question.id6_code && (
            <span className="rounded-md border border-border bg-background px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-primary">
              {question.id6_code}
            </span>
          )}

          {isMissingImage && (
            <span className="inline-flex items-center gap-1 rounded-md border border-warning/40 bg-warning-soft px-2.5 py-0.5 text-xs font-semibold text-warning">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Thiếu hình minh họa</span>
            </span>
          )}

          {question.solution_steps.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Đã tách {question.solution_steps.length} bước</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!question.image_url && hasPdfSource && onOpenPdfCrop && (
            <button
              type="button"
              onClick={onOpenPdfCrop}
              className="inline-flex items-center gap-1 rounded-lg border border-primary/40 bg-primary-soft px-2.5 py-1.5 text-xs font-semibold text-primary hover:opacity-90"
            >
              <Crop className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {suggestedPdfPage
                  ? `Cắt hình PDF (Tr. ${suggestedPdfPage})`
                  : "Cắt hình từ PDF"}
              </span>
            </button>
          )}
          {!question.image_url && (
            <button
              type="button"
              onClick={() => {
                setShowPasteBox(true);
                window.setTimeout(() => pasteBoxRef.current?.focus(), 0);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-secondary/40 bg-secondary-soft px-2.5 py-1.5 text-xs font-semibold text-secondary hover:bg-primary-soft"
            >
              <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>+ Dán hình đề</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowLatexEditor((prev) => !prev)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
              showLatexEditor
                ? "border-primary bg-primary text-on-primary"
                : "border-border bg-card text-foreground hover:bg-muted"
            }`}
          >
            <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{showLatexEditor ? "Đóng sửa LaTeX" : "Sửa LaTeX"}</span>
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="inline-flex items-center gap-1 rounded-lg border border-destructive/30 bg-card px-2.5 py-1.5 text-xs font-semibold text-destructive hover:bg-destructive-soft"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Xóa</span>
          </button>
        </div>
      </div>

      {/* 4 Horizontal Classification Dropdowns */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        <select
          aria-label={`Khối lớp câu ${index + 1}`}
          value={selGrade}
          onChange={(e) => handleSelectGrade(Number(e.target.value) as GradeLevel)}
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs font-medium text-foreground"
        >
          <option value={10}>Khối 10</option>
          <option value={11}>Khối 11</option>
          <option value={12}>Khối 12</option>
        </select>

        <select
          aria-label={`Chương câu ${index + 1}`}
          value={selChapter}
          onChange={(e) => handleSelectChapter(Number(e.target.value))}
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs font-medium text-foreground"
        >
          <option value={0}>-- Chọn chương --</option>
          {chapters.map((ch) => (
            <option key={ch.chapterNumber} value={ch.chapterNumber}>
              Chương {ch.chapterRoman}: {ch.chapterTitle}
            </option>
          ))}
        </select>

        <select
          aria-label={`Bài học câu ${index + 1}`}
          value={question.topic_code ?? ""}
          onChange={(e) => handleSelectLesson(e.target.value)}
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs font-medium text-foreground"
        >
          <option value="">-- Chọn bài học --</option>
          {lessonsInChapter.map((lesson) => (
            <option key={lesson.code} value={lesson.code}>
              Bài {lesson.lessonNumber}: {lesson.title}
            </option>
          ))}
        </select>

        <select
          aria-label={`Mức độ câu ${index + 1}`}
          value={effectiveDifficulty ?? ""}
          onChange={(e) =>
            handleSelectDifficulty(e.target.value as DifficultyLevel | "")
          }
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs font-medium text-foreground"
        >
          <option value="">-- Chọn mức độ --</option>
          {(["B", "H", "V"] as DifficultyLevel[]).map((d) => (
            <option key={d} value={d}>
              {DIFFICULTY_LABELS[d]}
            </option>
          ))}
        </select>
      </div>

      {/* Inline AI Warning Notice if classification didn't match 79 lessons */}
      {question.ai_warning && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning">
          <span>{question.ai_warning}</span>
          <button
            type="button"
            disabled={busyAi}
            onClick={onAiClassify}
            className="inline-flex items-center gap-1 rounded-md border border-warning/40 bg-card px-2.5 py-1 text-[11px] font-semibold text-warning hover:bg-warning-soft disabled:opacity-50"
          >
            {busyAi ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3 w-3" aria-hidden="true" />
            )}
            <span>AI phân loại lại</span>
          </button>
        </div>
      )}

      {/* Stem Display */}
      <div className="text-[15px] leading-relaxed text-foreground">
        {question.stem.trim() ? (
          <MathRenderer content={question.stem} />
        ) : (
          <p className="italic text-muted-foreground">
            (Chưa có nội dung đề bài — bấm &ldquo;Sửa LaTeX&rdquo; để nhập)
          </p>
        )}
      </div>

      {/* Attached Question Image */}
      {question.image_url && (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-background p-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={question.image_url}
            alt={`Hình minh họa câu ${index + 1}`}
            className="max-h-60 rounded-lg border border-border bg-white object-contain"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {hasPdfSource && onOpenPdfCrop && (
              <button
                type="button"
                disabled={uploadingImage}
                onClick={onOpenPdfCrop}
                className="inline-flex items-center gap-1 rounded-lg border border-primary/40 bg-primary-soft px-2.5 py-1.5 text-xs font-semibold text-primary hover:opacity-90 disabled:opacity-50"
              >
                <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cắt hình từ PDF</span>
              </button>
            )}
            <button
              type="button"
              disabled={uploadingImage}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
            >
              {uploadingImage ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Thay ảnh</span>
            </button>
            <button
              type="button"
              onClick={() => onChange({ ...question, image_url: null })}
              className="inline-flex items-center gap-1 rounded-lg border border-destructive/30 bg-card px-2.5 py-1.5 text-xs font-medium text-destructive hover:bg-destructive-soft"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Gỡ ảnh</span>
            </button>
          </div>
        </div>
      )}

      {/* Missing Image Warning & Quick Paste Box */}
      {shouldRenderPastePanel && (
        <div
          ref={pasteBoxRef}
          tabIndex={0}
          onPaste={handlePasteEvent}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={handleDropImage}
          className={`space-y-2 rounded-xl border p-4 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${
            isDragOver
              ? "border-secondary bg-primary-soft"
              : "border-warning/50 bg-warning-soft/80"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-warning">
                Hình vẽ đề bài đang thiếu (Ctrl+V để dán)
              </span>
              <span className="rounded-md bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning">
                Thiếu hình vẽ
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {hasPdfSource && onOpenPdfCrop && (
                <button
                  type="button"
                  disabled={uploadingImage}
                  onClick={onOpenPdfCrop}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-secondary px-3 py-1.5 text-xs font-semibold text-on-secondary hover:opacity-90 disabled:opacity-60"
                >
                  <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {suggestedPdfPage
                      ? `Cắt hình từ PDF (Tr. ${suggestedPdfPage})`
                      : "Cắt hình từ PDF"}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={uploadingImage}
                onClick={() => {
                  void handleClipboardButtonClick();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-60"
              >
                {uploadingImage ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{uploadingImage ? "Đang tải..." : "Dán ảnh (Ctrl+V)"}</span>
              </button>

              <button
                type="button"
                disabled={uploadingImage}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-60"
              >
                <span>Chọn ảnh</span>
              </button>

              <button
                type="button"
                onClick={onViewTex}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
              >
                <span>Xem mã TeX</span>
              </button>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            Chụp hình (Win + Shift + S), bấm vào khung này rồi nhấn{" "}
            <strong className="font-mono text-foreground">Ctrl+V</strong> hoặc kéo
            thả ảnh vào đây (tự nén WebP nền trắng).
          </p>
        </div>
      )}

      {/* Formatted Answer Display by Part Type */}
      {question.part_type === "mcq" && mcqOpts && (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {(["A", "B", "C", "D"] as const).map((letter) => {
            const isCorrect =
              question.correct_answer?.toUpperCase() === letter;
            return (
              <div
                key={letter}
                className={`flex items-start gap-2.5 rounded-xl border p-3 transition-colors ${
                  isCorrect
                    ? "border-success bg-success-soft/75"
                    : "border-border bg-background/50"
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    onChange({ ...question, correct_answer: letter })
                  }
                  title={`Đặt ${letter} là đáp án đúng`}
                  className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold ${
                    isCorrect
                      ? "bg-success text-white"
                      : "border border-border bg-muted text-foreground hover:border-secondary"
                  }`}
                >
                  {letter}
                </button>
                <div className="min-w-0 flex-1 pt-0.5 text-sm text-foreground">
                  <MathRenderer content={mcqOpts[letter] || "—"} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {question.part_type === "true_false" && tfOpts && (
        <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {tfOpts.map((item, optIdx) => (
            <div
              key={item.id}
              className={`flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between ${
                item.answer ? "bg-success-soft/45" : "bg-background/40"
              }`}
            >
              <div className="flex min-w-0 flex-1 items-start gap-2.5 text-sm">
                <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-muted font-mono text-xs font-bold text-primary">
                  {item.id})
                </span>
                <div className="min-w-0 flex-1 text-foreground">
                  <MathRenderer content={item.text || "—"} />
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  const next = tfOpts.map((o, k) =>
                    k === optIdx ? { ...o, answer: !o.answer } : o,
                  );
                  onChange({ ...question, options: next });
                }}
                title="Bấm để đảo Đúng / Sai"
                className={`shrink-0 rounded-md px-3 py-1 text-xs font-semibold ${
                  item.answer
                    ? "bg-success text-white"
                    : "bg-destructive-soft text-destructive border border-destructive/30"
                }`}
              >
                {item.answer ? "Đúng" : "Sai"}
              </button>
            </div>
          ))}
        </div>
      )}

      {question.part_type === "short_answer" && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-success/40 bg-success-soft/60 px-4 py-2.5">
          <span className="text-xs font-semibold text-foreground">
            Đáp số chuẩn:
          </span>
          <span className="font-mono text-sm font-bold tabular-nums text-success">
            {question.correct_answer?.trim() || "Chưa nhập đáp số"}
          </span>
        </div>
      )}

      {question.part_type === "essay" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background px-4 py-2.5 text-xs text-muted-foreground">
          <span>Câu hỏi tự luận (học sinh chụp/nộp ảnh bài làm).</span>
          <span className="font-mono font-semibold tabular-nums text-primary">
            Biểu điểm: {question.max_points} điểm
          </span>
        </div>
      )}

      {/* Collapsible Inline Raw LaTeX Editor */}
      {showLatexEditor && (
        <div className="space-y-3 rounded-xl border border-secondary/40 bg-primary-soft/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-primary">
              Chỉnh sửa trực tiếp dữ liệu LaTeX
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={`Dạng câu ${index + 1}`}
                value={question.part_type}
                onChange={(e) =>
                  handlePartChange(e.target.value as QuestionPartType)
                }
                className="rounded-md border border-border bg-card px-2 py-1 text-xs font-medium text-foreground"
              >
                {(Object.keys(PART_TYPE_LABELS) as QuestionPartType[]).map(
                  (pt) => (
                    <option key={pt} value={pt}>
                      {PART_TYPE_LABELS[pt]}
                    </option>
                  ),
                )}
              </select>

              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <span>Điểm:</span>
                <input
                  type="number"
                  step="0.25"
                  min={0}
                  max={10}
                  value={question.max_points}
                  onChange={(e) =>
                    onChange({
                      ...question,
                      max_points: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-16 rounded-md border border-border bg-card px-2 py-1 font-mono text-xs font-semibold tabular-nums text-foreground"
                />
              </div>

              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <span>ID6:</span>
                <input
                  type="text"
                  maxLength={6}
                  value={id6Input}
                  onChange={(e) => handleId6Typing(e.target.value)}
                  placeholder="2D101B"
                  className={`w-20 rounded-md border bg-card px-2 py-1 font-mono text-xs font-semibold uppercase tabular-nums ${
                    id6Valid
                      ? "border-border text-primary"
                      : "border-destructive text-destructive"
                  }`}
                />
              </div>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-foreground">
              Đề bài (LaTeX)
            </label>
            <textarea
              rows={3}
              value={question.stem}
              onChange={(e) => onChange({ ...question, stem: e.target.value })}
              className="w-full rounded-lg border border-border bg-card p-2.5 font-mono text-xs leading-relaxed text-foreground"
            />
          </div>

          {question.part_type === "mcq" && mcqOpts && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(["A", "B", "C", "D"] as const).map((letter) => (
                <div key={letter} className="flex items-center gap-2">
                  <span className="w-5 font-mono text-xs font-bold text-primary">
                    {letter}.
                  </span>
                  <input
                    type="text"
                    value={mcqOpts[letter]}
                    onChange={(e) =>
                      onChange({
                        ...question,
                        options: { ...mcqOpts, [letter]: e.target.value },
                      })
                    }
                    className="min-w-0 flex-1 rounded-md border border-border bg-card px-2 py-1.5 font-mono text-xs text-foreground"
                  />
                </div>
              ))}
            </div>
          )}

          {question.part_type === "true_false" && tfOpts && (
            <div className="space-y-1.5">
              {tfOpts.map((item, optIdx) => (
                <div key={item.id} className="flex items-center gap-2">
                  <span className="w-5 font-mono text-xs font-bold text-primary">
                    {item.id})
                  </span>
                  <input
                    type="text"
                    value={item.text}
                    onChange={(e) => {
                      const next = tfOpts.map((o, k) =>
                        k === optIdx ? { ...o, text: e.target.value } : o,
                      );
                      onChange({ ...question, options: next });
                    }}
                    className="min-w-0 flex-1 rounded-md border border-border bg-card px-2 py-1.5 font-mono text-xs text-foreground"
                  />
                </div>
              ))}
            </div>
          )}

          {question.part_type === "short_answer" && (
            <div className="flex items-center gap-2">
              <label className="text-xs font-semibold text-foreground">
                Đáp số:
              </label>
              <input
                type="text"
                value={question.correct_answer ?? ""}
                onChange={(e) =>
                  onChange({ ...question, correct_answer: e.target.value })
                }
                placeholder="VD: 1,5 hoặc -2"
                className="w-48 rounded-md border border-border bg-card px-2.5 py-1.5 font-mono text-xs font-semibold text-foreground"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-foreground">
              Lời giải gốc (\loigiai)
            </label>
            <textarea
              rows={3}
              value={question.raw_solution ?? ""}
              onChange={(e) =>
                onChange({ ...question, raw_solution: e.target.value })
              }
              placeholder="Nhập lời giải gốc hoặc để trống..."
              className="w-full rounded-lg border border-border bg-card p-2.5 font-mono text-xs leading-relaxed text-foreground"
            />
          </div>
        </div>
      )}

      {/* Card Footer Toggle for Step-by-Step Solution */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <button
          type="button"
          onClick={() => setShowSteps((prev) => !prev)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary transition-colors hover:text-secondary"
        >
          {showSteps ? (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          )}
          <span>
            {showSteps
              ? "Thu gọn lời giải từng bước"
              : "Xem lời giải từng bước"}
          </span>
        </button>

        <button
          type="button"
          disabled={busyAi || !question.raw_solution?.trim()}
          onClick={() => {
            setShowSteps(true);
            onAiSplit();
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-secondary/40 bg-secondary-soft px-3 py-1.5 text-xs font-semibold text-secondary transition-colors hover:bg-primary-soft disabled:opacity-50"
        >
          {busyAi ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>Tách lại bằng AI</span>
        </button>
      </div>

      {showSteps && (
        <SolutionStepsEditor
          steps={question.solution_steps}
          canSplit={Boolean(question.raw_solution?.trim())}
          busyAi={busyAi}
          onChange={(nextSteps) =>
            onChange({ ...question, solution_steps: nextSteps })
          }
          onAiSplit={onAiSplit}
          onQuickSplit={handleQuickSplit}
          onNotice={onNotice}
        />
      )}
    </article>
  );
}
