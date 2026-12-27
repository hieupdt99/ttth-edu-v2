"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Eye,
  EyeOff,
  ImagePlus,
  Loader2,
  Lock,
  Plus,
  Save,
  Scissors,
  Send,
  Sparkles,
  Trash2,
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
import { splitSolutionQuick } from "@/lib/latex/parser";
import { MathRenderer } from "@/components/math/MathRenderer";
import type {
  DifficultyLevel,
  ExamStatus,
  GradeLevel,
  McqOptions,
  QuestionPartType,
  TrueFalseOption,
} from "@/types/database";
import type { QuestionEditable } from "./types";
import {
  DEFAULT_POINTS_BY_PART,
  PART_TYPE_LABELS,
  fromDatetimeLocalValue,
  toDatetimeLocalValue,
} from "./format";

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
  solution_steps: string[] | null;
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

function QuestionCard({
  question,
  index,
  defaultGrade,
  onChange,
  onDelete,
  onAiClassify,
  onAiSplit,
  busyAi,
  uploadingImage,
  onUploadImage,
}: {
  question: QuestionEditable;
  index: number;
  defaultGrade: GradeLevel;
  onChange: (next: QuestionEditable) => void;
  onDelete: () => void;
  onAiClassify: () => void;
  onAiSplit: () => void;
  busyAi: boolean;
  uploadingImage: boolean;
  onUploadImage: (file: File) => void;
}) {
  const [showPreview, setShowPreview] = useState(true);
  const [id6Input, setId6Input] = useState(question.id6_code ?? "");

  // Derived cascading selector state from topic_code / difficulty
  const parsedLesson = useMemo(
    () => (question.topic_code ? findLessonByCode(question.topic_code) : null),
    [question.topic_code],
  );
  const [selGrade, setSelGrade] = useState<GradeLevel>(
    parsedLesson?.grade ?? defaultGrade,
  );
  const [selChapter, setSelChapter] = useState<number>(
    parsedLesson?.chapterNumber ?? 0,
  );

  // Keep 2-way sync when parent updates id6_code (e.g., from AI classify)
  useEffect(() => {
    setId6Input(question.id6_code ?? "");
    const lesson = question.topic_code
      ? findLessonByCode(question.topic_code)
      : null;
    if (lesson) {
      setSelGrade(lesson.grade);
      setSelChapter(lesson.chapterNumber);
    }
  }, [question.id6_code, question.topic_code]);

  const chapters = useMemo(() => getKnttChapters(selGrade), [selGrade]);
  const lessonsInChapter = useMemo(() => {
    const grp = chapters.find((c) => c.chapterNumber === selChapter);
    return grp?.lessons ?? [];
  }, [chapters, selChapter]);

  const id6Valid =
    !id6Input.trim() || validateId6(id6Input.trim().toUpperCase());

  function handleId6Typing(val: string) {
    const upper = val.toUpperCase().slice(0, 6);
    setId6Input(upper);
    if (upper.trim() === "") {
      onChange({ ...question, id6_code: null, topic_code: null, difficulty: null });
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
        });
      }
    }
  }

  function handleSelectLesson(topicCode: string) {
    if (!topicCode) {
      setId6Input("");
      onChange({ ...question, topic_code: null, id6_code: null });
      return;
    }
    const diff: DifficultyLevel = question.difficulty ?? "B";
    const built = buildId6(topicCode, diff);
    setId6Input(built ?? "");
    onChange({
      ...question,
      topic_code: topicCode,
      difficulty: diff,
      id6_code: built,
    });
  }

  function handleSelectDifficulty(diff: DifficultyLevel) {
    if (question.topic_code) {
      const built = buildId6(question.topic_code, diff);
      setId6Input(built ?? "");
      onChange({ ...question, difficulty: diff, id6_code: built });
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

  function handlePasteImage(e: React.ClipboardEvent) {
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

  function handleQuickSplit() {
    if (!question.raw_solution?.trim()) return;
    const steps = splitSolutionQuick(question.raw_solution);
    onChange({ ...question, solution_steps: steps });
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

  return (
    <article
      onPaste={handlePasteImage}
      className="space-y-4 rounded-xl border border-border bg-card p-5"
    >
      {/* Question Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-lg bg-primary px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-on-primary">
            Câu {index + 1}
          </span>
          <select
            aria-label={`Loại câu hỏi ${index + 1}`}
            value={question.part_type}
            onChange={(e) =>
              handlePartChange(e.target.value as QuestionPartType)
            }
            className="rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground"
          >
            {(Object.keys(PART_TYPE_LABELS) as QuestionPartType[]).map((pt) => (
              <option key={pt} value={pt}>
                {PART_TYPE_LABELS[pt]}
              </option>
            ))}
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
              className="w-16 rounded-md border border-border bg-background px-2 py-1 font-mono text-xs font-semibold tabular-nums text-foreground"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busyAi}
            onClick={onAiClassify}
            className="inline-flex items-center gap-1 rounded-lg border border-secondary/40 bg-sky-50 px-2.5 py-1 text-xs font-medium text-primary hover:bg-sky-100 disabled:opacity-50"
          >
            {busyAi ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
            )}
            <span>AI phân loại</span>
          </button>
          <button
            type="button"
            onClick={() => setShowPreview((p) => !p)}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted"
          >
            {showPreview ? (
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{showPreview ? "Ẩn xem trước" : "Xem trước"}</span>
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label={`Xóa câu ${index + 1}`}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-destructive hover:bg-destructive-soft"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Cascading KNTT 79-Lesson Selector <-> 6-char ID (2-way sync) */}
      <div className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-background p-3 sm:grid-cols-2 lg:grid-cols-12">
        <div className="lg:col-span-2">
          <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
            Khối
          </label>
          <select
            value={selGrade}
            onChange={(e) => {
              const g = Number(e.target.value) as GradeLevel;
              setSelGrade(g);
              setSelChapter(0);
            }}
            className="w-full rounded-md border border-border bg-card px-2 py-1.5 text-xs text-foreground"
          >
            <option value={10}>Lớp 10</option>
            <option value={11}>Lớp 11</option>
            <option value={12}>Lớp 12</option>
          </select>
        </div>

        <div className="lg:col-span-3">
          <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
            Chương
          </label>
          <select
            value={selChapter}
            onChange={(e) => setSelChapter(Number(e.target.value))}
            className="w-full rounded-md border border-border bg-card px-2 py-1.5 text-xs text-foreground"
          >
            <option value={0}>-- Chọn chương --</option>
            {chapters.map((ch) => (
              <option key={ch.chapterNumber} value={ch.chapterNumber}>
                Chương {ch.chapterRoman}: {ch.chapterTitle}
              </option>
            ))}
          </select>
        </div>

        <div className="lg:col-span-3">
          <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
            Bài học (KNTT)
          </label>
          <select
            value={question.topic_code ?? ""}
            onChange={(e) => handleSelectLesson(e.target.value)}
            className="w-full rounded-md border border-border bg-card px-2 py-1.5 text-xs text-foreground"
          >
            <option value="">-- Chọn bài --</option>
            {lessonsInChapter.map((lesson) => (
              <option key={lesson.code} value={lesson.code}>
                {lesson.code} — {lesson.title}
              </option>
            ))}
          </select>
        </div>

        <div className="lg:col-span-2">
          <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
            Mức độ
          </label>
          <select
            value={question.difficulty ?? ""}
            onChange={(e) => {
              const v = e.target.value as DifficultyLevel | "";
              if (v === "B" || v === "H" || v === "V") {
                handleSelectDifficulty(v);
              }
            }}
            className="w-full rounded-md border border-border bg-card px-2 py-1.5 text-xs text-foreground"
          >
            <option value="">-- Mức độ --</option>
            {(["B", "H", "V"] as DifficultyLevel[]).map((d) => (
              <option key={d} value={d}>
                {d} — {DIFFICULTY_LABELS[d]}
              </option>
            ))}
          </select>
        </div>

        <div className="lg:col-span-2">
          <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
            Mã ID 6 ký tự
          </label>
          <input
            type="text"
            maxLength={6}
            value={id6Input}
            onChange={(e) => handleId6Typing(e.target.value)}
            placeholder="2D101B"
            className={`w-full rounded-md border bg-card px-2 py-1.5 font-mono text-xs font-semibold uppercase tabular-nums ${
              id6Valid
                ? "border-border text-primary"
                : "border-destructive text-destructive"
            }`}
          />
          {!id6Valid && (
            <p className="mt-0.5 text-[10px] text-destructive">Mã không hợp lệ</p>
          )}
        </div>
      </div>

      {/* Stem + Live MathRenderer Preview */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className={showPreview ? "" : "lg:col-span-2"}>
          <div className="mb-1 flex items-center justify-between">
            <label className="text-xs font-medium text-foreground">
              Nội dung câu hỏi (dán Ctrl+V ảnh trực tiếp vào thẻ để tải lên)
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-muted">
              {uploadingImage ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <ImagePlus className="h-3 w-3 text-secondary" aria-hidden="true" />
              )}
              <span>Tải ảnh đề</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onUploadImage(file);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
          <textarea
            rows={4}
            value={question.stem}
            onChange={(e) => onChange({ ...question, stem: e.target.value })}
            className="w-full rounded-lg border border-border bg-background p-2.5 font-mono text-xs leading-relaxed text-foreground"
          />
        </div>

        {showPreview && (
          <div className="rounded-lg border border-border bg-background p-3">
            <p className="mb-1 text-[11px] font-medium text-muted-foreground">
              Xem trước KaTeX
            </p>
            <div className="text-sm leading-relaxed text-foreground">
              <MathRenderer content={question.stem} />
            </div>
          </div>
        )}
      </div>

      {/* Attached Question Image */}
      {question.image_url && (
        <div className="flex items-start gap-3 rounded-lg border border-border bg-background p-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={question.image_url}
            alt={`Hình câu ${index + 1}`}
            className="max-h-36 rounded border border-border bg-white object-contain"
          />
          <button
            type="button"
            onClick={() => onChange({ ...question, image_url: null })}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-destructive hover:bg-destructive-soft"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Gỡ ảnh</span>
          </button>
        </div>
      )}

      {/* Part-specific Options & Correct Answer */}
      {question.part_type === "mcq" && mcqOpts && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {(["A", "B", "C", "D"] as const).map((letter) => {
            const isCorrect =
              question.correct_answer?.toUpperCase() === letter;
            return (
              <div
                key={letter}
                className={`flex items-center gap-2 rounded-lg border p-2 ${
                  isCorrect
                    ? "border-success bg-success-soft/50"
                    : "border-border bg-background"
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    onChange({ ...question, correct_answer: letter })
                  }
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md font-mono text-xs font-bold ${
                    isCorrect
                      ? "bg-success text-white"
                      : "bg-card text-foreground border border-border"
                  }`}
                  title={`Chọn ${letter} là đáp án đúng`}
                >
                  {letter}
                </button>
                <input
                  type="text"
                  value={mcqOpts[letter]}
                  onChange={(e) =>
                    onChange({
                      ...question,
                      options: { ...mcqOpts, [letter]: e.target.value },
                    })
                  }
                  placeholder={`Phương án ${letter}`}
                  className="min-w-0 flex-1 rounded-md border border-border bg-card px-2 py-1 font-mono text-xs text-foreground"
                />
              </div>
            );
          })}
        </div>
      )}

      {question.part_type === "true_false" && tfOpts && (
        <div className="space-y-2">
          {tfOpts.map((item, optIdx) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background p-2"
            >
              <span className="w-6 text-center font-mono text-xs font-bold text-primary">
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
                placeholder={`Mệnh đề ${item.id}`}
                className="min-w-[200px] flex-1 rounded-md border border-border bg-card px-2.5 py-1.5 font-mono text-xs text-foreground"
              />
              <button
                type="button"
                onClick={() => {
                  const next = tfOpts.map((o, k) =>
                    k === optIdx ? { ...o, answer: true } : o,
                  );
                  onChange({ ...question, options: next });
                }}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  item.answer
                    ? "bg-success text-white"
                    : "border border-border bg-card text-muted-foreground"
                }`}
              >
                Đúng
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = tfOpts.map((o, k) =>
                    k === optIdx ? { ...o, answer: false } : o,
                  );
                  onChange({ ...question, options: next });
                }}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  !item.answer
                    ? "bg-destructive text-white"
                    : "border border-border bg-card text-muted-foreground"
                }`}
              >
                Sai
              </button>
            </div>
          ))}
        </div>
      )}

      {question.part_type === "short_answer" && (
        <div className="flex items-center gap-3">
          <label className="text-xs font-semibold text-foreground">
            Đáp án ngắn chuẩn:
          </label>
          <input
            type="text"
            value={question.correct_answer ?? ""}
            onChange={(e) =>
              onChange({ ...question, correct_answer: e.target.value })
            }
            placeholder="Ví dụ: 1,5 hoặc -2"
            className="w-48 rounded-lg border border-success/50 bg-success-soft/40 px-3 py-1.5 font-mono text-sm font-semibold text-foreground"
          />
        </div>
      )}

      {/* Raw Solution + Step-by-Step Solution */}
      <div className="space-y-2 border-t border-border pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-semibold text-foreground">
            Lời giải gốc (\loigiai)
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleQuickSplit}
              disabled={!question.raw_solution?.trim()}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted disabled:opacity-50"
            >
              <Scissors className="h-3 w-3" aria-hidden="true" />
              <span>Tách nhanh theo quy tắc</span>
            </button>
            <button
              type="button"
              disabled={busyAi || !question.raw_solution?.trim()}
              onClick={onAiSplit}
              className="inline-flex items-center gap-1 rounded-md border border-secondary/40 bg-sky-50 px-2 py-1 text-[11px] font-medium text-primary hover:bg-sky-100 disabled:opacity-50"
            >
              <Sparkles className="h-3 w-3 text-secondary" aria-hidden="true" />
              <span>AI tách bước</span>
            </button>
          </div>
        </div>
        <textarea
          rows={2}
          value={question.raw_solution ?? ""}
          onChange={(e) =>
            onChange({ ...question, raw_solution: e.target.value })
          }
          placeholder="Nhập lời giải gốc hoặc để trống..."
          className="w-full rounded-lg border border-border bg-background p-2 font-mono text-xs text-foreground"
        />

        {question.solution_steps.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-muted-foreground">
              Các bước lời giải ({question.solution_steps.length} bước):
            </p>
            {question.solution_steps.map((step, sIdx) => (
              <div key={sIdx} className="flex items-start gap-2">
                <span className="mt-1.5 shrink-0 font-mono text-[11px] font-semibold text-primary">
                  B{sIdx + 1}
                </span>
                <textarea
                  rows={1}
                  value={step}
                  onChange={(e) => {
                    const next = question.solution_steps.map((s, k) =>
                      k === sIdx ? e.target.value : s,
                    );
                    onChange({ ...question, solution_steps: next });
                  }}
                  className="flex-1 rounded-md border border-border bg-background px-2 py-1 font-mono text-xs text-foreground"
                />
                <button
                  type="button"
                  aria-label="Xóa bước"
                  onClick={() => {
                    const next = question.solution_steps.filter(
                      (_, k) => k !== sIdx,
                    );
                    onChange({ ...question, solution_steps: next });
                  }}
                  className="mt-1 rounded p-1 text-destructive hover:bg-destructive-soft"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
        <button
          type="button"
          onClick={() =>
            onChange({
              ...question,
              solution_steps: [...question.solution_steps, ""],
            })
          }
          className="text-[11px] font-medium text-secondary hover:underline"
        >
          + Thêm bước lời giải
        </button>
      </div>
    </article>
  );
}

const AI_CLIENT_CHUNK_SIZE = 6;

export function ExamEditor({ examId }: ExamEditorProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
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

  // Exam metadata
  const [title, setTitle] = useState("");
  const [grade, setGrade] = useState<GradeLevel>(12);
  const [durationMinutes, setDurationMinutes] = useState("90");
  const [status, setStatus] = useState<ExamStatus>("draft");
  const [maxAttempts, setMaxAttempts] = useState("");
  const [openAt, setOpenAt] = useState("");
  const [closeAt, setCloseAt] = useState("");
  const [enableProctoring, setEnableProctoring] = useState(false);

  const [questions, setQuestions] = useState<QuestionEditable[]>([]);

  const loadExam = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/teacher/exams/${examId}`);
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
        };
        questions?: RawExamQuestion[];
        error?: string;
      };
      if (!res.ok || !data.exam) {
        throw new Error(data.error || "Không thể tải dữ liệu đề thi.");
      }
      setTitle(data.exam.title);
      setGrade(
        data.exam.grade === 10 || data.exam.grade === 11 || data.exam.grade === 12
          ? data.exam.grade
          : 12,
      );
      setDurationMinutes(String(data.exam.duration_minutes));
      setStatus(data.exam.status);
      setMaxAttempts(data.exam.max_attempts ? String(data.exam.max_attempts) : "");
      setOpenAt(toDatetimeLocalValue(data.exam.open_at));
      setCloseAt(toDatetimeLocalValue(data.exam.close_at));
      setEnableProctoring(data.exam.enable_proctoring);

      setQuestions(
        (data.questions ?? []).map((q) => ({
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
          solution_steps: Array.isArray(q.solution_steps)
            ? q.solution_steps
            : [],
        })),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi tải đề thi.");
    } finally {
      setLoading(false);
    }
  }, [examId]);

  useEffect(() => {
    void loadExam();
  }, [loadExam]);

  const totalPoints = useMemo(
    () => questions.reduce((sum, q) => sum + (Number(q.max_points) || 0), 0),
    [questions],
  );

  async function handleSave(targetStatus?: ExamStatus) {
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
        exam?: { status: ExamStatus };
        questions?: RawExamQuestion[];
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Không thể lưu đề thi.");
        return;
      }
      if (data.exam) setStatus(data.exam.status);
      if (data.questions) {
        setQuestions(
          data.questions.map((q) => ({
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
            solution_steps: Array.isArray(q.solution_steps)
              ? q.solution_steps
              : [],
          })),
        );
      }
      setNotice(
        targetStatus === "published"
          ? "Đã xuất bản đề thi thành công."
          : targetStatus === "closed"
            ? "Đã đóng đề thi."
            : "Đã lưu thay đổi đề thi.",
      );
    } catch {
      setError("Lỗi mạng khi lưu đề thi.");
    } finally {
      setSaving(false);
    }
  }

  async function handleUploadImage(localId: string, file: File) {
    setUploadingQuestionId(localId);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/teacher/uploads/exam-asset", {
        method: "POST",
        body: formData,
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setError(data.error || "Không thể tải ảnh minh họa lên.");
        return;
      }
      setQuestions((prev) =>
        prev.map((q) =>
          q.localId === localId ? { ...q, image_url: data.url! } : q,
        ),
      );
      setNotice("Đã tải ảnh minh họa lên exam-assets.");
    } catch {
      setError("Lỗi mạng khi tải ảnh lên.");
    } finally {
      setUploadingQuestionId(null);
    }
  }

  async function handleAiClassifySingle(target: QuestionEditable) {
    setBusyQuestionAi(target.localId);
    setError(null);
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
                }
              : q,
          ),
        );
        setNotice(`Đã gắn mã ${r.id6_code} cho câu hỏi.`);
      } else {
        setError("AI chưa xác định được mã 6 ký tự hợp lệ cho câu này.");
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
      label: "AI đang phân loại 79 bài KNTT",
      completed: 0,
      total,
    });
    let updatedCount = 0;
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
            valid: boolean;
          }>;
          error?: string;
        };
        if (!res.ok) {
          setError(
            `${data.error || "Lỗi AI phân loại hàng loạt."} (đã xử lý ${Math.min(i, total)}/${total} câu)`,
          );
          return;
        }
        const map = new Map((data.results ?? []).map((r) => [r.id, r]));
        for (const q of chunk) {
          const r = map.get(q.localId);
          if (r?.valid && r.id6_code) {
            updatedCount += 1;
          }
        }
        setQuestions((prev) =>
          prev.map((q) => {
            const r = map.get(q.localId);
            if (r?.valid && r.id6_code) {
              return {
                ...q,
                topic_code: r.topic_code,
                difficulty: r.difficulty,
                id6_code: r.id6_code,
              };
            }
            return q;
          }),
        );
        setBatchAiProgress({
          label: "AI đang phân loại 79 bài KNTT",
          completed: Math.min(i + chunk.length, total),
          total,
        });
      }
      setNotice(`AI đã phân loại hợp lệ ${updatedCount}/${total} câu.`);
    } catch {
      setError("Lỗi mạng khi AI phân loại hàng loạt.");
    } finally {
      setBatchAiBusy(false);
      setBatchAiProgress(null);
    }
  }

  async function handleAiSplitSingle(target: QuestionEditable) {
    if (!target.raw_solution?.trim()) return;
    setBusyQuestionAi(target.localId);
    setError(null);
    try {
      const res = await fetch("/api/ai/split-steps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questions: [
            {
              id: target.localId,
              stem: target.stem,
              rawSolution: target.raw_solution,
            },
          ],
        }),
      });
      const data = (await res.json()) as {
        results?: Array<{ id: string; steps: string[] }>;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Lỗi AI tách bước.");
        return;
      }
      const steps = data.results?.[0]?.steps;
      if (steps && steps.length > 0) {
        setQuestions((prev) =>
          prev.map((q) =>
            q.localId === target.localId ? { ...q, solution_steps: steps } : q,
          ),
        );
        setNotice(`Đã tách ${steps.length} bước lời giải.`);
      }
    } finally {
      setBusyQuestionAi(null);
    }
  }

  async function handleAiSplitAll() {
    const withSol = questions.filter((q) => q.raw_solution?.trim());
    if (withSol.length === 0) return;
    setBatchAiBusy(true);
    setError(null);
    setNotice(null);
    const total = withSol.length;
    setBatchAiProgress({
      label: "AI đang tách bước lời giải",
      completed: 0,
      total,
    });
    let count = 0;
    try {
      for (let i = 0; i < withSol.length; i += AI_CLIENT_CHUNK_SIZE) {
        const chunk = withSol.slice(i, i + AI_CLIENT_CHUNK_SIZE);
        const res = await fetch("/api/ai/split-steps", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            questions: chunk.map((q) => ({
              id: q.localId,
              stem: q.stem,
              rawSolution: q.raw_solution ?? "",
            })),
          }),
        });
        const data = (await res.json()) as {
          results?: Array<{ id: string; steps: string[] }>;
          error?: string;
        };
        if (!res.ok) {
          setError(
            `${data.error || "Lỗi AI tách bước hàng loạt."} (đã xử lý ${Math.min(i, total)}/${total} câu)`,
          );
          return;
        }
        const map = new Map((data.results ?? []).map((r) => [r.id, r.steps]));
        for (const q of chunk) {
          const steps = map.get(q.localId);
          if (steps && steps.length > 0) {
            count += 1;
          }
        }
        setQuestions((prev) =>
          prev.map((q) => {
            const steps = map.get(q.localId);
            if (steps && steps.length > 0) {
              return { ...q, solution_steps: steps };
            }
            return q;
          }),
        );
        setBatchAiProgress({
          label: "AI đang tách bước lời giải",
          completed: Math.min(i + chunk.length, total),
          total,
        });
      }
      setNotice(`AI đã tách bước cho ${count}/${total} câu có lời giải.`);
    } catch {
      setError("Lỗi mạng khi AI tách bước hàng loạt.");
    } finally {
      setBatchAiBusy(false);
      setBatchAiProgress(null);
    }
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
    };
    setQuestions((prev) => [...prev, nextItem]);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
        <span>Đang tải trình biên tập đề thi...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* NON-STICKY Top Metadata & Action Bar (strictly scrolls naturally!) */}
      <section className="space-y-4 rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/teacher/exams"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Quay lại</span>
            </Link>
            <h1 className="text-xl font-bold tracking-tight text-foreground">
              Biên tập &amp; Duyệt đề thi
            </h1>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                status === "published"
                  ? "bg-success-soft text-success"
                  : status === "closed"
                    ? "bg-muted text-muted-foreground"
                    : "bg-warning-soft text-warning"
              }`}
            >
              {status === "published"
                ? "Đang mở"
                : status === "closed"
                  ? "Đã đóng"
                  : "Chờ duyệt"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {status !== "draft" && (
              <Link
                href={`/teacher/exams/${examId}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground hover:bg-muted"
              >
                <BarChart3 className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
                <span>Xem thống kê</span>
              </Link>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Lưu thay đổi</span>
            </button>
            {status === "published" ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave("closed")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-warning/40 bg-warning-soft px-3.5 py-2 text-xs font-medium text-warning hover:opacity-90 disabled:opacity-60"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Đóng đề</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave("published")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-medium text-on-primary hover:bg-primary-hover disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Xuất bản đề</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-6">
          <div className="md:col-span-2 lg:col-span-3">
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              Tiêu đề đề thi
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              Khối lớp
            </label>
            <select
              value={grade}
              onChange={(e) => setGrade(Number(e.target.value) as GradeLevel)}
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
              onChange={(e) => setDurationMinutes(e.target.value)}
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
              onChange={(e) => setMaxAttempts(e.target.value)}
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
              onChange={(e) => setOpenAt(e.target.value)}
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
              onChange={(e) => setCloseAt(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
            />
          </div>

          <div className="flex items-end pb-1.5 lg:col-span-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={enableProctoring}
                onChange={(e) => setEnableProctoring(e.target.checked)}
                className="h-4 w-4 rounded border-border accent-primary"
              />
              <span>Giám sát rời màn hình</span>
            </label>
          </div>
        </div>

        {/* Batch AI & Summary Row */}
        <div className="space-y-2.5 border-t border-border pt-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="rounded-full bg-muted px-2.5 py-0.5 font-mono font-semibold tabular-nums text-foreground">
              {questions.length} câu
            </span>
            <span className="rounded-full bg-sky-50 px-2.5 py-0.5 font-mono font-semibold tabular-nums text-secondary">
              Tổng điểm: {totalPoints.toFixed(2)}đ
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={batchAiBusy || questions.length === 0}
              onClick={handleAiClassifyAll}
              className="inline-flex items-center gap-1.5 rounded-lg border border-secondary/40 bg-sky-50 px-3 py-1.5 text-xs font-medium text-primary hover:bg-sky-100 disabled:opacity-50"
            >
              {batchAiBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
              )}
              <span>AI phân loại cả đề</span>
            </button>
            <button
              type="button"
              disabled={batchAiBusy || questions.length === 0}
              onClick={handleAiSplitAll}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
              <span>AI tách bước cả đề</span>
            </button>
          </div>
          </div>

          {batchAiProgress && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{batchAiProgress.label}...</span>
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
        </div>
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

      {/* Question Cards List */}
      <div className="space-y-4">
        {questions.map((q, idx) => (
          <QuestionCard
            key={q.localId}
            question={q}
            index={idx}
            defaultGrade={grade}
            busyAi={batchAiBusy || busyQuestionAi === q.localId}
            uploadingImage={uploadingQuestionId === q.localId}
            onChange={(next) =>
              setQuestions((prev) =>
                prev.map((item) => (item.localId === q.localId ? next : item)),
              )
            }
            onDelete={() =>
              setQuestions((prev) =>
                prev.filter((item) => item.localId !== q.localId),
              )
            }
            onAiClassify={() => {
              void handleAiClassifySingle(q);
            }}
            onAiSplit={() => {
              void handleAiSplitSingle(q);
            }}
            onUploadImage={(file) => {
              void handleUploadImage(q.localId, file);
            }}
          />
        ))}
      </div>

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
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
          >
            <Plus className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
            <span>{PART_TYPE_LABELS[pt]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
