"use client";

import { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
  X,
} from "lucide-react";
import {
  USERNAME_REGEX,
  deduplicateUsername,
  generateBaseStudentUsername,
} from "@/lib/username";
import { useModalBehavior } from "@/components/ui/useModalBehavior";
import type { ClassWithCount } from "./types";

interface BulkImportStudentsModalProps {
  open: boolean;
  classes: ClassWithCount[];
  existingUsernames: Set<string>;
  onClose: () => void;
  onImported: (created: CreatedAccountItem[]) => void;
}

interface ParsedStudentRow {
  rowIndex: number;
  fullName: string;
  username: string;
  isAutoUsername: boolean;
  password: string;
  className: string;
  classId: string | null;
  status: "valid" | "duplicate" | "error";
  message: string;
}

interface CreatedAccountItem {
  id: string;
  fullName: string;
  username: string;
  password: string;
  classId: string | null;
  className: string;
  grade: number | null;
  createdAt?: string;
}

function buildPreviewRows(
  rawRows: Array<{
    fullName: string;
    username: string;
    password: string;
    className: string;
  }>,
  classes: ClassWithCount[],
  defaultClassId: string,
  existingUsernames: Set<string>,
  usernameOverrides: Record<number, string>,
): ParsedStudentRow[] {
  const classByName = new Map<string, ClassWithCount>();
  for (const cls of classes) {
    classByName.set(cls.name.trim().toLowerCase(), cls);
  }
  const defaultCls = classes.find((c) => c.id === defaultClassId) ?? null;

  // Reserve explicit usernames (from file/paste or manual edit) before auto-generating empty ones
  const reserved = new Set<string>(existingUsernames);
  const resolvedInputs = rawRows.map((r, idx) => {
    const rowIndex = idx + 1;
    const fullName = r.fullName.trim();
    const rawClassName = r.className.trim();
    const resolvedClass = rawClassName
      ? classByName.get(rawClassName.toLowerCase()) ?? defaultCls
      : defaultCls;
    const hasOverride = Object.prototype.hasOwnProperty.call(
      usernameOverrides,
      rowIndex,
    );
    const explicitUsername = (
      hasOverride ? usernameOverrides[rowIndex] : r.username
    )
      .trim()
      .toLowerCase();
    if (explicitUsername) {
      reserved.add(explicitUsername);
    }
    return {
      rowIndex,
      fullName,
      password: r.password.trim(),
      rawClassName,
      resolvedClass,
      explicitUsername,
      hasOverride,
    };
  });

  // Track duplicates across the batch strictly by final username
  const seenInBatch = new Set<string>();

  return resolvedInputs.map((item) => {
    const { rowIndex, fullName, password, rawClassName, resolvedClass } = item;

    let username = item.explicitUsername;
    let isAutoUsername = false;

    if (!username && fullName) {
      const base = generateBaseStudentUsername(
        resolvedClass?.name ?? rawClassName,
        fullName,
      );
      if (base) {
        username = deduplicateUsername(base, reserved);
        reserved.add(username);
        isAutoUsername = true;
      }
    }

    if (!fullName) {
      return {
        rowIndex,
        fullName,
        username,
        isAutoUsername,
        password,
        className: resolvedClass?.name ?? rawClassName,
        classId: resolvedClass?.id ?? null,
        status: "error",
        message: "Thiếu họ tên",
      };
    }

    if (!USERNAME_REGEX.test(username)) {
      return {
        rowIndex,
        fullName,
        username,
        isAutoUsername,
        password,
        className: resolvedClass?.name ?? rawClassName,
        classId: resolvedClass?.id ?? null,
        status: "error",
        message:
          "Tài khoản không hợp lệ (2–50 ký tự, bắt đầu bằng chữ/số, chỉ chứa a-z, 0-9, ._ -)",
      };
    }

    if (password.length < 6) {
      return {
        rowIndex,
        fullName,
        username,
        isAutoUsername,
        password,
        className: resolvedClass?.name ?? rawClassName,
        classId: resolvedClass?.id ?? null,
        status: "error",
        message: "Mật khẩu < 6 ký tự",
      };
    }

    if (existingUsernames.has(username)) {
      return {
        rowIndex,
        fullName,
        username,
        isAutoUsername,
        password,
        className: resolvedClass?.name ?? rawClassName,
        classId: resolvedClass?.id ?? null,
        status: "duplicate",
        message: "Đã tồn tại trên hệ thống",
      };
    }

    if (seenInBatch.has(username)) {
      return {
        rowIndex,
        fullName,
        username,
        isAutoUsername,
        password,
        className: resolvedClass?.name ?? rawClassName,
        classId: resolvedClass?.id ?? null,
        status: "duplicate",
        message: "Trùng trong danh sách nhập",
      };
    }

    seenInBatch.add(username);
    return {
      rowIndex,
      fullName,
      username,
      isAutoUsername,
      password,
      className: resolvedClass?.name ?? "",
      classId: resolvedClass?.id ?? null,
      status: "valid",
      message:
        rawClassName && !classByName.has(rawClassName.toLowerCase())
          ? defaultCls
            ? `Dùng lớp mặc định (${defaultCls.name})`
            : "Chưa gán lớp"
          : isAutoUsername
            ? "Tự sinh · Hợp lệ"
            : "Hợp lệ",
    };
  });
}

