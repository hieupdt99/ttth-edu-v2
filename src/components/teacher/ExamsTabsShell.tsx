"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ClipboardCheck, FileCheck2, Upload } from "lucide-react";
import type {
  ExamOptionItem,
  ExamStatusCounts,
  ExamSummary,
  PaginationMeta,
} from "./types";
import { UploadAndDraftsTab } from "./UploadAndDraftsTab";
import { PublishedExamsTab } from "./PublishedExamsTab";
import { SubmissionsTab } from "./SubmissionsTab";
import { EssayGradingModal } from "./EssayGradingModal";

type ExamsTabKey = "upload" | "published" | "submissions";

const EXAMS_PAGE_SIZE = 20;

const EMPTY_PAGINATION: PaginationMeta = {
  page: 1,
  pageSize: EXAMS_PAGE_SIZE,
  total: 0,
  totalPages: 0,
};

const TABS: Array<{
  key: ExamsTabKey;
  label: string;
  icon: typeof Upload;
}> = [
  { key: "upload", label: "Tải lên & Chờ duyệt", icon: Upload },
  { key: "published", label: "Đề thi đã xuất bản", icon: FileCheck2 },
  { key: "submissions", label: "Quản lý bài nộp", icon: ClipboardCheck },
];

interface ExamsApiResponse {
  exams?: ExamSummary[];
  pagination?: PaginationMeta;
  counts?: ExamStatusCounts;
  error?: string;
}

interface ExamsTabsShellProps {
  initialTab?: ExamsTabKey;
  initialExamId?: string;
  initialStatus?: "pending_essay" | "graded";
}

