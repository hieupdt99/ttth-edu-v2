import type { AnswerVisibilityMode, QuestionPartType } from "@/types/database";

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDateTimeVi(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function formatTimeDateVi(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("hour")}:${get("minute")} ${get("day")}/${get("month")}/${get("year")}`;
}

export function formatTimeOnlyVi(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(d);
}

export function formatDurationVi(seconds: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}p ${String(secs).padStart(2, "0")}s`;
}

export function compareVietnameseName(a: string, b: string): number {
  const tokensA = a.trim().split(/\s+/).filter(Boolean);
  const tokensB = b.trim().split(/\s+/).filter(Boolean);
  const givenA = tokensA[tokensA.length - 1] ?? "";
  const givenB = tokensB[tokensB.length - 1] ?? "";
  const byGiven = givenA.localeCompare(givenB, "vi", { sensitivity: "base" });
  if (byGiven !== 0) return byGiven;
  return a.localeCompare(b, "vi", { sensitivity: "base" });
}

export function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromDatetimeLocalValue(val: string): string | null {
  if (!val.trim()) return null;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export const PART_TYPE_LABELS: Record<QuestionPartType, string> = {
  mcq: "Trắc nghiệm",
  true_false: "Đúng / Sai",
  short_answer: "Trả lời ngắn",
  essay: "Tự luận",
};

export const PART_TYPE_SHORT: Record<QuestionPartType, string> = {
  mcq: "TN",
  true_false: "ĐS",
  short_answer: "TLN",
  essay: "TL",
};

export const DEFAULT_POINTS_BY_PART: Record<QuestionPartType, number> = {
  mcq: 0.25,
  true_false: 1,
  short_answer: 0.5,
  essay: 1,
};

export function sanitizeFilename(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
}

export function formatProctoringBadge(
  enableProctoring: boolean,
  maxTabSwitches: number | null | undefined,
): string | null {
  if (!enableProctoring) return null;
  if (typeof maxTabSwitches === "number" && maxTabSwitches > 0) {
    return `Giám sát · Tự nộp sau ${maxTabSwitches} lần`;
  }
  return "Giám sát · Chỉ cảnh báo";
}

export function formatAnswerVisibilityBadge(
  mode: AnswerVisibilityMode | string | null | undefined,
  afterAttempts: number | null | undefined,
): string {
  if (mode === "after_submit") {
    return "Đáp án: Ngay sau nộp";
  }
  if (mode === "after_n_attempts") {
    const n =
      typeof afterAttempts === "number" && afterAttempts >= 1
        ? afterAttempts
        : 1;
    return `Đáp án: Sau ${n} lượt`;
  }
  return "Đáp án: Sau đóng đề";
}
