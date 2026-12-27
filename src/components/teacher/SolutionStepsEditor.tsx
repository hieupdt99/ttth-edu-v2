"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { MathRenderer } from "@/components/math/MathRenderer";
import { findSafeSplitIndex } from "@/lib/latex/steps";
import type { SolutionStep } from "@/types/database";

interface SolutionStepsEditorProps {
  steps: SolutionStep[];
  canSplit: boolean;
  busyAi: boolean;
  onChange: (nextSteps: SolutionStep[]) => void;
  onAiSplit: () => void;
  onQuickSplit: () => void;
  onNotice?: (message: string) => void;
}

function StepTextarea({
  value,
  placeholder,
  onChange,
  textareaRef,
}: {
  value: string;
  placeholder: string;
  onChange: (val: string) => void;
  textareaRef: (el: HTMLTextAreaElement | null) => void;
}) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = localRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(84, el.scrollHeight)}px`;
  }, [value]);

  return (
    <textarea
      ref={(el) => {
        localRef.current = el;
        textareaRef(el);
      }}
      rows={3}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="min-h-[84px] w-full resize-y rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs leading-relaxed text-foreground focus-visible:border-secondary"
    />
  );
}

export function SolutionStepsEditor({
  steps,
  canSplit,
  busyAi,
  onChange,
  onAiSplit,
  onQuickSplit,
  onNotice,
}: SolutionStepsEditorProps) {
  const textareaRefs = useRef<Record<number, HTMLTextAreaElement | null>>({});
  const [previewOpen, setPreviewOpen] = useState<Record<number, boolean>>({});

  function handleMove(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= steps.length) return;
    const next = [...steps];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    onChange(next);
  }

  function handleMergeUp(index: number) {
    if (index <= 0) return;
    const prev = steps[index - 1];
    const cur = steps[index];
    const mergedContent = [prev.content.trim(), cur.content.trim()]
      .filter(Boolean)
      .join("\n");
    const next = steps
      .map((s, idx) =>
        idx === index - 1
          ? { title: prev.title || cur.title, content: mergedContent }
          : s,
      )
      .filter((_, idx) => idx !== index);
    onChange(next);
  }

  function handleSplitStep(index: number) {
    const step = steps[index];
    const content = step.content;
    if (!content.trim() || content.trim().length < 2) {
      onNotice?.("Nội dung bước quá ngắn để tách đôi.");
      return;
    }

    const el = textareaRefs.current[index];
    const cursorPos =
      el &&
      typeof el.selectionStart === "number" &&
      el.selectionStart > 0 &&
      el.selectionStart < content.length
        ? el.selectionStart
        : undefined;

    const safeIdx = findSafeSplitIndex(content, cursorPos);
    if (safeIdx <= 0 || safeIdx >= content.length) {
      onNotice?.(
        "Không thể tách đôi vì toàn bộ nội dung đang nằm trong 1 công thức Toán.",
      );
      return;
    }

    const leftPart = content.slice(0, safeIdx).trim();
    const rightPart = content.slice(safeIdx).trim();
    if (!leftPart || !rightPart) {
      onNotice?.("Không thể tách đôi tại vị trí này (một phần bị trống).");
      return;
    }

    if (cursorPos !== undefined && safeIdx !== cursorPos) {
      onNotice?.(
        "Con trỏ đang ở trong công thức Toán — hệ thống đã tự đẩy ra ranh giới an toàn bên ngoài.",
      );
    }

    const next = [
      ...steps.slice(0, index),
      { title: step.title, content: leftPart },
      { title: "", content: rightPart },
      ...steps.slice(index + 1),
    ];
    onChange(next);
  }

  function handleDeleteStep(index: number) {
    onChange(steps.filter((_, idx) => idx !== index));
  }

  function handleAddStep() {
    onChange([...steps, { title: "", content: "" }]);
  }

  return (
    <div className="space-y-3 rounded-xl border border-border bg-background/60 p-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <p className="text-sm font-semibold text-primary">
          Các bước lời giải ({steps.length} bước)
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyAi || !canSplit}
            onClick={onAiSplit}
            className="inline-flex items-center gap-1.5 rounded-lg bg-secondary px-3 py-1.5 text-xs font-semibold text-on-secondary transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busyAi ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Tách bước bằng AI</span>
          </button>

          <button
            type="button"
            disabled={!canSplit}
            onClick={onQuickSplit}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            <Zap className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span>Tách nhanh (0đ)</span>
          </button>

          <button
            type="button"
            disabled={steps.length === 0}
            onClick={() => onChange([])}
            className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/30 bg-card px-3 py-1.5 text-xs font-semibold text-destructive transition-colors hover:bg-destructive-soft disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Xóa bước tách</span>
          </button>
        </div>
      </div>

      {/* Step Cards */}
      {steps.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card px-4 py-5 text-center text-xs text-muted-foreground">
          {canSplit
            ? 'Chưa có bước lời giải nào. Bấm "Tách bước bằng AI" hoặc "Tách nhanh (0đ)" để tạo các bước.'
            : "Câu hỏi chưa có lời giải gốc. Bạn có thể bấm \"+ Thêm bước\" để nhập trực tiếp."}
        </div>
      ) : (
        <div className="space-y-3">
          {steps.map((step, sIdx) => {
            const isPreviewVisible = Boolean(previewOpen[sIdx]);
            return (
              <div
                key={sIdx}
                className="space-y-2.5 rounded-xl border border-border bg-card p-3.5"
              >
                {/* Step Card Header */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary font-mono text-xs font-bold tabular-nums text-on-primary">
                    {sIdx + 1}
                  </span>

                  <input
                    type="text"
                    value={step.title}
                    onChange={(e) => {
                      const next = steps.map((item, idx) =>
                        idx === sIdx ? { ...item, title: e.target.value } : item,
                      );
                      onChange(next);
                    }}
                    placeholder={`Tiêu đề Bước ${sIdx + 1} (VD: Tìm điều kiện)`}
                    className="min-w-[180px] flex-1 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground placeholder:font-normal placeholder:text-muted-foreground"
                  />

                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      disabled={sIdx === 0}
                      onClick={() => handleMove(sIdx, -1)}
                      title="Đưa bước lên trên"
                      aria-label={`Đưa bước ${sIdx + 1} lên trên`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-muted disabled:opacity-35"
                    >
                      <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={sIdx === steps.length - 1}
                      onClick={() => handleMove(sIdx, 1)}
                      title="Đưa bước xuống dưới"
                      aria-label={`Đưa bước ${sIdx + 1} xuống dưới`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-muted disabled:opacity-35"
                    >
                      <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>

                    {sIdx > 0 && (
                      <button
                        type="button"
                        onClick={() => handleMergeUp(sIdx)}
                        className="rounded-lg border border-warning/40 bg-warning-soft px-2.5 py-1 text-xs font-semibold text-warning transition-opacity hover:opacity-90"
                      >
                        Gộp trên
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleSplitStep(sIdx)}
                      className="rounded-lg border border-secondary/40 bg-secondary-soft px-2.5 py-1 text-xs font-semibold text-secondary transition-colors hover:bg-primary-soft"
                    >
                      Tách đôi
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteStep(sIdx)}
                      aria-label={`Xóa bước ${sIdx + 1}`}
                      title="Xóa bước này"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-destructive/30 bg-destructive-soft/40 text-destructive hover:bg-destructive-soft"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Step Content Textarea */}
                <StepTextarea
                  value={step.content}
                  placeholder="Nhập nội dung bước lời giải (giữ nguyên công thức LaTeX $...$)..."
                  textareaRef={(el) => {
                    textareaRefs.current[sIdx] = el;
                  }}
                  onChange={(val) => {
                    const next = steps.map((item, idx) =>
                      idx === sIdx ? { ...item, content: val } : item,
                    );
                    onChange(next);
                  }}
                />

                {/* Compact KaTeX Preview Toggle */}
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewOpen((prev) => ({
                        ...prev,
                        [sIdx]: !prev[sIdx],
                      }))
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-primary"
                  >
                    {isPreviewVisible ? (
                      <EyeOff className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <Eye className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>
                      {isPreviewVisible ? "Ẩn xem trước KaTeX" : "Xem trước KaTeX"}
                    </span>
                  </button>

                  {isPreviewVisible && (
                    <div className="rounded-lg border border-border bg-background px-3 py-2 text-sm leading-relaxed text-foreground">
                      <MathRenderer content={step.content} />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Footer Add Step Button */}
      <button
        type="button"
        onClick={handleAddStep}
        className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-muted"
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Thêm bước</span>
      </button>
    </div>
  );
}
