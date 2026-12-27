"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { HardDrive, Trash2 } from "lucide-react";
import { formatBytes } from "./format";
import { StorageCleanupModal } from "./StorageCleanupModal";

const ONE_GB_BYTES = 1024 * 1024 * 1024;

interface DashboardStorageCardProps {
  initialUsedBytes: number;
}

export function DashboardStorageCard({
  initialUsedBytes,
}: DashboardStorageCardProps) {
  const router = useRouter();
  const [usedBytes, setUsedBytes] = useState(initialUsedBytes);
  const [open, setOpen] = useState(false);

  const percent = Math.min(100, (usedBytes / ONE_GB_BYTES) * 100);

  async function refresh() {
    try {
      const res = await fetch("/api/teacher/storage/cleanup");
      if (res.ok) {
        const data = (await res.json()) as { usedBytes?: number };
        if (typeof data.usedBytes === "number") {
          setUsedBytes(data.usedBytes);
        }
      }
    } catch {
      // ignore transient error
    }
    router.refresh();
  }

  return (
    <>
      <div className="rounded-xl border border-border bg-card p-5">
        <div className="flex items-center justify-between">
          <p className="text-xs font-medium text-muted-foreground">
            Dung lượng ảnh / 1 GB
          </p>
          <span className="rounded-lg bg-success-soft p-2 text-success">
            <HardDrive className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>
        <p className="mt-3 font-mono text-2xl font-semibold tabular-nums text-foreground">
          {formatBytes(usedBytes)}
        </p>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div
            className={`h-full rounded-full ${
              percent >= 80
                ? "bg-destructive"
                : percent >= 50
                  ? "bg-warning"
                  : "bg-success"
            }`}
            style={{ width: `${Math.max(percent, usedBytes > 0 ? 2 : 0)}%` }}
          />
        </div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {percent.toFixed(1)}% hạn mức
          </p>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-secondary transition-colors hover:bg-muted"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            <span>Dọn ảnh cũ</span>
          </button>
        </div>
      </div>

      <StorageCleanupModal
        open={open}
        onClose={() => setOpen(false)}
        onCleaned={() => {
          void refresh();
        }}
      />
    </>
  );
}
