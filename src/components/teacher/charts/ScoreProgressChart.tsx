"use client";

import { useState } from "react";
import { LineChart } from "lucide-react";
import type { StudentProgressPoint } from "../types";
import { formatTimeDateVi } from "../format";

interface ScoreProgressChartProps {
  points: StudentProgressPoint[];
}

const SVG_W = 760;
const SVG_H = 260;
const PAD_LEFT = 44;
const PAD_RIGHT = 28;
const PAD_TOP = 26;
const PAD_BOTTOM = 42;
const Y_TICKS = [0, 2, 4, 6, 8, 10];

export function ScoreProgressChart({ points }: ScoreProgressChartProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-background py-12 text-center">
        <LineChart
          className="mb-2 h-7 w-7 text-muted-foreground"
          aria-hidden="true"
        />
        <p className="text-sm font-medium text-foreground">
          Chưa có dữ liệu điểm trong khoảng thời gian này
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Hãy thử chuyển bộ lọc sang &ldquo;Tất cả&rdquo; để xem toàn bộ lịch sử thi thử.
        </p>
      </div>
    );
  }

  const safeActiveIdx =
    activeIndex !== null && activeIndex >= 0 && activeIndex < points.length
      ? activeIndex
      : points.length - 1;
  const activePoint = points[safeActiveIdx];

  const innerW = SVG_W - PAD_LEFT - PAD_RIGHT;
  const innerH = SVG_H - PAD_TOP - PAD_BOTTOM;

  const getX = (idx: number) => {
    if (points.length === 1) return PAD_LEFT + innerW / 2;
    return PAD_LEFT + (idx / (points.length - 1)) * innerW;
  };
  const getY = (score: number) => {
    const clamped = Math.max(0, Math.min(10, score));
    return PAD_TOP + (1 - clamped / 10) * innerH;
  };

  const coords = points.map((p, idx) => ({
    ...p,
    idx,
    x: getX(idx),
    y: getY(p.score10),
  }));

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(" ");

  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(PAD_TOP + innerH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(PAD_TOP + innerH).toFixed(1)} Z`
      : "";

  // Thin out X-axis labels if there are many attempts
  const maxLabels = 10;
  const labelStep =
    coords.length <= maxLabels ? 1 : Math.ceil(coords.length / maxLabels);

  return (
    <div className="space-y-3">
      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="h-auto w-full min-w-[340px] select-none"
          role="img"
          aria-label="Biểu đồ tiến độ điểm Đề thi thử theo thang 10"
        >
          {/* Horizontal gridlines */}
          {Y_TICKS.map((tick) => {
            const y = getY(tick);
            return (
              <g key={tick}>
                <line
                  x1={PAD_LEFT}
                  x2={SVG_W - PAD_RIGHT}
                  y1={y}
                  y2={y}
                  stroke="var(--color-border)"
                  strokeWidth={tick === 0 ? 1.2 : 1}
                  strokeDasharray={tick === 0 ? undefined : "4 4"}
                />
                <text
                  x={PAD_LEFT - 12}
                  y={y + 4}
                  textAnchor="end"
                  fill="var(--color-muted-foreground)"
                  fontSize="12"
                  fontFamily="var(--font-mono), monospace"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Reference pass line at 5.0 */}
          <line
            x1={PAD_LEFT}
            x2={SVG_W - PAD_RIGHT}
            y1={getY(5)}
            y2={getY(5)}
            stroke="var(--color-success)"
            strokeOpacity={0.35}
            strokeWidth={1.2}
            strokeDasharray="6 4"
          />

          {/* Vertical dashed guide for active point */}
          <line
            x1={coords[safeActiveIdx].x}
            x2={coords[safeActiveIdx].x}
            y1={PAD_TOP}
            y2={PAD_TOP + innerH}
            stroke="var(--color-primary)"
            strokeOpacity={0.45}
            strokeWidth={1.2}
            strokeDasharray="4 4"
          />

          {/* Area fill & line for multiple points */}
          {coords.length > 1 && (
            <>
              <path d={areaPath} fill="var(--color-primary)" fillOpacity={0.08} />
              <path
                d={linePath}
                fill="none"
                stroke="var(--color-primary)"
                strokeWidth={2.5}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </>
          )}

          {/* Data points */}
          {coords.map((c) => {
            const isActive = c.idx === safeActiveIdx;
            const showXLabel =
              c.idx % labelStep === 0 ||
              c.idx === coords.length - 1 ||
              isActive;
            const scoreLabel = Number.isInteger(c.score10)
              ? c.score10.toFixed(0)
              : c.score10.toFixed(2).replace(/0$/, "");

            return (
              <g
                key={c.submissionId}
                className="cursor-pointer focus:outline-none"
                tabIndex={0}
                role="button"
                aria-label={`${c.examTitle}: ${c.score10.toFixed(2)} trên 10 ngày ${c.dateLabel}`}
                onMouseEnter={() => setActiveIndex(c.idx)}
                onClick={() => setActiveIndex(c.idx)}
                onFocus={() => setActiveIndex(c.idx)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setActiveIndex(c.idx);
                  }
                }}
              >
                {/* Generous invisible hit area for mobile touch */}
                <circle cx={c.x} cy={c.y} r={18} fill="transparent" />

                {/* Active halo */}
                {isActive && (
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={11}
                    fill="var(--color-primary)"
                    fillOpacity={0.14}
                  />
                )}

                {/* Main dot */}
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={isActive ? 6.5 : 5}
                  fill={isActive ? "var(--color-primary)" : "var(--color-card)"}
                  stroke="var(--color-primary)"
                  strokeWidth={2.5}
                />

                {/* Score value label on active or sparse charts */}
                {(isActive || coords.length <= 12) && (
                  <text
                    x={c.x}
                    y={Math.max(14, c.y - 12)}
                    textAnchor="middle"
                    fill={isActive ? "var(--color-primary)" : "var(--color-muted-foreground)"}
                    fontSize={isActive ? "12" : "11"}
                    fontWeight={isActive ? "700" : "500"}
                    fontFamily="var(--font-mono), monospace"
                  >
                    {scoreLabel}
                  </text>
                )}

                {/* X-axis date label */}
                {showXLabel && (
                  <text
                    x={c.x}
                    y={SVG_H - 14}
                    textAnchor="middle"
                    fill={isActive ? "var(--color-foreground)" : "var(--color-muted-foreground)"}
                    fontSize="11.5"
                    fontWeight={isActive ? "700" : "500"}
                    fontFamily="var(--font-mono), monospace"
                  >
                    {c.dateLabel}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Interactive detail bar directly below chart */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-4 py-2.5 text-sm">
        <div className="min-w-0 flex-1">
          <span className="font-semibold text-primary">
            {activePoint.examTitle}
          </span>
          <span className="ml-2 font-mono text-xs tabular-nums text-muted-foreground">
            {formatTimeDateVi(activePoint.submittedAt)}
          </span>
        </div>
        <div className="shrink-0 rounded-md border border-secondary/30 bg-card px-3 py-1 text-xs text-muted-foreground">
          Điểm quy đổi hệ 10:{" "}
          <strong className="font-mono text-sm font-bold tabular-nums text-secondary">
            {activePoint.score10.toFixed(2)} / 10
          </strong>
        </div>
      </div>
    </div>
  );
}
