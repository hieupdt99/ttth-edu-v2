"use client";

import { useState } from "react";
import { ClipboardCheck, FileCheck2, Upload } from "lucide-react";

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

export function ExamsTabsShell() {
  const [activeTab, setActiveTab] = useState<ExamsTabKey>("published");

  return (
    <div className="space-y-5">
      {/* Header + 3 tabs on a single horizontal row (no sticky toolbar, no verbose helper text) */}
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
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.key)}
                className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                  selected
                    ? "border-secondary text-primary"
                    : "border-transparent text-muted-foreground hover:border-border hover:text-foreground"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Content Placeholders ready for Milestone 2 */}
      {activeTab === "upload" && (
        <section className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
          <Upload className="mx-auto mb-3 h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-semibold text-foreground">
            Chưa có đề thi chờ duyệt
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Bộ tải file .tex, nhận diện 4 dạng câu hỏi và AI phân loại 79 bài sẽ
            được tích hợp ở Mốc 2.
          </p>
        </section>
      )}

      {activeTab === "published" && (
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center lg:col-span-2">
            <FileCheck2
              className="mx-auto mb-3 h-8 w-8 text-muted-foreground"
              aria-hidden="true"
            />
            <p className="text-sm font-semibold text-foreground">
              Chưa có đề thi nào được xuất bản
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Danh sách đề thi đã xuất bản sẽ hiển thị theo lưới thẻ 2 cột tại
              đây.
            </p>
          </div>
        </section>
      )}

      {activeTab === "submissions" && (
        <section className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
          <ClipboardCheck
            className="mx-auto mb-3 h-8 w-8 text-muted-foreground"
            aria-hidden="true"
          />
          <p className="text-sm font-semibold text-foreground">
            Chưa có bài nộp nào
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Danh sách bài nộp, chấm tự luận 2 cột và xuất Excel sẽ hiển thị tại
            đây.
          </p>
        </section>
      )}
    </div>
  );
}
