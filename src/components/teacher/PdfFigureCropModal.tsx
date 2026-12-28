"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Crop,
  Loader2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useModalBehavior } from "@/components/ui/useModalBehavior";
import { compressImageToBlob } from "@/lib/image-compress";
import type { RenderedPdfPage } from "@/lib/pdf/client";

interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PdfFigureCropModalProps {
  open: boolean;
  pages: RenderedPdfPage[];
  initialPageNumber?: number | null;
  questionLabel: string;
  onClose: () => void;
  onConfirmCrop: (croppedFile: File) => Promise<void>;
}

const ZOOM_STEPS = [0.75, 1, 1.25, 1.5, 2];
const MIN_CROP_PIXELS = 12;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function loadBlobAsImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Không thể đọc ảnh trang PDF để cắt."));
    };
    img.src = url;
  });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Không thể xuất ảnh vùng đã cắt."));
    }, "image/png");
  });
}

export function PdfFigureCropModal({
  open,
  pages,
  initialPageNumber,
  questionLabel,
  onClose,
  onConfirmCrop,
}: PdfFigureCropModalProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [selection, setSelection] = useState<NormalizedRect | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const imageWrapRef = useRef<HTMLDivElement | null>(null);

  useModalBehavior(open, onClose, uploading);

  const sortedPages = useMemo(
    () => [...pages].sort((a, b) => a.pageNumber - b.pageNumber),
    [pages],
  );

  useEffect(() => {
    if (!open || sortedPages.length === 0) return;
    const hintedIdx =
      initialPageNumber != null
        ? sortedPages.findIndex((p) => p.pageNumber === initialPageNumber)
        : -1;
    setActiveIndex(hintedIdx >= 0 ? hintedIdx : 0);
    setZoom(1);
    setSelection(null);
    setError(null);
    setIsDragging(false);
    dragStartRef.current = null;
  }, [open, initialPageNumber, sortedPages]);

  if (!open || sortedPages.length === 0) return null;

  const activePage = sortedPages[Math.min(activeIndex, sortedPages.length - 1)];

  const pixelRect = selection
    ? {
        x: Math.round(selection.x * activePage.width),
        y: Math.round(selection.y * activePage.height),
        w: Math.round(selection.w * activePage.width),
        h: Math.round(selection.h * activePage.height),
      }
    : null;

  const isSelectionValid =
    pixelRect !== null &&
    pixelRect.w >= MIN_CROP_PIXELS &&
    pixelRect.h >= MIN_CROP_PIXELS;

  function getNormalizedPoint(clientX: number, clientY: number) {
    const el = imageWrapRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: clamp01((clientX - rect.left) / rect.width),
      y: clamp01((clientY - rect.top) / rect.height),
    };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (uploading) return;
    const pt = getNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = pt;
    setIsDragging(true);
    setSelection({ x: pt.x, y: pt.y, w: 0, h: 0 });
    setError(null);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!isDragging || !dragStartRef.current) return;
    const pt = getNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;
    const start = dragStartRef.current;
    const x = Math.min(start.x, pt.x);
    const y = Math.min(start.y, pt.y);
    const w = Math.abs(pt.x - start.x);
    const h = Math.abs(pt.y - start.y);
    setSelection({ x, y, w, h });
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!isDragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDragging(false);
    dragStartRef.current = null;
  }

  function handleChangePage(nextIdx: number) {
    if (nextIdx < 0 || nextIdx >= sortedPages.length) return;
    setActiveIndex(nextIdx);
    setSelection(null);
    setError(null);
  }

  function handleZoomOut() {
    const idx = ZOOM_STEPS.findIndex((z) => z >= zoom);
    if (idx > 0) setZoom(ZOOM_STEPS[idx - 1]);
  }

  function handleZoomIn() {
    const next = ZOOM_STEPS.find((z) => z > zoom);
    if (next) setZoom(next);
  }

  async function handleConfirm() {
    if (!selection || !pixelRect || !isSelectionValid) {
      setError("Vui lòng kéo chuột chọn vùng hình vẽ lớn hơn trên trang PDF.");
      return;
    }

    setUploading(true);
    setError(null);
    try {
      const img = await loadBlobAsImage(activePage.blob);
      const sx = Math.max(0, Math.min(activePage.width - 1, pixelRect.x));
      const sy = Math.max(0, Math.min(activePage.height - 1, pixelRect.y));
      const sw = Math.max(1, Math.min(activePage.width - sx, pixelRect.w));
      const sh = Math.max(1, Math.min(activePage.height - sy, pixelRect.h));

      const canvas = document.createElement("canvas");
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error("Trình duyệt không hỗ trợ Canvas để cắt ảnh.");
      }

      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, sw, sh);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

      const rawBlob = await canvasToPngBlob(canvas);
      const compressed = await compressImageToBlob(rawBlob, 1400, 1024 * 1024);
      const croppedFile = new File(
        [compressed.blob],
        `pdf-crop-p${activePage.pageNumber}-${Date.now()}.${compressed.ext}`,
        { type: compressed.mimeType },
      );

      await onConfirmCrop(croppedFile);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Không thể cắt hoặc tải ảnh hình vẽ lên.",
      );
    } finally {
      setUploading(false);
    }
  }

  const displayWidthPx = Math.round(Math.min(920, activePage.width) * zoom);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/55 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={`Cắt hình vẽ từ PDF — ${questionLabel}`}
      onClick={() => {
        if (!uploading) onClose();
      }}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <Crop className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="text-base font-bold text-foreground">
              Cắt hình vẽ từ PDF —{" "}
              <span className="text-primary">{questionLabel}</span>
            </h2>
            {initialPageNumber != null && (
              <span className="rounded-full border border-warning/40 bg-warning-soft px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-warning">
                Gợi ý: Trang {initialPageNumber}
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            aria-label="Đóng"
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Page switcher & Zoom bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-background px-5 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={activeIndex === 0 || uploading}
              onClick={() => handleChangePage(activeIndex - 1)}
              aria-label="Trang trước"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-muted disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>

            <div className="flex max-w-[420px] items-center gap-1 overflow-x-auto py-0.5">
              {sortedPages.map((p, idx) => {
                const isActive = idx === activeIndex;
                const isSuggested = initialPageNumber === p.pageNumber;
                return (
                  <button
                    key={p.pageNumber}
                    type="button"
                    disabled={uploading}
                    onClick={() => handleChangePage(idx)}
                    className={`shrink-0 rounded-lg border px-2.5 py-1 font-mono text-xs font-semibold tabular-nums transition-colors ${
                      isActive
                        ? "border-primary bg-primary text-on-primary"
                        : isSuggested
                          ? "border-warning/60 bg-warning-soft text-warning hover:opacity-90"
                          : "border-border bg-card text-foreground hover:bg-muted"
                    }`}
                  >
                    Trang {p.pageNumber}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={activeIndex >= sortedPages.length - 1 || uploading}
              onClick={() => handleChangePage(activeIndex + 1)}
              aria-label="Trang sau"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-muted disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={zoom <= ZOOM_STEPS[0] || uploading}
              onClick={handleZoomOut}
              aria-label="Thu nhỏ"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-muted disabled:opacity-40"
            >
              <ZoomOut className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              title="Đặt lại 100%"
              className="min-w-[54px] rounded-lg border border-border bg-card px-2 py-1 font-mono text-xs font-semibold tabular-nums text-foreground hover:bg-muted"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1] || uploading}
              onClick={handleZoomIn}
              aria-label="Phóng to"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-muted disabled:opacity-40"
            >
              <ZoomIn className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Canvas Crop Viewport */}
        <div className="flex-1 overflow-auto bg-muted/70 p-4">
          <div className="flex min-w-full justify-center">
            <div
              ref={imageWrapRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              style={{ width: `${displayWidthPx}px` }}
              className="relative inline-block cursor-crosshair select-none overflow-hidden rounded-lg border border-border bg-white shadow-sm touch-none"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={activePage.objectUrl}
                alt={`Trang ${activePage.pageNumber} đề thi PDF`}
                draggable={false}
                className="block h-auto w-full pointer-events-none select-none"
              />

              {selection && (selection.w > 0 || selection.h > 0) && (
                <div
                  style={{
                    left: `${selection.x * 100}%`,
                    top: `${selection.y * 100}%`,
                    width: `${selection.w * 100}%`,
                    height: `${selection.h * 100}%`,
                    boxShadow: "0 0 0 9999px rgba(28, 25, 23, 0.45)",
                  }}
                  className="pointer-events-none absolute border-2 border-primary"
                >
                  {isSelectionValid && pixelRect && (
                    <span className="absolute -top-6 left-0 whitespace-nowrap rounded bg-primary px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-on-primary shadow-sm">
                      {pixelRect.w} × {pixelRect.h} px
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Error notice */}
        {error && (
          <div className="border-t border-destructive/30 bg-destructive-soft px-5 py-2 text-xs font-medium text-destructive">
            {error}
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-card px-5 py-3.5">
          <p className="text-xs text-muted-foreground">
            Kéo chuột trên trang PDF để khoanh vùng đồ thị, hình học hoặc bảng
            biến thiên (tự nén WebP &lt; 1 MB).
          </p>

          <div className="flex flex-wrap items-center gap-2">
            {selection && (
              <button
                type="button"
                disabled={uploading}
                onClick={() => {
                  setSelection(null);
                  setError(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Chọn lại</span>
              </button>
            )}
            <button
              type="button"
              disabled={uploading}
              onClick={onClose}
              className="rounded-lg border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={!isSelectionValid || uploading}
              onClick={() => void handleConfirm()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-50"
            >
              {uploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Crop className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {uploading ? "Đang cắt & tải lên..." : "Cắt & gắn vào câu hỏi"}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