function isHeaderRow(cells: string[]): boolean {
  const joined = cells.join(" ").toLowerCase();
  return (
    joined.includes("họ tên") ||
    joined.includes("họ và tên") ||
    joined.includes("username") ||
    joined.includes("tài khoản") ||
    joined.includes("mật khẩu")
  );
}

export function BulkImportStudentsModal({
  open,
  classes,
  existingUsernames,
  onClose,
  onImported,
}: BulkImportStudentsModalProps) {
  const [tab, setTab] = useState<"excel" | "paste">("excel");
  const [defaultClassId, setDefaultClassId] = useState(classes[0]?.id ?? "");
  const [excelRawRows, setExcelRawRows] = useState<
    Array<{
      fullName: string;
      username: string;
      password: string;
      className: string;
    }>
  >([]);
  const [excelFileName, setExcelFileName] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [usernameOverrides, setUsernameOverrides] = useState<
    Record<number, string>
  >({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<{
    created: CreatedAccountItem[];
    failed: Array<{ index: number; username: string; reason: string }>;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const rawRows = useMemo(() => {
    if (tab === "excel") return excelRawRows;
    if (!pasteText.trim()) return [];
    const lines = pasteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const parsed = lines.map((line) => {
      const parts = line.includes("\t")
        ? line.split("\t")
        : line.includes(";")
          ? line.split(";")
          : line.split(",");
      return parts.map((p) => p.trim());
    });
    const startIdx = parsed.length > 0 && isHeaderRow(parsed[0]) ? 1 : 0;
    return parsed.slice(startIdx).map((cols) => ({
      fullName: cols[0] ?? "",
      username: cols[1] ?? "",
      password: cols[2] ?? "",
      className: cols[3] ?? "",
    }));
  }, [tab, excelRawRows, pasteText]);

  const previewRows = useMemo(
    () =>
      buildPreviewRows(
        rawRows,
        classes,
        defaultClassId,
        existingUsernames,
        usernameOverrides,
      ),
    [rawRows, classes, defaultClassId, existingUsernames, usernameOverrides],
  );

  const validRows = previewRows.filter((r) => r.status === "valid");
  const dupCount = previewRows.filter((r) => r.status === "duplicate").length;
  const errCount = previewRows.filter((r) => r.status === "error").length;

  useModalBehavior(open, handleResetAndClose, submitting);

  if (!open) return null;

  async function handleDownloadTemplate() {
    const XLSX = await import("xlsx");
    const sampleClass = classes[0]?.name ?? "Toán 12N";
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ["Họ tên", "Tài khoản (trống = tự sinh)", "Mật khẩu", "Lớp"],
      ["Nguyễn Văn Vinh", "", "MatKhau123", sampleClass],
      ["Đặng Minh Đức", "", "MatKhau456", sampleClass],
    ]);
    ws["!cols"] = [{ wch: 24 }, { wch: 26 }, { wch: 16 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, ws, "MauHocSinh");
    XLSX.writeFile(wb, "mau_nhap_hoc_sinh_ttth.xlsx");
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setImportResult(null);
    setUsernameOverrides({});
    try {
      const XLSX = await import("xlsx");
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: "array" });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(firstSheet, {
        header: 1,
        defval: "",
      });
      const rows = matrix
        .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? "").trim()) : []))
        .filter((r) => r.some(Boolean));
      const startIdx = rows.length > 0 && isHeaderRow(rows[0]) ? 1 : 0;
      const mapped = rows.slice(startIdx).map((cols) => ({
        fullName: cols[0] ?? "",
        username: cols[1] ?? "",
        password: cols[2] ?? "",
        className: cols[3] ?? "",
      }));
      setExcelFileName(file.name);
      setExcelRawRows(mapped);
    } catch {
      setError("Không thể đọc file Excel/CSV. Vui lòng kiểm tra định dạng.");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleSubmit() {
    if (validRows.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/teacher/students/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          defaultClassId: defaultClassId || null,
          rows: validRows.map((r) => ({
            fullName: r.fullName,
            username: r.username,
            password: r.password,
            classId: r.classId,
            className: r.className,
          })),
        }),
      });
      const data = (await res.json()) as {
        created?: CreatedAccountItem[];
        failed?: Array<{ index: number; username: string; reason: string }>;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Không thể nhập danh sách học sinh.");
        return;
      }
      const createdList = data.created ?? [];
      setImportResult({
        created: createdList,
        failed: data.failed ?? [],
      });
      if (createdList.length > 0) {
        onImported(createdList);
      }
    } catch {
      setError("Lỗi mạng khi tạo tài khoản hàng loạt.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleExportCreatedAccounts() {
    if (!importResult || importResult.created.length === 0) return;
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ["STT", "Họ tên", "Tài khoản", "Mật khẩu", "Lớp", "Khối"],
      ...importResult.created.map((item, i) => [
        i + 1,
        item.fullName,
        item.username,
        item.password,
        item.className,
        item.grade ?? "",
      ]),
    ]);
    ws["!cols"] = [
      { wch: 6 },
      { wch: 24 },
      { wch: 18 },
      { wch: 16 },
      { wch: 14 },
      { wch: 8 },
    ];
    XLSX.utils.book_append_sheet(wb, ws, "TaiKhoanMoi");
    XLSX.writeFile(wb, "tai_khoan_hoc_sinh_moi_ttth.xlsx");
  }

  function handleResetAndClose() {
    setExcelRawRows([]);
    setExcelFileName("");
    setPasteText("");
    setUsernameOverrides({});
    setError(null);
    setImportResult(null);
    onClose();
  }

  function handleUsernameChange(rowIndex: number, value: string) {
    setUsernameOverrides((prev) => ({
      ...prev,
      [rowIndex]: value,
    }));
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-import-title"
      onClick={() => !submitting && handleResetAndClose()}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-xl border border-border bg-card shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="h-5 w-5 text-primary" aria-hidden="true" />
            <h2
              id="bulk-import-title"
              className="text-base font-semibold text-foreground"
            >
              Thêm học sinh hàng loạt
            </h2>
          </div>
          <button
            type="button"
            onClick={handleResetAndClose}
            aria-label="Đóng"
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Tabs + Default Class */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => {
                  setTab("excel");
                  setImportResult(null);
                  setUsernameOverrides({});
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                  tab === "excel"
                    ? "bg-primary text-on-primary"
                    : "bg-muted text-foreground hover:bg-border/60"
                }`}
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tải file Excel / CSV</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("paste");
                  setImportResult(null);
                  setUsernameOverrides({});
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                  tab === "paste"
                    ? "bg-primary text-on-primary"
                    : "bg-muted text-foreground hover:bg-border/60"
                }`}
              >
                <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Dán nhanh nhiều dòng</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <label
                htmlFor="bulk-default-class"
                className="text-xs font-medium text-muted-foreground"
              >
                Lớp mặc định:
              </label>
              <select
                id="bulk-default-class"
                value={defaultClassId}
                onChange={(e) => {
                  setDefaultClassId(e.target.value);
                  setUsernameOverrides({});
                }}
                className="rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs text-foreground"
              >
                <option value="">-- Không chọn --</option>
                {classes.map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {cls.name} (Khối {cls.grade})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {tab === "excel" ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-background p-5">
              <div className="space-y-1">
                <p className="text-sm font-medium text-foreground">
                  {excelFileName
                    ? `Đã đọc: ${excelFileName} (${excelRawRows.length} dòng)`
                    : "Chọn file .xlsx hoặc .csv theo thứ tự cột: Họ tên | Tài khoản | Mật khẩu | Lớp"}
                </p>
                <p className="text-xs text-muted-foreground">
                  Để trống cột Tài khoản để hệ thống tự sinh theo mẫu{" "}
                  <span className="font-mono text-foreground">
                    &lt;ma_lop&gt;-&lt;viet_tat_ho_ten&gt;
                  </span>{" "}
                  (vd: <span className="font-mono text-foreground">12n-nvv</span>).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-foreground hover:bg-muted"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Tải file mẫu (.xlsx)</span>
                </button>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-secondary px-3 py-2 text-xs font-medium text-on-secondary hover:opacity-90">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Chọn file Excel</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <label
                htmlFor="bulk-paste-area"
                className="block text-xs font-medium text-muted-foreground"
              >
                Dán từ Excel / Google Sheets (Họ tên [Tab] Tài khoản để trống = tự
                sinh [Tab] Mật khẩu [Tab] Lớp)
              </label>
              <textarea
                id="bulk-paste-area"
                rows={6}
                value={pasteText}
                onChange={(e) => {
                  setPasteText(e.target.value);
                  setImportResult(null);
                  setUsernameOverrides({});
                }}
                placeholder={
                  "Nguyễn Văn Vinh\t\tMatKhau123\tToán 12N\nĐặng Minh Đức\t\tMatKhau456"
                }
                className="w-full rounded-lg border border-border bg-background p-3 font-mono text-xs text-foreground placeholder:text-muted-foreground/70"
              />
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive-soft px-3 py-2 text-xs text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* Import Result Summary */}
          {importResult && (
            <div className="space-y-2 rounded-xl border border-success/30 bg-success-soft p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-medium text-success">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Đã tạo thành công {importResult.created.length} tài khoản
                    {importResult.failed.length > 0
                      ? ` · ${importResult.failed.length} dòng thất bại`
                      : ""}
                    .
                  </span>
                </div>
                {importResult.created.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportCreatedAccounts}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-on-primary hover:bg-primary-hover"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Xuất Excel tài khoản vừa tạo</span>
                  </button>
                )}
              </div>
              {importResult.failed.length > 0 && (
                <ul className="max-h-28 space-y-0.5 overflow-y-auto text-xs text-destructive">
                  {importResult.failed.map((f, i) => (
                    <li key={`${f.username}-${i}`}>
                      Dòng {f.index} ({f.username || "?"}): {f.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Preview Table */}
          {previewRows.length > 0 && !importResult && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="font-semibold text-foreground">
                  Xem trước ({previewRows.length} dòng):
                </span>
                <span className="rounded-full bg-success-soft px-2.5 py-0.5 font-mono font-medium tabular-nums text-success">
                  Hợp lệ: {validRows.length}
                </span>
                <span className="rounded-full bg-warning-soft px-2.5 py-0.5 font-mono font-medium tabular-nums text-warning">
                  Trùng: {dupCount}
                </span>
                <span className="rounded-full bg-destructive-soft px-2.5 py-0.5 font-mono font-medium tabular-nums text-destructive">
                  Lỗi: {errCount}
                </span>
              </div>

              <div className="max-h-72 overflow-auto rounded-lg border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-semibold">#</th>
                      <th className="px-3 py-2 font-semibold">Họ tên</th>
                      <th className="px-3 py-2 font-semibold">
                        Tài khoản (có thể sửa tay)
                      </th>
                      <th className="px-3 py-2 font-semibold">Mật khẩu</th>
                      <th className="px-3 py-2 font-semibold">Lớp</th>
                      <th className="px-3 py-2 font-semibold">Kiểm tra</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-card">
                    {previewRows.map((row) => (
                      <tr
                        key={row.rowIndex}
                        className={
                          row.status === "error"
                            ? "bg-destructive-soft/40"
                            : row.status === "duplicate"
                              ? "bg-warning-soft/40"
                              : ""
                        }
                      >
                        <td className="px-3 py-2 font-mono tabular-nums text-muted-foreground">
                          {row.rowIndex}
                        </td>
                        <td className="px-3 py-2 font-medium text-foreground">
                          {row.fullName || "—"}
                        </td>
                        <td className="px-3 py-1.5">
                          <input
                            type="text"
                            aria-label={`Tài khoản dòng ${row.rowIndex}`}
                            value={row.username}
                            onChange={(e) =>
                              handleUsernameChange(row.rowIndex, e.target.value)
                            }
                            className="w-36 rounded-md border border-border bg-background px-2 py-1 font-mono text-xs text-foreground focus:border-secondary focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2 font-mono text-muted-foreground">
                          {row.password || "—"}
                        </td>
                        <td className="px-3 py-2 text-foreground">
                          {row.className || "—"}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              row.status === "valid"
                                ? "bg-success-soft text-success"
                                : row.status === "duplicate"
                                  ? "bg-warning-soft text-warning"
                                  : "bg-destructive-soft text-destructive"
                            }`}
                          >
                            {row.message}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3.5">
          <button
            type="button"
            onClick={handleResetAndClose}
            className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
          >
            Đóng
          </button>
          {!importResult && (
            <button
              type="button"
              disabled={submitting || validRows.length === 0}
              onClick={handleSubmit}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
              )}
              <span>
                {submitting
                  ? "Đang tạo tài khoản..."
                  : `Tạo ${validRows.length} tài khoản hợp lệ`}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
