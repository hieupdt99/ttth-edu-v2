"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

interface PaginationBarProps {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  itemLabel?: string;
  loading?: boolean;
  pageSizeOptions?: number[];
  alwaysShow?: boolean;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange?: (nextPageSize: number) => void;
}

export function PaginationBar({
  page,
  pageSize,
  total,
  totalPages,
  itemLabel = "mục",
  loading = false,
  pageSizeOptions,
  alwaysShow = false,
  onPageChange,
  onPageSizeChange,
}: PaginationBarProps) {
  if (total <= 0) return null;
  if (!alwaysShow && totalPages <= 1 && !onPageSizeChange) return null;

  const safeTotalPages = Math.max(1, totalPages);
  const safePage = Math.min(Math.max(1, page), safeTotalPages);
  const start = (safePage - 1) * pageSize + 1;
  const end = Math.min(safePage * pageSize, total);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-3">
        <span>
          Hiển thị{" "}
          <span className="font-mono font-semibold tabular-nums text-foreground">
            {start}–{end}
          </span>{" "}
          /{" "}
          <span className="font-mono font-semibold tabular-nums text-foreground">
            {total}
          </span>{" "}
          {itemLabel}
        </span>

        {pageSizeOptions && pageSizeOptions.length > 0 && onPageSizeChange && (
          <label className="inline-flex items-center gap-1.5">
            <span>Mỗi trang:</span>
            <select
              aria-label="Số dòng mỗi trang"
              value={pageSize}
              disabled={loading}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="rounded-md border border-border bg-background px-2 py-1 font-mono text-xs tabular-nums text-foreground disabled:opacity-60"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {safeTotalPages > 1 && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={loading || safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            aria-label="Trang trước"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Trước</span>
          </button>

          <span className="px-2 font-mono text-xs tabular-nums text-foreground">
            Trang {safePage} / {safeTotalPages}
          </span>

          <button
            type="button"
            disabled={loading || safePage >= safeTotalPages}
            onClick={() => onPageChange(safePage + 1)}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            aria-label="Trang sau"
          >
            <span>Sau</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
