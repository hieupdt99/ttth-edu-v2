"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, HardDrive, Loader2, Trash2, X } from "lucide-react";
import { useModalBehavior } from "@/components/ui/useModalBehavior";
import { formatBytes } from "./format";

interface StorageStats {
  usedBytes: number;
  limitBytes: number;
  imageCount: number;
  gradedImageCount: number;
  gradedBytes: number;
  gradedSubmissionsWithImagesCount: number;
  orphanImageCount?: number;
  orphanBytes?: number;
  activeDraftImageCount?: number;
  activeDraftBytes?: number;
  orphanMinAgeMinutes?: number;
}

interface StorageCleanupModalProps {
  open: boolean;
  onClose: () => void;
  onCleaned?: () => void;
}

export function StorageCleanupModal({
  open,
  onClose,
  onCleaned,
}: StorageCleanupModalProps) {
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<"30" | "60" | "custom" | "all" | "orphans">(
    "30",
  );
  const [customDays, setCustomDays] = useState("14");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    mode?: string;
    deletedImages: number;
    freedBytes: number;
    cleanedSubmissions: number;
    hasMore?: boolean;
    warning?: string;
  } | null>(null);

  async function fetchStats() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/teacher/storage/cleanup");
      const data = (await res.json()) as StorageStats & { error?: string };
      if (!res.ok) {
        setError(data.error || "Không thể tải thông tin dung lượng.");
        return;
      }
      setStats(data);
    } catch {
      setError("Lỗi kết nối khi tải dung lượng Storage.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) {
      setResult(null);
      setError(null);
      void fetchStats();
    }
  }, [open]);

  useModalBehavior(open, onClose, running);

  if (!open) return null;

  async function handleCleanup() {
    setRunning(true);
    setError(null);
    setResult(null);

    const payload =
      mode === "orphans"
        ? { mode: "orphans" }
        : mode === "all"
          ? { mode: "all_graded" }
          : {
              mode: "days",
              olderThanDays:
                mode === "30"
                  ? 30
                  : mode === "60"
                    ? 60
                    : Math.max(0, Number(customDays) || 0),
            };

    try {
      const res = await fetch("/api/teacher/storage/cleanup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        mode?: string;
        deletedImages?: number;
        freedBytes?: number;
        cleanedSubmissions?: number;
        hasMore?: boolean;
        warning?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Không thể dọn ảnh tự luận cũ.");
        return;
      }
      setResult({
        mode: data.mode ?? (mode === "orphans" ? "orphans" : "graded"),
        deletedImages: data.deletedImages ?? 0,
        freedBytes: data.freedBytes ?? 0,
        cleanedSubmissions: data.cleanedSubmissions ?? 0,
        hasMore: Boolean(data.hasMore),
        warning: data.warning,
      });
      await fetchStats();
      onCleaned?.();
    } catch {
      setError("Lỗi mạng khi thực hiện dọn dung lượng.");
    } finally {
      setRunning(false);
    }
  }

  const percent = stats
    ? Math.min(100, (stats.usedBytes / stats.limitBytes) * 100)
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="storage-cleanup-title"
      onClick={() => !running && onClose()}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-border bg-card shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <HardDrive className="h-5 w-5 text-primary" aria-hidden="true" />
            <h2
              id="storage-cleanup-title"
              className="text-base font-semibold text-foreground"
            >
              Dọn ảnh tự luận cũ
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {loading && !stats ? (
            <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Đang kiểm tra dung lượng...</span>
            </div>
          ) : stats ? (
            <div className="rounded-lg border border-border bg-background p-4">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  Đã sử dụng / 1 GB miễn phí
                </span>
                <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                  {formatBytes(stats.usedBytes)} ({percent.toFixed(1)}%)
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={`h-full rounded-full transition-all ${
                    percent >= 80
                      ? "bg-destructive"
                      : percent >= 50
                        ? "bg-warning"
                        : "bg-secondary"
                  }`}
                  style={{ width: `${Math.max(percent, stats.usedBytes > 0 ? 1 : 0)}%` }}
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  Ảnh bài nộp:{" "}
                  <strong className="font-mono tabular-nums text-foreground">
                    {stats.imageCount}
                  </strong>
                </span>
                <span>
                  Ảnh bài đã chấm:{" "}
                  <strong className="font-mono tabular-nums text-foreground">
                    {stats.gradedImageCount}
                  </strong>{" "}
                  ({formatBytes(stats.gradedBytes)} ·{" "}
                  {stats.gradedSubmissionsWithImagesCount} bài)
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-xs text-muted-foreground">
                <span>
                  Tệp mồ côi có thể dọn:{" "}
                  <strong className="font-mono tabular-nums text-foreground">
                    {stats.orphanImageCount ?? 0}
                  </strong>{" "}
                  ({formatBytes(stats.orphanBytes ?? 0)})
                </span>
                {(stats.activeDraftImageCount ?? 0) > 0 && (
                  <span className="text-secondary">
                    Đang bảo vệ{" "}
                    <strong className="font-mono tabular-nums">
                      {stats.activeDraftImageCount}
                    </strong>{" "}
                    ảnh đang làm bài
                  </span>
                )}
              </div>
            </div>
          ) : null}

          <div className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-xs text-warning">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {mode === "orphans" ? (
              <span>
                Chỉ xóa tệp nằm trên Supabase Storage <strong>không gắn bài nộp nào</strong>,
                không thuộc phiên đang thi và đã cũ hơn{" "}
                <strong className="font-mono tabular-nums">
                  {Math.max(24, Math.round((stats?.orphanMinAgeMinutes ?? 1440) / 60))}
                </strong>{" "}
                giờ. Tuyệt đối không xóa ảnh mới tải lên trong 24 giờ gần nhất hoặc ảnh học sinh đang làm bài.
              </span>
            ) : (
              <span>
                Chỉ xóa file ảnh bài tự luận của những bài <strong>đã chấm xong</strong>{" "}
                trên Supabase Storage. Điểm số, nhận xét giáo viên và đáp án được giữ
                nguyên 100%.
              </span>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-foreground">
              Chọn phạm vi dọn dẹp
            </p>
            <div className="grid grid-cols-2 gap-2">
              {[
                { key: "30" as const, label: "Đã chấm trên 30 ngày" },
                { key: "60" as const, label: "Đã chấm trên 60 ngày" },
                { key: "custom" as const, label: "Tùy chỉnh số ngày" },
                { key: "all" as const, label: "Tất cả bài đã chấm" },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setMode(opt.key)}
                  className={`rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors ${
                    mode === opt.key
                      ? "border-secondary bg-primary-soft text-primary"
                      : "border-border bg-card text-foreground hover:bg-muted"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setMode("orphans")}
                className={`col-span-2 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors ${
                  mode === "orphans"
                    ? "border-secondary bg-primary-soft text-primary"
                    : "border-border bg-card text-foreground hover:bg-muted"
                }`}
              >
                <span>Tệp ảnh mồ côi (ảnh rác không thuộc bài nộp)</span>
                <span className="font-mono tabular-nums text-muted-foreground">
                  {stats?.orphanImageCount ?? 0} tệp ·{" "}
                  {formatBytes(stats?.orphanBytes ?? 0)}
                </span>
              </button>
            </div>

            {mode === "custom" && (
              <div className="flex items-center gap-2 pt-1">
                <label
                  htmlFor="cleanup-custom-days"
                  className="text-xs text-muted-foreground"
                >
                  Xóa ảnh của bài đã chấm cũ hơn
                </label>
                <input
                  id="cleanup-custom-days"
                  type="number"
                  min={0}
                  max={3650}
                  value={customDays}
                  onChange={(e) => setCustomDays(e.target.value)}
                  className="w-20 rounded-lg border border-border bg-card px-2.5 py-1.5 font-mono text-sm tabular-nums text-foreground"
                />
                <span className="text-xs text-muted-foreground">ngày</span>
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-destructive/30 bg-destructive-soft px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}

          {result && (
            <div className="flex items-center gap-2 rounded-lg border border-success/30 bg-success-soft px-3 py-2.5 text-xs text-success">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              {result.mode === "orphans" ? (
                <span>
                  Đã xóa <strong>{result.deletedImages}</strong> tệp ảnh mồ côi,
                  giải phóng{" "}
                  <strong className="font-mono tabular-nums">
                    {formatBytes(result.freedBytes)}
                  </strong>
                  .
                  {result.hasMore
                    ? " Vẫn còn thêm tệp mồ côi, bấm xác nhận lần nữa để dọn tiếp."
                    : ""}
                </span>
              ) : (
                <span>
                  Đã xóa <strong>{result.deletedImages}</strong> ảnh từ{" "}
                  <strong>{result.cleanedSubmissions}</strong> bài nộp, giải phóng{" "}
                  <strong className="font-mono tabular-nums">
                    {formatBytes(result.freedBytes)}
                  </strong>
                  .
                  {result.hasMore
                    ? " Vẫn còn thêm ảnh bài đã chấm, bấm xác nhận lần nữa để dọn tiếp."
                    : ""}
                  {result.warning ? ` (${result.warning})` : ""}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
          >
            Đóng
          </button>
          <button
            type="button"
            disabled={running || loading}
            onClick={handleCleanup}
            className="inline-flex items-center gap-2 rounded-lg bg-destructive px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-destructive-hover disabled:opacity-60"
          >
            {running ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{running ? "Đang dọn ảnh..." : "Xác nhận dọn ảnh"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
