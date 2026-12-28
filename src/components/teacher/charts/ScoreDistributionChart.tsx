"use client";

import { useState } from "react";
import type { ScoreBucketItem } from "../types";

interface ScoreDistributionChartProps {
  buckets: ScoreBucketItem[];
  totalSubmissions: number;
}

export function ScoreDistributionChart({
  buckets: rawBuckets,
  totalSubmissions,
}: ScoreDistributionChartProps) {
  const buckets = Array.isArray(rawBuckets) ? rawBuckets : [];
  const defaultIdx = (() => {
    let bestIdx = 0;
    let bestCount = -1;
    buckets.forEach((b, idx) => {
      const count = Number.isFinite(b?.count) ? b.count : 0;
      if (count > bestCount) {
        bestCount = count;
        bestIdx = idx;
      }
    });
    return bestIdx;
  })();

  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const activeIdx =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < buckets.length
      ? selectedIdx
      : defaultIdx;
  const activeBucket = buckets[activeIdx];
  const maxCount = Math.max(
    1,
    ...buckets.map((b) => (Number.isFinite(b?.count) ? b.count : 0)),
  );

  if (buckets.length === 0) {
    return (
      <div className="flex h-56 items-center justify-center rounded-lg border border-dashed border-border bg-background text-sm text-muted-foreground">
        Chưa có dữ liệu phổ điểm
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex h-60 items-end gap-2 border-b border-border px-1 pb-2 pt-8 sm:gap-3">
        {buckets.map((bucket, idx) => {
          const isActive = idx === activeIdx;
          const safeCount = Number.isFinite(bucket.count) ? bucket.count : 0;
          const safePct = Number.isFinite(bucket.pct) ? bucket.pct : 0;
          const heightPct =
            safeCount > 0 ? Math.max(6, (safeCount / maxCount) * 100) : 0;
          const barColor = bucket.isPass ? "bg-success" : "bg-warning";

          return (
            <button
              key={bucket.key}
              type="button"
              onMouseEnter={() => setSelectedIdx(idx)}
              onFocus={() => setSelectedIdx(idx)}
              onClick={() => setSelectedIdx(idx)}
              className={`group flex h-full flex-1 flex-col items-center justify-end gap-1.5 rounded-lg px-0.5 py-1 transition-colors ${
                isActive ? "bg-muted/70" : "hover:bg-muted/40"
              }`}
              aria-label={`Khoảng điểm ${bucket.label}: ${safeCount} học sinh (${safePct}%)`}
            >
              <div className="flex flex-col items-center leading-tight">
                <span
                  className={`font-mono text-[11px] font-bold tabular-nums sm:text-xs ${
                    isActive ? "text-primary" : "text-foreground"
                  }`}
                >
                  {safeCount} HS
                </span>
                <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                  {safePct.toFixed(1)}%
                </span>
              </div>

              <div className="flex h-32 w-full items-end justify-center">
                <div
                  className={`w-full max-w-[44px] rounded-t-md transition-all ${barColor} ${
                    isActive
                      ? "ring-2 ring-secondary ring-offset-1 ring-offset-card"
                      : "opacity-90 group-hover:opacity-100"
                  }`}
                  style={{
                    height: `${heightPct}%`,
                    minHeight: safeCount > 0 ? "8px" : "2px",
                  }}
                />
              </div>

              <span
                className={`font-mono text-[11px] tabular-nums ${
                  isActive
                    ? "font-bold text-secondary"
                    : "font-medium text-muted-foreground"
                }`}
              >
                {bucket.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Summary strip + legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3.5 py-2.5 text-xs">
        <p className="text-foreground">
          {totalSubmissions > 0 && activeBucket ? (
            <>
              Khoảng điểm{" "}
              <strong className="font-mono tabular-nums text-primary">
                {activeBucket.label}
              </strong>{" "}
              (thang 10):{" "}
              <strong className="font-mono tabular-nums text-primary">
                {Number.isFinite(activeBucket.count) ? activeBucket.count : 0} bài
              </strong>{" "}
              <span className="font-mono tabular-nums text-muted-foreground">
                ({(Number.isFinite(activeBucket.pct) ? activeBucket.pct : 0).toFixed(1)}%)
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">
              Chưa có bài nộp nào để phân bố phổ điểm.
            </span>
          )}
        </p>

        <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-sm bg-warning"
              aria-hidden="true"
            />
            <span>Dưới 5,0đ</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-sm bg-success"
              aria-hidden="true"
            />
            <span>Từ 5,0đ trở lên</span>
          </span>
        </div>
      </div>
    </div>
  );
}