export function ExamsTabsShell({
  initialTab = "published",
  initialExamId,
  initialStatus,
}: ExamsTabsShellProps) {
  const [activeTab, setActiveTab] = useState<ExamsTabKey>(initialTab);
  const [counts, setCounts] = useState<ExamStatusCounts | null>(null);

  // Draft tab state ("upload")
  const [draftExams, setDraftExams] = useState<ExamSummary[]>([]);
  const [draftPage, setDraftPage] = useState(1);
  const [draftPagination, setDraftPagination] =
    useState<PaginationMeta>(EMPTY_PAGINATION);
  const [draftLoading, setDraftLoading] = useState(initialTab === "upload");
  const [draftError, setDraftError] = useState<string | null>(null);

  // Published tab state ("published")
  const [publishedExams, setPublishedExams] = useState<ExamSummary[]>([]);
  const [publishedPage, setPublishedPage] = useState(1);
  const [publishedPagination, setPublishedPagination] =
    useState<PaginationMeta>(EMPTY_PAGINATION);
  const [publishedGrade, setPublishedGrade] = useState("all");
  const [publishedStatus, setPublishedStatus] = useState("all");
  const [publishedSearch, setPublishedSearch] = useState("");
  const [publishedDebouncedSearch, setPublishedDebouncedSearch] = useState("");
  const [publishedLoading, setPublishedLoading] = useState(
    initialTab === "published",
  );
  const [publishedError, setPublishedError] = useState<string | null>(null);

  // Lightweight exam options for SubmissionsTab filter dropdown
  const [examOptions, setExamOptions] = useState<ExamOptionItem[]>([]);

  // Submissions tab selection & grading modal state
  const [selectedSubmissionExamId, setSelectedSubmissionExamId] = useState<
    string | undefined
  >(initialExamId);
  const [selectedSubmissionStatus, setSelectedSubmissionStatus] = useState<
    "pending_essay" | "graded" | undefined
  >(initialStatus);
  const [gradingSubmissionId, setGradingSubmissionId] = useState<string | null>(
    null,
  );
  const [submissionsRefreshToken, setSubmissionsRefreshToken] = useState(0);

  // Abort controllers & sequence guards to prevent stale responses overwriting newer requests
  const draftAbortRef = useRef<AbortController | null>(null);
  const draftSeqRef = useRef(0);
  const publishedAbortRef = useRef<AbortController | null>(null);
  const publishedSeqRef = useRef(0);
  const optionsAbortRef = useRef<AbortController | null>(null);
  const optionsSeqRef = useRef(0);

  // Debounce title search on Published tab and reset page to 1 when query changes
  useEffect(() => {
    const trimmed = publishedSearch.trim();
    const timer = window.setTimeout(() => {
      setPublishedDebouncedSearch((prev) => {
        if (prev !== trimmed) {
          setPublishedPage(1);
        }
        return trimmed;
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [publishedSearch]);

  const loadExamOptions = useCallback(async () => {
    optionsAbortRef.current?.abort();
    const controller = new AbortController();
    optionsAbortRef.current = controller;
    const seq = ++optionsSeqRef.current;

    try {
      const res = await fetch("/api/teacher/exams?mode=options", {
        signal: controller.signal,
      });
      if (!res.ok) return;
      const data = (await res.json()) as { exams?: ExamOptionItem[] };
      if (seq !== optionsSeqRef.current) return;
      const list = Array.isArray(data.exams) ? data.exams : [];
      setExamOptions(list);
      // Fallback tab counts when landing directly on "submissions" before other tabs load
      setCounts((prev) => {
        if (prev) return prev;
        let draft = 0;
        let published = 0;
        let closed = 0;
        for (const item of list) {
          if (item.status === "draft") draft += 1;
          else if (item.status === "published") published += 1;
          else if (item.status === "closed") closed += 1;
        }
        return {
          draft,
          published,
          closed,
          published_or_closed: published + closed,
          all: list.length,
        };
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
    }
  }, []);

  const loadDraftExams = useCallback(async (pageToLoad: number) => {
    draftAbortRef.current?.abort();
    const controller = new AbortController();
    draftAbortRef.current = controller;
    const seq = ++draftSeqRef.current;

    setDraftLoading(true);
    setDraftError(null);
    try {
      const params = new URLSearchParams({
        status: "draft",
        page: String(pageToLoad),
        pageSize: String(EXAMS_PAGE_SIZE),
      });
      const res = await fetch(`/api/teacher/exams?${params.toString()}`, {
        signal: controller.signal,
      });
      const data = (await res.json()) as ExamsApiResponse;
      if (seq !== draftSeqRef.current) return;
      if (!res.ok) {
        throw new Error(data.error || "Không thể tải danh sách đề chờ duyệt.");
      }

      const nextPagination = data.pagination ?? {
        page: pageToLoad,
        pageSize: EXAMS_PAGE_SIZE,
        total: data.exams?.length ?? 0,
        totalPages: data.exams && data.exams.length > 0 ? 1 : 0,
      };

      if (data.counts) setCounts(data.counts);

      // Clamp page if items on the last page were removed/published
      if (
        nextPagination.totalPages > 0 &&
        pageToLoad > nextPagination.totalPages
      ) {
        setDraftPage(nextPagination.totalPages);
        return;
      }

      setDraftExams(data.exams ?? []);
      setDraftPagination(nextPagination);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (seq !== draftSeqRef.current) return;
      setDraftError(
        err instanceof Error ? err.message : "Lỗi tải danh sách đề chờ duyệt.",
      );
    } finally {
      if (seq === draftSeqRef.current) {
        setDraftLoading(false);
      }
    }
  }, []);

  const loadPublishedExams = useCallback(
    async (
      pageToLoad: number,
      grade: string,
      status: string,
      search: string,
    ) => {
      publishedAbortRef.current?.abort();
      const controller = new AbortController();
      publishedAbortRef.current = controller;
      const seq = ++publishedSeqRef.current;

      setPublishedLoading(true);
      setPublishedError(null);
      try {
        const params = new URLSearchParams({
          status:
            status === "published" || status === "closed"
              ? status
              : "published,closed",
          page: String(pageToLoad),
          pageSize: String(EXAMS_PAGE_SIZE),
        });
        if (grade === "10" || grade === "11" || grade === "12") {
          params.set("grade", grade);
        }
        if (search) {
          params.set("q", search);
        }

        const res = await fetch(`/api/teacher/exams?${params.toString()}`, {
          signal: controller.signal,
        });
        const data = (await res.json()) as ExamsApiResponse;
        if (seq !== publishedSeqRef.current) return;
        if (!res.ok) {
          throw new Error(data.error || "Không thể tải danh sách đề thi.");
        }

        const nextPagination = data.pagination ?? {
          page: pageToLoad,
          pageSize: EXAMS_PAGE_SIZE,
          total: data.exams?.length ?? 0,
          totalPages: data.exams && data.exams.length > 0 ? 1 : 0,
        };

        if (data.counts) setCounts(data.counts);

        if (
          nextPagination.totalPages > 0 &&
          pageToLoad > nextPagination.totalPages
        ) {
          setPublishedPage(nextPagination.totalPages);
          return;
        }

        setPublishedExams(data.exams ?? []);
        setPublishedPagination(nextPagination);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (seq !== publishedSeqRef.current) return;
        setPublishedError(
          err instanceof Error ? err.message : "Lỗi tải danh sách đề thi.",
        );
      } finally {
        if (seq === publishedSeqRef.current) {
          setPublishedLoading(false);
        }
      }
    },
    [],
  );

  // Load lightweight options once on mount for SubmissionsTab dropdown
  useEffect(() => {
    void loadExamOptions();
    return () => {
      draftAbortRef.current?.abort();
      publishedAbortRef.current?.abort();
      optionsAbortRef.current?.abort();
    };
  }, [loadExamOptions]);

  // Load Draft exams whenever on "upload" tab or draftPage changes
  useEffect(() => {
    if (activeTab !== "upload") return;
    void loadDraftExams(draftPage);
  }, [activeTab, draftPage, loadDraftExams]);

  // Load Published exams whenever on "published" tab or its pagination/filters change
  useEffect(() => {
    if (activeTab !== "published") return;
    void loadPublishedExams(
      publishedPage,
      publishedGrade,
      publishedStatus,
      publishedDebouncedSearch,
    );
  }, [
    activeTab,
    publishedPage,
    publishedGrade,
    publishedStatus,
    publishedDebouncedSearch,
    loadPublishedExams,
  ]);

  const refreshActiveExamLists = useCallback(async () => {
    const tasks: Array<Promise<void>> = [loadExamOptions()];
    if (activeTab === "upload") {
      tasks.push(loadDraftExams(draftPage));
    } else if (activeTab === "published") {
      tasks.push(
        loadPublishedExams(
          publishedPage,
          publishedGrade,
          publishedStatus,
          publishedDebouncedSearch,
        ),
      );
    }
    await Promise.all(tasks);
  }, [
    activeTab,
    draftPage,
    loadDraftExams,
    loadExamOptions,
    loadPublishedExams,
    publishedDebouncedSearch,
    publishedGrade,
    publishedPage,
    publishedStatus,
  ]);

  function syncTabUrl(
    tab: ExamsTabKey,
    examId?: string,
    status?: "pending_essay" | "graded",
  ) {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams();
    params.set("tab", tab);
    if (tab === "submissions") {
      if (examId) params.set("examId", examId);
      if (status) params.set("status", status);
    }
    window.history.replaceState(null, "", `?${params.toString()}`);
  }

  function handleSelectTab(tab: ExamsTabKey) {
    setActiveTab(tab);
    syncTabUrl(tab, selectedSubmissionExamId, selectedSubmissionStatus);
  }

  function handleOpenSubmissions(examId: string) {
    setSelectedSubmissionExamId(examId);
    setSelectedSubmissionStatus(undefined);
    setActiveTab("submissions");
    syncTabUrl("submissions", examId, undefined);
  }

  function handlePublishedGradeChange(value: string) {
    setPublishedGrade(value);
    setPublishedPage(1);
  }

  function handlePublishedStatusChange(value: string) {
    setPublishedStatus(value);
    setPublishedPage(1);
  }

  function handleResetPublishedFilters() {
    setPublishedGrade("all");
    setPublishedStatus("all");
    setPublishedSearch("");
    setPublishedDebouncedSearch("");
    setPublishedPage(1);
  }

  const activeError =
    activeTab === "upload"
      ? draftError
      : activeTab === "published"
        ? publishedError
        : null;

  return (
    <div className="space-y-5">
      {/* Header + 3 tabs on 1 horizontal row (no sticky toolbar, no verbose subtitle) */}
      <div className="space-y-4">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          Quản lí đề thi thử
        </h1>

        <div
          role="tablist"
          aria-label="Danh mục quản lí đề thi thử"
          className="flex flex-nowrap gap-1 overflow-x-auto border-b border-border"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.key;
            const countBadge =
              counts === null
                ? undefined
                : tab.key === "upload"
                  ? counts.draft
                  : tab.key === "published"
                    ? counts.published_or_closed
                    : undefined;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => handleSelectTab(tab.key)}
                className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                  selected
                    ? "border-secondary text-primary"
                    : "border-transparent text-muted-foreground hover:border-border hover:text-foreground"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{tab.label}</span>
                {typeof countBadge === "number" && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
                      selected
                        ? "bg-secondary-soft text-secondary"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {countBadge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {activeError && (
        <div className="rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-2.5 text-sm text-destructive">
          {activeError}
        </div>
      )}

      {activeTab === "upload" && (
        <UploadAndDraftsTab
          draftExams={draftExams}
          draftTotal={counts?.draft ?? draftPagination.total}
          pagination={draftPagination}
          loading={draftLoading}
          onPageChange={setDraftPage}
          onRefresh={refreshActiveExamLists}
          onExamUpdated={(examId, patch) => {
            if (patch.status && patch.status !== "draft") {
              void refreshActiveExamLists();
            } else {
              setDraftExams((prev) =>
                prev.map((e) => (e.id === examId ? { ...e, ...patch } : e)),
              );
            }
          }}
          onExamDeleted={() => {
            void refreshActiveExamLists();
          }}
        />
      )}

      {activeTab === "published" && (
        <PublishedExamsTab
          exams={publishedExams}
          loading={publishedLoading}
          pagination={publishedPagination}
          gradeFilter={publishedGrade}
          statusFilter={publishedStatus}
          searchQuery={publishedSearch}
          onGradeFilterChange={handlePublishedGradeChange}
          onStatusFilterChange={handlePublishedStatusChange}
          onSearchQueryChange={setPublishedSearch}
          onResetFilters={handleResetPublishedFilters}
          onPageChange={setPublishedPage}
          onExamUpdated={(examId, patch) => {
            setPublishedExams((prev) =>
              prev.map((e) => (e.id === examId ? { ...e, ...patch } : e)),
            );
            if (patch.status !== undefined) {
              void refreshActiveExamLists();
            }
          }}
          onExamDeleted={() => {
            void refreshActiveExamLists();
          }}
          onOpenSubmissions={handleOpenSubmissions}
        />
      )}

      {activeTab === "submissions" && (
        <SubmissionsTab
          exams={examOptions}
          initialExamId={selectedSubmissionExamId}
          initialStatus={selectedSubmissionStatus}
          onOpenGrade={(id) => setGradingSubmissionId(id)}
          refreshToken={submissionsRefreshToken}
        />
      )}

      <EssayGradingModal
        submissionId={gradingSubmissionId}
        onClose={() => setGradingSubmissionId(null)}
        onSaved={() => {
          setSubmissionsRefreshToken((n) => n + 1);
          void refreshActiveExamLists();
        }}
        onNavigateSubmission={(nextId) => setGradingSubmissionId(nextId)}
      />
    </div>
  );
}
