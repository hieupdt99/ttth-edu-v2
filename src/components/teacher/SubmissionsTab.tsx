"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ClipboardCheck,
  Download,
  Eye,
  Loader2,
  PenSquare,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type {
  ClassWithCount,
  ExamOptionItem,
  PaginationMeta,
  SubmissionListItem,
} from "./types";
import { formatDateTimeVi, sanitizeFilename } from "./format";
import { PaginationBar } from "./PaginationBar";
import { StorageCleanupModal } from "./StorageCleanupModal";
import { useToast } from "@/components/ui/ToastProvider";

const DEFAULT_PAGE_SIZE = 30;
const PAGE_SIZE_OPTIONS = [20, 30, 50];
const EXPORT_PAGE_SIZE = 100;
const MAX_EXPORT_PAGES = 50;
const MAX_EXPORT_ROWS = EXPORT_PAGE_SIZE * MAX_EXPORT_PAGES;

interface SubmissionsApiResponse {
  submissions?: SubmissionListItem[];
  pagination?: PaginationMeta;
  error?: string;
}

interface SubmissionsTabProps {
  exams: ExamOptionItem[];
  initialExamId?: string;
  initialStatus?: "pending_essay" | "graded";
  onOpenGrade: (submissionId: string) => void;
  refreshToken: number;
}

