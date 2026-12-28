"use client";

import { CheckCircle2 } from "lucide-react";
import type { WeakTopicItem } from "../types";

interface WeakTopicsListProps {
  topics: WeakTopicItem[];
  showQuestionNumbers?: boolean;
  emptyText?: string;
}

export function WeakTopicsList({
  topics: rawTopics,
  showQuestionNumbers = false,
  emptyText = "Chưa ghi nhận câu làm sai đã gắn mã kiến thức KNTT.",
}: WeakTopicsListProps) {
  const topics = Array.isArray(rawTopics) ? rawTopics : [];
  if (topics.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-background px-4 py-10 text-center">
        <CheckCircle2
          className="mb-2 h-7 w-7 text-success"
          aria-hidden="true"
        />
        <p className="text-sm font-medium text-foreground">{emptyText}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {topics.map((topic) => {
        const wrongRate = Number.isFinite(topic.wrongRatePct)
          ? topic.wrongRatePct
          : 0;
        const qNums = Array.isArray(topic.questionNumbers)
          ? topic.questionNumbers
          : [];
        return (
        <div
          key={topic.topicCode}
          className="rounded-xl border border-border bg-background/70 p-3.5 transition-colors hover:border-secondary/40"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-warning-soft font-mono text-xs font-bold tabular-nums text-warning">
                {topic.rank}
              </span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-sm font-semibold leading-snug text-foreground">
                  {topic.lessonTitle}
                </p>
                <p className="text-xs text-muted-foreground">
                  {topic.chapterTitle}
                </p>
                {showQuestionNumbers && qNums.length > 0 && (
                  <p className="pt-0.5 font-mono text-xs font-medium text-secondary">
                    Câu {qNums.join(", ")}
                  </p>
                )}
              </div>
            </div>

            <div className="shrink-0 text-right">
              <span className="inline-flex rounded-md bg-warning-soft px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-warning">
                {wrongRate.toFixed(1)}%
              </span>
              <p className="mt-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                {topic.wrongCount}/{topic.totalAttempts} lượt sai
              </p>
            </div>
          </div>

          <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-warning transition-all"
              style={{
                width: `${Math.max(4, Math.min(100, wrongRate))}%`,
              }}
            />
          </div>
        </div>
        );
      })}
    </div>
  );
}
