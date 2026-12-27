import { FileSpreadsheet, Plus, Users } from "lucide-react";

export default function TeacherStudentsPage() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          Quản lý Học sinh
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-sm font-medium text-muted-foreground opacity-70"
          >
            <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
            <span>Thêm hàng loạt Excel</span>
          </button>
          <button
            type="button"
            disabled
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-sm font-medium text-on-primary opacity-70"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Thêm học sinh</span>
          </button>
        </div>
      </div>

      <section className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
        <Users className="mx-auto mb-3 h-8 w-8 text-muted-foreground" aria-hidden="true" />
        <p className="text-sm font-semibold text-foreground">
          Khung phân hệ Quản lý Lớp &amp; Học sinh đã sẵn sàng
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Các chức năng tạo lớp khối 10–12, thêm học sinh đơn lẻ/hàng loạt qua
          Excel hoặc dán nhanh và xuất tài khoản sẽ được triển khai ở mốc tiếp
          theo.
        </p>
      </section>
    </div>
  );
}