export function SubmissionsTab({
  exams,
  initialExamId,
  initialStatus,
  onOpenGrade,
  refreshToken,
}: SubmissionsTabProps) {
  const { toast } = useToast();
  const [classes, setClasses] = useState<ClassWithCount[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionListItem[]>([]);
  const [examFilter, setExamFilter] = useState(initialExamId || "all");
  const [classFilter, setClassFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState(initialStatus || "all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
    total: 0,
    totalPages: 0,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportWarning, setExportWarning] = useState<string | null>(null);
  const [cleanupOpen, setCleanupOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    if (initialExamId) {
      setExamFilter(initialExamId);
      setPage(1);
    }
  }, [initialExamId]);

  useEffect(() => {
    if (initialStatus) {
      setStatusFilter(initialStatus);
      setPage(1);
    }
  }, [initialStatus]);

  // Debounce student search input and reset to page 1 when effective query changes
  useEffect(() => {
    const trimmed = searchInput.trim();
    const timer = window.setTimeout(() => {
      setDebouncedSearch((prev) => {
        if (prev !== trimmed) {
          setPage(1);
        }
        return trimmed;
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Load classes once on mount (instead of re-fetching on every filter change)
  useEffect(() => {
    let active = true;
    fetch("/api/teacher/classes")
      .then((res) => (res.ok ? res.json() : null))
      .then((clsData: { classes?: ClassWithCount[] } | null) => {
        if (active && clsData?.classes) {
          setClasses(clsData.classes);
        }
      })
      .catch(() => {
        // Ignore non-critical class filter load error
      });
    return () => {
      active = false;
    };
  }, []);

  const loadData = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;

    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (examFilter !== "all") params.set("examId", examFilter);
      if (classFilter !== "all") params.set("classId", classFilter);
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (debouncedSearch) params.set("q", debouncedSearch);
      params.set("page", String(page));
      params.set("pageSize", String(pageSize));

      const subRes = await fetch(
        `/api/teacher/submissions?${params.toString()}`,
        { signal: controller.signal },
      );
      const subData = (await subRes.json()) as SubmissionsApiResponse;
      if (seq !== seqRef.current) return;

      if (!subRes.ok) {
        throw new Error(subData.error || "Không thể tải danh sách bài nộp.");
      }

      const nextList = subData.submissions ?? [];
      const nextPagination = subData.pagination ?? {
        page,
        pageSize,
        total: nextList.length,
        totalPages: nextList.length > 0 ? 1 : 0,
      };

      // Clamp page if grading/cleanup shrunk the result set below current page
      if (nextPagination.totalPages > 0 && page > nextPagination.totalPages) {
        setPage(nextPagination.totalPages);
        return;
      }

      setSubmissions(nextList);
      setPagination(nextPagination);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (seq !== seqRef.current) return;
      setError(
        err instanceof Error ? err.message : "Lỗi tải danh sách bài nộp.",
      );
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, [examFilter, classFilter, statusFilter, debouncedSearch, page, pageSize]);

  useEffect(() => {
    void loadData();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadData, refreshToken]);

  function handleExamFilterChange(value: string) {
    setExamFilter(value);
    setPage(1);
    setExportWarning(null);
  }

  function handleClassFilterChange(value: string) {
    setClassFilter(value);
    setPage(1);
    setExportWarning(null);
  }

  function handleStatusFilterChange(value: string) {
    setStatusFilter(value);
    setPage(1);
    setExportWarning(null);
  }

  function handlePageSizeChange(nextSize: number) {
    setPageSize(nextSize);
    setPage(1);
  }

  async function handleExportExcel() {
    if (exporting || pagination.total === 0) return;

    // Snapshot active filters at click time so concurrent UI changes don't skew exported pages
    const snapExam = examFilter;
    const snapClass = classFilter;
    const snapStatus = statusFilter;
    const snapSearch = debouncedSearch;

    setExporting(true);
    setExportWarning(null);
    setError(null);

    try {
      let rowsToExport: SubmissionListItem[] = [];
      let truncated = false;
      let totalMatched = pagination.total;

      if (
        pagination.page === 1 &&
        pagination.total <= submissions.length &&
        submissions.length > 0 &&
        searchInput.trim() === snapSearch
      ) {
        rowsToExport = submissions;
      } else {
        for (let p = 1; p <= MAX_EXPORT_PAGES; p += 1) {
          const params = new URLSearchParams();
          if (snapExam !== "all") params.set("examId", snapExam);
          if (snapClass !== "all") params.set("classId", snapClass);
          if (snapStatus !== "all") params.set("status", snapStatus);
          if (snapSearch) params.set("q", snapSearch);
          params.set("page", String(p));
          params.set("pageSize", String(EXPORT_PAGE_SIZE));

          const res = await fetch(
            `/api/teacher/submissions?${params.toString()}`,
          );
          const data = (await res.json()) as SubmissionsApiResponse;
          if (!res.ok) {
            throw new Error(
              data.error || "Không thể tải đầy đủ dữ liệu để xuất Excel.",
            );
          }

          const batch = data.submissions ?? [];
          rowsToExport.push(...batch);
          if (data.pagination) {
            totalMatched = data.pagination.total;
            if (p >= data.pagination.totalPages) break;
          }
          if (batch.length < EXPORT_PAGE_SIZE) break;
        }

        if (totalMatched > MAX_EXPORT_ROWS) {
          truncated = true;
          rowsToExport = rowsToExport.slice(0, MAX_EXPORT_ROWS);
        }
      }

      if (rowsToExport.length === 0) {
        toast.info("Không có bài nộp nào khớp bộ lọc để xuất Excel.");
        return;
      }

      const XLSX = await import("xlsx");
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([
        [
          "STT",
          "Họ tên",
          "Tài khoản",
          "Lớp",
          "Đề thi",
          "Lần làm",
          "Điểm tự động",
          "Điểm tự luận",
          "Tổng điểm",
          "Trạng thái",
          "Rời màn hình (lần)",
          "Tổng giây rời",
          "Nộp lúc",
        ],
        ...rowsToExport.map((s, idx) => [
          idx + 1,
          s.student_name,
          s.username,
          s.class_name,
          s.exam_title,
          s.attempt_number,
          s.auto_score,
          s.essay_score,
          s.total_score,
          s.status === "graded" ? "Đã chấm" : "Chờ chấm tự luận",
          s.tab_switch_count,
          s.total_away_seconds,
          formatDateTimeVi(s.submitted_at),
        ]),
      ]);
      ws["!cols"] = [
        { wch: 6 },
        { wch: 24 },
        { wch: 16 },
        { wch: 14 },
        { wch: 28 },
        { wch: 9 },
        { wch: 14 },
        { wch: 14 },
        { wch: 12 },
        { wch: 18 },
        { wch: 16 },
        { wch: 14 },
        { wch: 18 },
      ];
      const selectedExam = exams.find((e) => e.id === snapExam);
      const filename = selectedExam
        ? `bang_diem_${sanitizeFilename(selectedExam.title)}.xlsx`
        : "bang_diem_bai_nop_ttth.xlsx";
      XLSX.utils.book_append_sheet(wb, ws, "BangDiem");
      XLSX.writeFile(wb, filename);

      if (truncated) {
        const warnMsg = `Danh sách khớp bộ lọc có ${totalMatched.toLocaleString("vi-VN")} bài nộp — đã xuất tối đa ${MAX_EXPORT_ROWS.toLocaleString("vi-VN")} bài mới nhất. Hãy thu hẹp bộ lọc theo đề hoặc lớp để xuất đầy đủ.`;
        setExportWarning(warnMsg);
        toast.info(warnMsg);
      } else {
        toast.success(
          `Đã xuất bảng điểm Excel thành công (${rowsToExport.length} bài nộp).`,
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Lỗi khi xuất file Excel.";
      setError(msg);
      toast.error(msg);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative min-w-[190px] flex-1 sm:max-w-[230px]">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Tìm theo tên hoặc tài khoản học sinh"
              placeholder="Tìm tên, tài khoản..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full rounded-lg border border-border bg-background py-2 pr-8 pl-9 text-sm text-foreground placeholder:text-muted-foreground"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Xóa từ khóa tìm kiếm"
                onClick={() => setSearchInput("")}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <select
            aria-label="Lọc theo đề thi"
            value={examFilter}
            onChange={(e) => handleExamFilterChange(e.target.value)}
            className="max-w-[260px] rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="all">Tất cả đề thi</option>
            {exams.map((exam) => (
              <option key={exam.id} value={exam.id}>
                {exam.title}
              </option>
            ))}
          </select>

          <select
            aria-label="Lọc theo lớp"
            value={classFilter}
            onChange={(e) => handleClassFilterChange(e.target.value)}
            className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="all">Tất cả lớp</option>
            <option value="none">Chưa phân lớp</option>
            {classes.map((cls) => (
              <option key={cls.id} value={cls.id}>
                {cls.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Lọc theo trạng thái"
            value={statusFilter}
            onChange={(e) => handleStatusFilterChange(e.target.value)}
            className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="all">Mọi trạng thái</option>
            <option value="pending_essay">Chờ chấm tự luận</option>
            <option value="graded">Đã chấm</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCleanupOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-foreground hover:bg-muted"
          >
            <Trash2 className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
            <span>Dọn ảnh tự luận cũ</span>
          </button>
          <button
            type="button"
            disabled={exporting || pagination.total === 0}
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-medium text-on-primary hover:bg-primary-hover disabled:opacity-50"
          >
            {exporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{exporting ? "Đang xuất Excel..." : "Xuất Excel bảng điểm"}</span>
          </button>
        </div>
      </div>

      {exportWarning && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-4 py-2.5 text-xs text-warning">
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0"
            aria-hidden="true"
          />
          <span>{exportWarning}</span>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      )}

      <section className="rounded-xl border border-border bg-card">
        {loading && submissions.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Đang tải danh sách bài nộp...</span>
          </div>
        ) : submissions.length === 0 ? (
          <div className="p-12 text-center">
            <ClipboardCheck
              className="mx-auto mb-3 h-8 w-8 text-muted-foreground"
              aria-hidden="true"
            />
            <p className="text-sm font-semibold text-foreground">
              Chưa có bài nộp nào khớp bộ lọc
            </p>
          </div>
        ) : (
          <div
            className={`overflow-x-auto transition-opacity ${
              loading ? "opacity-60" : "opacity-100"
            }`}
          >
            <table className="w-full text-left text-sm">
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-semibold">Học sinh</th>
                  <th className="px-4 py-3 font-semibold">Lớp</th>
                  <th className="px-4 py-3 font-semibold">Đề thi</th>
                  <th className="px-3 py-3 text-center font-semibold">Lần</th>
                  <th className="px-3 py-3 text-right font-semibold">Tự động</th>
                  <th className="px-3 py-3 text-right font-semibold">Tự luận</th>
                  <th className="px-3 py-3 text-right font-semibold">Tổng</th>
                  <th className="px-4 py-3 font-semibold">Trạng thái</th>
                  <th className="px-4 py-3 text-right font-semibold">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {submissions.map((sub) => (
                  <tr key={sub.id} className="hover:bg-background/70">
                    <td className="px-4 py-3">
                      <p className="font-medium text-foreground">
                        {sub.student_name}
                      </p>
                      <p className="font-mono text-xs text-muted-foreground">
                        {sub.username}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-foreground">
                      {sub.class_name}
                    </td>
                    <td className="max-w-[220px] truncate px-4 py-3 text-xs text-foreground">
                      {sub.exam_title}
                    </td>
                    <td className="px-3 py-3 text-center font-mono text-xs tabular-nums text-muted-foreground">
                      #{sub.attempt_number}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-foreground">
                      {sub.auto_score.toFixed(2)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-foreground">
                      {sub.status === "pending_essay"
                        ? "—"
                        : sub.essay_score.toFixed(2)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-sm font-semibold tabular-nums text-primary">
                      {sub.status === "pending_essay"
                        ? sub.auto_score.toFixed(2)
                        : sub.total_score.toFixed(2)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col items-start gap-1">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            sub.status === "graded"
                              ? "bg-success-soft text-success"
                              : "bg-warning-soft text-warning"
                          }`}
                        >
                          {sub.status === "graded" ? "Đã chấm" : "Chờ chấm TL"}
                        </span>
                        {sub.tab_switch_count > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-destructive-soft px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums text-destructive">
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            <span>
                              Rời {sub.tab_switch_count}× ({sub.total_away_seconds}s)
                            </span>
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Link
                          href={`/teacher/submissions/${sub.id}?from=submissions`}
                          className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-on-primary transition-colors hover:bg-primary-hover"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Xem bài</span>
                        </Link>
                        {(sub.has_essay ||
                          sub.status === "pending_essay" ||
                          sub.essay_image_count > 0) && (
                          <button
                            type="button"
                            onClick={() => onOpenGrade(sub.id)}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                              sub.status === "pending_essay"
                                ? "border-warning/50 bg-warning-soft text-warning hover:opacity-90"
                                : "border-border bg-card text-foreground hover:bg-muted"
                            }`}
                          >
                            <PenSquare className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Chấm TL</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <PaginationBar
        page={pagination.page}
        pageSize={pageSize}
        total={pagination.total}
        totalPages={pagination.totalPages}
        itemLabel="bài nộp"
        loading={loading}
        pageSizeOptions={PAGE_SIZE_OPTIONS}
        alwaysShow
        onPageChange={setPage}
        onPageSizeChange={handlePageSizeChange}
      />

      <StorageCleanupModal
        open={cleanupOpen}
        onClose={() => setCleanupOpen(false)}
        onCleaned={() => {
          void loadData();
        }}
      />
    </div>
  );
}
