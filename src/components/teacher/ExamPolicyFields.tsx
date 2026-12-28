"use client";

import { Eye, ShieldAlert } from "lucide-react";
import type { AnswerVisibilityMode } from "@/types/database";

interface ExamPolicyFieldsProps {
  enableProctoring: boolean;
  maxTabSwitches: string;
  answerVisibilityMode: AnswerVisibilityMode;
  answerVisibilityAfterAttempts: string;
  onEnableProctoringChange: (next: boolean) => void;
  onMaxTabSwitchesChange: (next: string) => void;
  onAnswerVisibilityModeChange: (next: AnswerVisibilityMode) => void;
  onAnswerVisibilityAfterAttemptsChange: (next: string) => void;
  compact?: boolean;
}

const VISIBILITY_OPTIONS: Array<{
  value: AnswerVisibilityMode;
  label: string;
  description: string;
}> = [
  {
    value: "after_close",
    label: "Sau khi đóng đề",
    description: "Học sinh chỉ xem đáp án & lời giải khi đề đã đóng hoặc hết hạn.",
  },
  {
    value: "after_submit",
    label: "Ngay sau khi nộp bài",
    description: "Mở đáp án & lời giải ngay khi học sinh nộp bài thành công.",
  },
  {
    value: "after_n_attempts",
    label: "Sau khi hoàn thành đủ n lượt làm bài",
    description: "Chỉ mở đáp án khi học sinh nộp đủ số lượt yêu cầu (hoặc khi đóng đề).",
  },
];

export function ExamPolicyFields({
  enableProctoring,
  maxTabSwitches,
  answerVisibilityMode,
  answerVisibilityAfterAttempts,
  onEnableProctoringChange,
  onMaxTabSwitchesChange,
  onAnswerVisibilityModeChange,
  onAnswerVisibilityAfterAttemptsChange,
  compact = false,
}: ExamPolicyFieldsProps) {
  return (
    <div
      className={`grid grid-cols-1 gap-4 ${compact ? "" : "lg:grid-cols-2"}`}
    >
      {/* 1. Giám sát rời tab */}
      <div className="space-y-3 rounded-xl border border-border bg-background p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <ShieldAlert className="h-4 w-4 text-warning" aria-hidden="true" />
              <span>Giám sát rời tab</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Chỉ tính khi rời màn hình ≥ 3 giây; tạm dừng khi học sinh chụp/chọn ảnh Tự luận.
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={enableProctoring}
            aria-label="Bật giám sát rời tab"
            onClick={() => onEnableProctoringChange(!enableProctoring)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              enableProctoring ? "bg-primary" : "bg-border"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                enableProctoring ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        {enableProctoring && (
          <div className="space-y-2 border-t border-border/80 pt-3">
            <label className="block text-xs font-medium text-foreground">
              Tự động nộp bài sau tối đa (lần)
            </label>
            <input
              type="number"
              min={1}
              step={1}
              placeholder="Để trống = chỉ cảnh báo"
              value={maxTabSwitches}
              onChange={(e) => onMaxTabSwitchesChange(e.target.value)}
              className="w-full rounded-lg border border-border bg-card px-3 py-2 font-mono text-sm tabular-nums text-foreground placeholder:font-sans placeholder:text-xs placeholder:text-muted-foreground"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">
                Gợi ý nhanh:
              </span>
              {[
                { label: "Chỉ cảnh báo", value: "" },
                { label: "3 lần", value: "3" },
                { label: "5 lần", value: "5" },
              ].map((preset) => {
                const active = maxTabSwitches.trim() === preset.value;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => onMaxTabSwitchesChange(preset.value)}
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      active
                        ? "border-primary bg-primary-soft text-primary"
                        : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 2. Quyền xem đáp án & lời giải */}
      <div className="space-y-3 rounded-xl border border-border bg-background p-4">
        <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <Eye className="h-4 w-4 text-secondary" aria-hidden="true" />
          <span>Quyền xem đáp án &amp; lời giải của học sinh</span>
        </div>

        <div className="space-y-2" role="radiogroup" aria-label="Quyền xem đáp án & lời giải">
          {VISIBILITY_OPTIONS.map((opt) => {
            const selected = answerVisibilityMode === opt.value;
            return (
              <label
                key={opt.value}
                className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 transition-colors ${
                  selected
                    ? "border-secondary bg-primary-soft/70"
                    : "border-border bg-card hover:bg-muted/40"
                }`}
              >
                <input
                  type="radio"
                  name="answer_visibility_mode"
                  value={opt.value}
                  checked={selected}
                  onChange={() => {
                    onAnswerVisibilityModeChange(opt.value);
                    if (
                      opt.value === "after_n_attempts" &&
                      !answerVisibilityAfterAttempts.trim()
                    ) {
                      onAnswerVisibilityAfterAttemptsChange("2");
                    }
                  }}
                  className="mt-0.5 h-4 w-4 accent-primary"
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-xs font-semibold text-foreground">
                    {opt.label}
                  </p>
                  <p className="text-[11px] leading-snug text-muted-foreground">
                    {opt.description}
                  </p>
                </div>
              </label>
            );
          })}
        </div>

        {answerVisibilityMode === "after_n_attempts" && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border/80 pt-2.5">
            <label className="text-xs font-medium text-foreground">
              Số lượt hoàn thành tối thiểu (n):
            </label>
            <input
              type="number"
              min={1}
              step={1}
              required
              value={answerVisibilityAfterAttempts}
              onChange={(e) =>
                onAnswerVisibilityAfterAttemptsChange(e.target.value)
              }
              className="w-24 rounded-lg border border-border bg-card px-2.5 py-1.5 font-mono text-sm tabular-nums text-foreground"
            />
            <span className="text-[11px] text-muted-foreground">lượt</span>
          </div>
        )}
      </div>
    </div>
  );
}
