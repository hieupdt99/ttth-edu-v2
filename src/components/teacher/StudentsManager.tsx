"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Download,
  Edit3,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  Search,
  Trash2,
  TrendingUp,
  Unlock,
  Users,
  X,
} from "lucide-react";
import type {
  ClassWithCount,
  PaginationMeta,
  StudentWithClass,
} from "./types";
import { BulkImportStudentsModal } from "./BulkImportStudentsModal";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";
import { PaginationBar } from "./PaginationBar";
import { formatDateTimeVi } from "./format";
import { useToast } from "@/components/ui/ToastProvider";
import { useModalBehavior } from "@/components/ui/useModalBehavior";

const DEFAULT_PAGE_SIZE = 30;
const PAGE_SIZE_OPTIONS = [20, 30, 50];
const EXPORT_PAGE_SIZE = 100;
const MAX_EXPORT_PAGES = 50;
const MAX_EXPORT_ROWS = EXPORT_PAGE_SIZE * MAX_EXPORT_PAGES;

interface StudentsApiResponse {
  students?: StudentWithClass[];
  pagination?: PaginationMeta;
  error?: string;
}

interface ClassesApiResponse {
  classes?: ClassWithCount[];
  unassignedCount?: number;
  totalStudents?: number;
  lockedStudents?: number;
  error?: string;
}

