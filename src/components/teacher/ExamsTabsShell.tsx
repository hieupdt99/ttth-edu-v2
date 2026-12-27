"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ClipboardCheck, FileCheck2, Loader2, Upload } from "lucide-react";
import type { ExamSummary } from "./types";
import { UploadAndDraftsTab } from "./UploadAndDraftsTab";
import { PublishedExamsTab } from "./PublishedExamsTab";
import { SubmissionsTab } from "./SubmissionsTab";
import { EssayGradingModal } from "./EssayGradingModal";

type ExamsTabKey = "upload" | "published" | "submissions";

const TABS: Array<{
  key: ExamsTabKey;
  label: string;
  icon: typeof Upload;
}> = [
  { key: "upload", label: "Tải lên & Chờ duyệt", icon: Upload },
  { key: "published", label: "Đề thi đã xuất bản", icon: FileCheck2 },
  { key: "submissions", label: "Quản lý bài nộp", icon: ClipboardCheck },
];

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
  const [exams, setExams] = useState<ExamSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  const loadExams = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/teacher/exams");
      const data = (await res.json()) as {
        exams?: ExamSummary[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || "Không thể tải danh sách đề thi.");
      }
      setExams(data.exams ?? []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Lỗi tải danh sách đề thi.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadExams();
  }, [loadExams]);

  const draftExams = useMemo(
    () => exams.filter((e) => e.status === "draft"),
    [exams],
  );
  const publishedExams = useMemo(
    () => exams.filter((e) => e.status === "published" || e.status === "closed"),
    [exams],
  );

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
              tab.key === "upload"
                ? draftExams.length
                : tab.key === "published"
                  ? publishedExams.length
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

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      )}

      {loading && exams.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-border bg-card py-14 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Đang tải đề thi thử...</span>
        </div>
      ) : (
        <>
          {activeTab === "upload" && (
            <UploadAndDraftsTab
              draftExams={draftExams}
              onRefresh={loadExams}
              onExamUpdated={(examId, patch) =>
                setExams((prev) =>
                  prev.map((e) => (e.id === examId ? { ...e, ...patch } : e)),
                )
              }
              onExamDeleted={(examId) =>
                setExams((prev) => prev.filter((e) => e.id !== examId))
              }
            />
          )}

          {activeTab === "published" && (
            <PublishedExamsTab
              exams={publishedExams}
              onExamUpdated={(examId, patch) =>
                setExams((prev) =>
                  prev.map((e) => (e.id === examId ? { ...e, ...patch } : e)),
                )
              }
              onExamDeleted={(examId) =>
                setExams((prev) => prev.filter((e) => e.id !== examId))
              }
              onOpenSubmissions={handleOpenSubmissions}
            />
          )}

          {activeTab === "submissions" && (
            <SubmissionsTab
              exams={exams}
              initialExamId={selectedSubmissionExamId}
              initialStatus={selectedSubmissionStatus}
              onOpenGrade={(id) => setGradingSubmissionId(id)}
              refreshToken={submissionsRefreshToken}
            />
          )}
        </>
      )}

      <EssayGradingModal
        submissionId={gradingSubmissionId}
        onClose={() => setGradingSubmissionId(null)}
        onSaved={() => {
          setSubmissionsRefreshToken((n) => n + 1);
          void loadExams();
        }}
        onNavigateSubmission={(nextId) => setGradingSubmissionId(nextId)}
      />
    </div>
  );
}