export function StudentsManager() {
  const { toast } = useToast();
  const [classes, setClasses] = useState<ClassWithCount[]>([]);
  const [totalStudents, setTotalStudents] = useState(0);
  const [unassignedCount, setUnassignedCount] = useState(0);
  const [students, setStudents] = useState<StudentWithClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportWarning, setExportWarning] = useState<string | null>(null);

  // Filters & server-side pagination
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [classFilter, setClassFilter] = useState("all");
  const [gradeFilter, setGradeFilter] = useState("all");
  const [lockFilter, setLockFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
    total: 0,
    totalPages: 0,
  });

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  // Class modal
  const [classModalOpen, setClassModalOpen] = useState(false);
  const [editingClass, setEditingClass] = useState<ClassWithCount | null>(null);
  const [classNameInput, setClassNameInput] = useState("");
  const [classGradeInput, setClassGradeInput] = useState<10 | 11 | 12>(12);
  const [classSaving, setClassSaving] = useState(false);

  // Single student modal
  const [studentModalOpen, setStudentModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<StudentWithClass | null>(
    null,
  );
  const [stuName, setStuName] = useState("");
  const [stuUsername, setStuUsername] = useState("");
  const [stuPassword, setStuPassword] = useState("");
  const [stuClassId, setStuClassId] = useState("");
  const [stuSaving, setStuSaving] = useState(false);

  // Reset password modal
  const [pwStudent, setPwStudent] = useState<StudentWithClass | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [pwSaving, setPwSaving] = useState(false);

  // Bulk import modal
  const [bulkOpen, setBulkOpen] = useState(false);

  // Confirm delete modal (class or student)
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: "class"; item: ClassWithCount }
    | { kind: "student"; item: StudentWithClass }
    | null
  >(null);
  const [deleting, setDeleting] = useState(false);

  useModalBehavior(
    classModalOpen,
    () => setClassModalOpen(false),
    classSaving,
  );
  useModalBehavior(
    studentModalOpen,
    () => setStudentModalOpen(false),
    stuSaving,
  );
  useModalBehavior(Boolean(pwStudent), () => setPwStudent(null), pwSaving);

  // Debounce search input & reset to page 1 when effective query changes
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

  const loadClasses = useCallback(async () => {
    try {
      const clsRes = await fetch("/api/teacher/classes", { cache: "no-store" });
      const clsData = (await clsRes.json()) as ClassesApiResponse;
      if (!clsRes.ok) {
        throw new Error(clsData.error || "Lỗi tải danh sách lớp.");
      }
      const nextClasses = clsData.classes ?? [];
      const fallbackSum = nextClasses.reduce(
        (sum, cls) => sum + cls.student_count,
        0,
      );
      setClasses(nextClasses);
      setUnassignedCount(Number(clsData.unassignedCount ?? 0));
      setTotalStudents(
        typeof clsData.totalStudents === "number"
          ? clsData.totalStudents
          : fallbackSum,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Không thể tải danh sách lớp.",
      );
    }
  }, []);

  const loadStudents = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;

    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (classFilter !== "all") params.set("classId", classFilter);
      if (gradeFilter !== "all") params.set("grade", gradeFilter);
      if (lockFilter === "locked") params.set("locked", "true");
      else if (lockFilter === "active") params.set("locked", "false");
      if (debouncedSearch) params.set("q", debouncedSearch);
      params.set("page", String(page));
      params.set("pageSize", String(pageSize));

      const stuRes = await fetch(`/api/teacher/students?${params.toString()}`, {
        signal: controller.signal,
        cache: "no-store",
      });
      const stuData = (await stuRes.json()) as StudentsApiResponse;
      if (seq !== seqRef.current) return;

      if (!stuRes.ok) {
        throw new Error(stuData.error || "Lỗi tải danh sách học sinh.");
      }

      const nextList = stuData.students ?? [];
      const nextPagination = stuData.pagination ?? {
        page,
        pageSize,
        total: nextList.length,
        totalPages: nextList.length > 0 ? 1 : 0,
      };

      if (nextPagination.totalPages > 0 && page > nextPagination.totalPages) {
        setPage(nextPagination.totalPages);
        return;
      }

      setStudents(nextList);
      setPagination(nextPagination);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (seq !== seqRef.current) return;
      setError(
        err instanceof Error ? err.message : "Không thể tải danh sách học sinh.",
      );
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, [classFilter, gradeFilter, lockFilter, debouncedSearch, page, pageSize]);

  useEffect(() => {
    void loadClasses();
  }, [loadClasses]);

  useEffect(() => {
    void loadStudents();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadStudents]);

  function handleClassFilterChange(nextClass: string) {
    setClassFilter(nextClass);
    setPage(1);
    setExportWarning(null);
  }

  function handleGradeFilterChange(nextGrade: string) {
    setGradeFilter(nextGrade);
    setPage(1);
    setExportWarning(null);
  }

  function handleLockFilterChange(nextLock: string) {
    setLockFilter(nextLock);
    setPage(1);
    setExportWarning(null);
  }

  function handlePageSizeChange(nextSize: number) {
    setPageSize(nextSize);
    setPage(1);
  }

  function openCreateClass() {
    setEditingClass(null);
    setClassNameInput("");
    setClassGradeInput(12);
    setClassModalOpen(true);
  }

  function openEditClass(cls: ClassWithCount) {
    setEditingClass(cls);
    setClassNameInput(cls.name);
    setClassGradeInput(
      cls.grade === 10 || cls.grade === 11 || cls.grade === 12 ? cls.grade : 12,
    );
    setClassModalOpen(true);
  }

  async function handleSaveClass(e: React.FormEvent) {
    e.preventDefault();
    setClassSaving(true);
    setError(null);
    try {
      const url = editingClass
        ? `/api/teacher/classes/${editingClass.id}`
        : "/api/teacher/classes";
      const res = await fetch(url, {
        method: editingClass ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: classNameInput.trim(),
          grade: classGradeInput,
        }),
      });
      const data = (await res.json()) as {
        classItem?: ClassWithCount;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Không thể lưu thông tin lớp.");
        return;
      }
      if (data.classItem) {
        await Promise.all([loadClasses(), loadStudents()]);
      }
      setClassModalOpen(false);
      const msg = editingClass ? "Đã cập nhật lớp học." : "Đã tạo lớp mới.";
      setNotice(msg);
      toast.success(msg);
    } catch {
      setError("Lỗi mạng khi lưu lớp.");
      toast.error("Lỗi mạng khi lưu lớp.");
    } finally {
      setClassSaving(false);
    }
  }

  function handleDeleteClass(cls: ClassWithCount) {
    setDeleteTarget({ kind: "class", item: cls });
  }

  function openCreateStudent() {
    setEditingStudent(null);
    setStuName("");
    setStuUsername("");
    setStuPassword("");
    setStuClassId(classFilter !== "all" && classFilter !== "none" ? classFilter : classes[0]?.id ?? "");
    setStudentModalOpen(true);
  }

  function openEditStudent(stu: StudentWithClass) {
    setEditingStudent(stu);
    setStuName(stu.full_name);
    setStuUsername(stu.username ?? "");
    setStuPassword("");
    setStuClassId(stu.class_id ?? "");
    setStudentModalOpen(true);
  }

  async function handleSaveStudent(e: React.FormEvent) {
    e.preventDefault();
    setStuSaving(true);
    setError(null);
    try {
      if (editingStudent) {
        const res = await fetch(`/api/teacher/students/${editingStudent.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fullName: stuName.trim(),
            username: stuUsername.trim(),
            classId: stuClassId || null,
          }),
        });
        const data = (await res.json()) as {
          student?: StudentWithClass;
          error?: string;
        };
        if (!res.ok) {
          setError(data.error || "Không thể cập nhật học sinh.");
          return;
        }
        if (data.student) {
          await Promise.all([loadClasses(), loadStudents()]);
        }
        setNotice("Đã cập nhật thông tin học sinh.");
        toast.success("Đã cập nhật thông tin học sinh.");
      } else {
        const res = await fetch("/api/teacher/students", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fullName: stuName.trim(),
            username: stuUsername.trim(),
            password: stuPassword,
            classId: stuClassId || null,
          }),
        });
        const data = (await res.json()) as {
          student?: StudentWithClass;
          error?: string;
        };
        if (!res.ok) {
          setError(data.error || "Không thể thêm học sinh.");
          return;
        }
        if (data.student) {
          if (page !== 1) {
            setPage(1);
            await loadClasses();
          } else {
            await Promise.all([loadClasses(), loadStudents()]);
          }
        }
        const msg = `Đã tạo tài khoản học sinh "${stuUsername.trim()}".`;
        setNotice(msg);
        toast.success(msg);
      }
      setStudentModalOpen(false);
    } catch {
      setError("Lỗi mạng khi lưu học sinh.");
    } finally {
      setStuSaving(false);
    }
  }

  async function handleToggleLock(stu: StudentWithClass) {
    setError(null);
    const nextLocked = !stu.is_locked;
    try {
      const res = await fetch(`/api/teacher/students/${stu.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isLocked: nextLocked }),
      });
      const data = (await res.json()) as {
        student?: StudentWithClass;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Không thể đổi trạng thái khóa.");
        return;
      }
      if (lockFilter !== "all") {
        await Promise.all([loadClasses(), loadStudents()]);
      } else {
        setStudents((prev) =>
          prev.map((s) =>
            s.id === stu.id
              ? (data.student ?? { ...s, is_locked: nextLocked })
              : s,
          ),
        );
      }
      const msg = nextLocked
        ? `Đã khóa tài khoản "${stu.username}".`
        : `Đã mở khóa tài khoản "${stu.username}".`;
      setNotice(msg);
      toast.success(msg);
    } catch {
      setError("Lỗi mạng khi cập nhật trạng thái.");
      toast.error("Lỗi mạng khi cập nhật trạng thái.");
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!pwStudent) return;
    setPwSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/teacher/students/${pwStudent.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: newPassword }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || "Không thể đặt lại mật khẩu.");
        return;
      }
      const msg = `Đã đặt lại mật khẩu cho "${pwStudent.username}".`;
      setPwStudent(null);
      setNewPassword("");
      setNotice(msg);
      toast.success(msg);
    } catch {
      setError("Lỗi mạng khi đặt lại mật khẩu.");
      toast.error("Lỗi mạng khi đặt lại mật khẩu.");
    } finally {
      setPwSaving(false);
    }
  }

  function handleDeleteStudent(stu: StudentWithClass) {
    setDeleteTarget({ kind: "student", item: stu });
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    try {
      if (deleteTarget.kind === "class") {
        const cls = deleteTarget.item;
        const res = await fetch(`/api/teacher/classes/${cls.id}`, {
          method: "DELETE",
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          const msg = data.error || "Không thể xóa lớp.";
          setError(msg);
          toast.error(msg);
          return;
        }
        if (classFilter === cls.id) {
          setClassFilter("all");
          setPage(1);
          await loadClasses();
        } else {
          await Promise.all([loadClasses(), loadStudents()]);
        }
        const msg = `Đã xóa lớp "${cls.name}".`;
        setNotice(msg);
        toast.success(msg);
      } else {
        const stu = deleteTarget.item;
        const res = await fetch(`/api/teacher/students/${stu.id}`, {
          method: "DELETE",
        });
        const data = (await res.json()) as {
          error?: string;
          storageWarning?: string;
        };
        if (!res.ok) {
          const msg = data.error || "Không thể xóa học sinh.";
          setError(msg);
          toast.error(msg);
          return;
        }
        await Promise.all([loadClasses(), loadStudents()]);
        const msg = `Đã xóa học sinh "${stu.full_name}".`;
        setNotice(msg);
        toast.success(msg);
        if (data.storageWarning) {
          toast.info(data.storageWarning);
        }
      }
      setDeleteTarget(null);
    } catch {
      const msg = "Lỗi mạng khi xóa dữ liệu.";
      setError(msg);
      toast.error(msg);
    } finally {
      setDeleting(false);
    }
  }

  async function handleExportDirectory() {
    if (exporting || pagination.total === 0) return;

    const snapClass = classFilter;
    const snapGrade = gradeFilter;
    const snapLock = lockFilter;
    const snapSearch = debouncedSearch;

    setExporting(true);
    setExportWarning(null);
    setError(null);

    try {
      let rowsToExport: StudentWithClass[] = [];
      let truncated = false;
      let totalMatched = pagination.total;

      if (
        pagination.page === 1 &&
        pagination.total <= students.length &&
        students.length > 0 &&
        searchInput.trim() === snapSearch
      ) {
        rowsToExport = students;
      } else {
        for (let p = 1; p <= MAX_EXPORT_PAGES; p += 1) {
          const params = new URLSearchParams();
          if (snapClass !== "all") params.set("classId", snapClass);
          if (snapGrade !== "all") params.set("grade", snapGrade);
          if (snapLock === "locked") params.set("locked", "true");
          else if (snapLock === "active") params.set("locked", "false");
          if (snapSearch) params.set("q", snapSearch);
          params.set("page", String(p));
          params.set("pageSize", String(EXPORT_PAGE_SIZE));

          const res = await fetch(
            `/api/teacher/students?${params.toString()}`,
            { cache: "no-store" },
          );
          const data = (await res.json()) as StudentsApiResponse;
          if (!res.ok) {
            throw new Error(
              data.error || "Không thể tải đầy đủ danh sách học sinh để xuất Excel.",
            );
          }

          const batch = data.students ?? [];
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
        toast.info("Không có học sinh nào khớp bộ lọc để xuất Excel.");
        return;
      }

      const XLSX = await import("xlsx");
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([
        ["STT", "Họ và tên", "Tài khoản", "Lớp", "Khối", "Trạng thái", "Ngày tạo"],
        ...rowsToExport.map((s, idx) => [
          idx + 1,
          s.full_name,
          s.username ?? "",
          s.class?.name ?? "Chưa phân lớp",
          s.class?.grade ?? "",
          s.is_locked ? "Đang khóa" : "Hoạt động",
          formatDateTimeVi(s.created_at),
        ]),
      ]);
      ws["!cols"] = [
        { wch: 6 },
        { wch: 24 },
        { wch: 18 },
        { wch: 16 },
        { wch: 8 },
        { wch: 14 },
        { wch: 18 },
      ];
      XLSX.utils.book_append_sheet(wb, ws, "DanhSachHocSinh");
      XLSX.writeFile(wb, "danh_sach_hoc_sinh_ttth.xlsx");

      if (truncated) {
        const warnMsg = `Danh sách khớp bộ lọc có ${totalMatched.toLocaleString("vi-VN")} học sinh — đã xuất tối đa ${MAX_EXPORT_ROWS.toLocaleString("vi-VN")} học sinh mới nhất. Hãy thu hẹp bộ lọc theo lớp hoặc khối để xuất đầy đủ.`;
        setExportWarning(warnMsg);
        toast.info(warnMsg);
      } else {
        toast.success(
          `Đã xuất danh sách học sinh Excel (${rowsToExport.length} học sinh).`,
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Lỗi khi xuất danh sách Excel.";
      setError(msg);
      toast.error(msg);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          Quản lý Học sinh
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportDirectory}
            disabled={exporting || pagination.total === 0}
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            {exporting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{exporting ? "Đang xuất Excel..." : "Xuất Excel"}</span>
          </button>
          <button
            type="button"
            onClick={() => setBulkOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted"
          >
            <FileSpreadsheet className="h-4 w-4 text-secondary" aria-hidden="true" />
            <span>Thêm hàng loạt</span>
          </button>
          <button
            type="button"
            onClick={openCreateStudent}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-sm font-medium text-on-primary transition-colors hover:bg-primary-hover"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Thêm học sinh</span>
          </button>
        </div>
      </div>

      {exportWarning && (
        <div className="flex items-start justify-between gap-2 rounded-lg border border-warning/40 bg-warning-soft px-4 py-2.5 text-xs text-warning">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{exportWarning}</span>
          </div>
          <button
            type="button"
            onClick={() => setExportWarning(null)}
            aria-label="Đóng"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-2.5 text-sm text-destructive">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Đóng">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between rounded-lg border border-success/30 bg-success-soft px-4 py-2.5 text-sm text-success">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Đóng">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Classes CRUD Strip */}
      <section className="rounded-xl border border-border bg-card p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            Danh sách lớp ({classes.length})
          </h2>
          <button
            type="button"
            onClick={openCreateClass}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Thêm lớp</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => handleClassFilterChange("all")}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
              classFilter === "all"
                ? "border-secondary bg-primary-soft text-primary"
                : "border-border bg-card text-foreground hover:bg-muted"
            }`}
          >
            <span>Tất cả</span>
            <span className="rounded-full bg-muted px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
              {totalStudents}
            </span>
          </button>

          {classes.map((cls) => (
            <div
              key={cls.id}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                classFilter === cls.id
                  ? "border-secondary bg-primary-soft text-primary"
                  : "border-border bg-card text-foreground"
              }`}
            >
              <button
                type="button"
                onClick={() => handleClassFilterChange(cls.id)}
                className="inline-flex items-center gap-1.5 font-medium"
              >
                <span>{cls.name}</span>
                <span className="text-[11px] text-muted-foreground">
                  K{cls.grade}
                </span>
                <span className="rounded-full bg-muted px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                  {cls.student_count}
                </span>
              </button>
              <button
                type="button"
                onClick={() => openEditClass(cls)}
                aria-label={`Sửa lớp ${cls.name}`}
                className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Edit3 className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleDeleteClass(cls)}
                aria-label={`Xóa lớp ${cls.name}`}
                className="rounded p-0.5 text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          ))}

          {(unassignedCount > 0 || classFilter === "none") && (
            <button
              type="button"
              onClick={() => handleClassFilterChange("none")}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                classFilter === "none"
                  ? "border-secondary bg-primary-soft text-primary"
                  : "border-border bg-card text-muted-foreground hover:bg-muted"
              }`}
            >
              <span>Chưa phân lớp</span>
              <span className="rounded-full bg-muted px-1.5 py-0.5 font-mono text-[11px] tabular-nums">
                {unassignedCount}
              </span>
            </button>
          )}
        </div>
      </section>

      {/* Filter Bar & Student Table */}
      <section className="rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <div className="relative min-w-[220px] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Tìm theo họ tên hoặc tài khoản..."
              className="w-full rounded-lg border border-border bg-background py-2 pl-9 pr-8 text-sm text-foreground placeholder:text-muted-foreground"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Xóa từ khóa tìm kiếm"
                onClick={() => setSearchInput("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <select
            aria-label="Lọc theo khối"
            value={gradeFilter}
            onChange={(e) => handleGradeFilterChange(e.target.value)}
            className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground"
          >
            <option value="all">Mọi khối</option>
            <option value="10">Khối 10</option>
            <option value="11">Khối 11</option>
            <option value="12">Khối 12</option>
          </select>

          <select
            aria-label="Lọc theo trạng thái"
            value={lockFilter}
            onChange={(e) => handleLockFilterChange(e.target.value)}
            className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground"
          >
            <option value="all">Mọi trạng thái</option>
            <option value="active">Đang hoạt động</option>
            <option value="locked">Đang khóa</option>
          </select>

          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {pagination.total} HS
          </span>
        </div>

        {loading && students.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Đang tải danh sách học sinh...</span>
          </div>
        ) : students.length === 0 ? (
          <div className="p-12 text-center">
            <Users
              className="mx-auto mb-3 h-8 w-8 text-muted-foreground"
              aria-hidden="true"
            />
            <p className="text-sm font-semibold text-foreground">
              Không tìm thấy học sinh nào
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Thêm học sinh đơn lẻ hoặc nhập nhanh từ file Excel.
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
                  <th className="px-4 py-3 font-semibold">Họ và tên</th>
                  <th className="px-4 py-3 font-semibold">Tài khoản</th>
                  <th className="px-4 py-3 font-semibold">Lớp</th>
                  <th className="px-4 py-3 font-semibold">Trạng thái</th>
                  <th className="px-4 py-3 text-right font-semibold">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {students.map((stu) => (
                  <tr key={stu.id} className="hover:bg-background/70">
                    <td className="px-4 py-3 font-medium text-foreground">
                      <Link
                        href={`/teacher/students/${stu.id}`}
                        className="text-foreground transition-colors hover:text-secondary hover:underline"
                      >
                        {stu.full_name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-foreground">
                      {stu.username ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-xs text-foreground">
                      {stu.class ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 font-medium">
                          {stu.class.name}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">Chưa phân lớp</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          stu.is_locked
                            ? "bg-destructive-soft text-destructive"
                            : "bg-success-soft text-success"
                        }`}
                      >
                        {stu.is_locked ? "Đã khóa" : "Hoạt động"}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <Link
                          href={`/teacher/students/${stu.id}`}
                          title="Xem tiến độ"
                          aria-label={`Xem tiến độ ${stu.full_name}`}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-secondary hover:bg-primary-soft"
                        >
                          <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="hidden xl:inline">Xem tiến độ</span>
                        </Link>
                        <button
                          type="button"
                          onClick={() => openEditStudent(stu)}
                          title="Chỉnh sửa"
                          aria-label={`Sửa ${stu.full_name}`}
                          className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <Edit3 className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPwStudent(stu);
                            setNewPassword("");
                          }}
                          title="Đặt lại mật khẩu"
                          aria-label={`Đặt lại mật khẩu cho ${stu.full_name}`}
                          className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <KeyRound className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleLock(stu)}
                          title={stu.is_locked ? "Mở khóa tài khoản" : "Khóa tài khoản"}
                          aria-label={
                            stu.is_locked
                              ? `Mở khóa ${stu.full_name}`
                              : `Khóa ${stu.full_name}`
                          }
                          className={`rounded-lg p-1.5 ${
                            stu.is_locked
                              ? "text-success hover:bg-success-soft"
                              : "text-warning hover:bg-warning-soft"
                          }`}
                        >
                          {stu.is_locked ? (
                            <Unlock className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Lock className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteStudent(stu)}
                          title="Xóa học sinh"
                          aria-label={`Xóa ${stu.full_name}`}
                          className="rounded-lg p-1.5 text-destructive hover:bg-destructive-soft"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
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
        itemLabel="học sinh"
        loading={loading}
        pageSizeOptions={PAGE_SIZE_OPTIONS}
        alwaysShow
        onPageChange={setPage}
        onPageSizeChange={handlePageSizeChange}
      />

      {/* Class Create/Edit Modal */}
      {classModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !classSaving && setClassModalOpen(false)}
        >
          <form
            onSubmit={handleSaveClass}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-border bg-card shadow-lg"
          >
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="text-base font-semibold text-foreground">
                {editingClass ? "Sửa lớp học" : "Thêm lớp mới"}
              </h2>
              <button
                type="button"
                onClick={() => setClassModalOpen(false)}
                aria-label="Đóng"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-4 p-5">
              <div>
                <label className="mb-1 block text-xs font-medium text-foreground">
                  Tên lớp
                </label>
                <input
                  type="text"
                  required
                  value={classNameInput}
                  onChange={(e) => setClassNameInput(e.target.value)}
                  placeholder="Ví dụ: Toán 12N"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-foreground">
                  Khối lớp
                </label>
                <select
                  value={classGradeInput}
                  onChange={(e) =>
                    setClassGradeInput(Number(e.target.value) as 10 | 11 | 12)
                  }
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                >
                  <option value={10}>Khối 10</option>
                  <option value={11}>Khối 11</option>
                  <option value={12}>Khối 12</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-border px-5 py-3.5">
              <button
                type="button"
                onClick={() => setClassModalOpen(false)}
                className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={classSaving}
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-on-primary hover:bg-primary-hover disabled:opacity-60"
              >
                {classSaving && (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                )}
                <span>Lưu lớp</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Single Student Create/Edit Modal */}
      {studentModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !stuSaving && setStudentModalOpen(false)}
        >
          <form
            onSubmit={handleSaveStudent}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-border bg-card shadow-lg"
          >
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="text-base font-semibold text-foreground">
                {editingStudent ? "Sửa thông tin học sinh" : "Thêm học sinh mới"}
              </h2>
              <button
                type="button"
                onClick={() => setStudentModalOpen(false)}
                aria-label="Đóng"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-4 p-5">
              <div>
                <label className="mb-1 block text-xs font-medium text-foreground">
                  Họ và tên
                </label>
                <input
                  type="text"
                  required
                  value={stuName}
                  onChange={(e) => setStuName(e.target.value)}
                  placeholder="Nguyễn Văn An"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-foreground">
                  Tên đăng nhập (username)
                </label>
                <input
                  type="text"
                  required
                  value={stuUsername}
                  onChange={(e) => setStuUsername(e.target.value.toLowerCase())}
                  placeholder="an.nv12"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm text-foreground"
                />
              </div>
              {!editingStudent && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-foreground">
                    Mật khẩu (tối thiểu 6 ký tự)
                  </label>
                  <input
                    type="text"
                    required
                    minLength={6}
                    value={stuPassword}
                    onChange={(e) => setStuPassword(e.target.value)}
                    placeholder="MatKhau123"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm text-foreground"
                  />
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs font-medium text-foreground">
                  Lớp học
                </label>
                <select
                  value={stuClassId}
                  onChange={(e) => setStuClassId(e.target.value)}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                >
                  <option value="">-- Chưa phân lớp --</option>
                  {classes.map((cls) => (
                    <option key={cls.id} value={cls.id}>
                      {cls.name} (Khối {cls.grade})
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-border px-5 py-3.5">
              <button
                type="button"
                onClick={() => setStudentModalOpen(false)}
                className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={stuSaving}
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-on-primary hover:bg-primary-hover disabled:opacity-60"
              >
                {stuSaving && (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                )}
                <span>{editingStudent ? "Lưu thay đổi" : "Tạo tài khoản"}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reset Password Modal */}
      {pwStudent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !pwSaving && setPwStudent(null)}
        >
          <form
            onSubmit={handleResetPassword}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-border bg-card shadow-lg"
          >
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="text-base font-semibold text-foreground">
                Đặt lại mật khẩu
              </h2>
              <button
                type="button"
                onClick={() => setPwStudent(null)}
                aria-label="Đóng"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-3 p-5">
              <p className="text-xs text-muted-foreground">
                Học sinh:{" "}
                <strong className="text-foreground">{pwStudent.full_name}</strong>{" "}
                (<span className="font-mono">{pwStudent.username}</span>)
              </p>
              <div>
                <label className="mb-1 block text-xs font-medium text-foreground">
                  Mật khẩu mới (tối thiểu 6 ký tự)
                </label>
                <input
                  type="text"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="MatKhauMoi123"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm text-foreground"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-border px-5 py-3.5">
              <button
                type="button"
                onClick={() => setPwStudent(null)}
                className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={pwSaving}
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-on-primary hover:bg-primary-hover disabled:opacity-60"
              >
                {pwSaving && (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                )}
                <span>Cập nhật</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Bulk Import Modal */}
      <BulkImportStudentsModal
        open={bulkOpen}
        classes={classes}
        onClose={() => setBulkOpen(false)}
        onImported={() => {
          if (page !== 1) {
            setPage(1);
            void loadClasses();
          } else {
            void Promise.all([loadClasses(), loadStudents()]);
          }
        }}
      />
      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title={
          deleteTarget?.kind === "class"
            ? `Xóa lớp "${deleteTarget.item.name}"?`
            : deleteTarget?.kind === "student"
              ? `Xóa học sinh "${deleteTarget.item.full_name}"?`
              : "Xóa dữ liệu?"
        }
        description={
          deleteTarget?.kind === "class"
            ? `Học sinh trong lớp "${deleteTarget.item.name}" sẽ chuyển sang trạng thái chưa phân lớp.`
            : deleteTarget?.kind === "student"
              ? `Xóa vĩnh viễn tài khoản "${deleteTarget.item.full_name}" (${deleteTarget.item.username ?? ""}) cùng toàn bộ bài nộp của học sinh này?`
              : ""
        }
        confirmLabel={
          deleteTarget?.kind === "class" ? "Xóa lớp" : "Xóa học sinh"
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
