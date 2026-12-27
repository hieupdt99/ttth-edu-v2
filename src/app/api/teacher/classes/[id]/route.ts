import { NextResponse } from "next/server";
import { isUuid, requireTeacher } from "../../_auth";
import { createAdminClient } from "@/lib/supabase/admin";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "Mã lớp không hợp lệ." }, { status: 400 });
  }

  let body: { name?: unknown; grade?: unknown };
  try {
    body = (await request.json()) as { name?: unknown; grade?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu gửi lên không hợp lệ." },
      { status: 400 },
    );
  }

  const patch: { name?: string; grade?: number } = {};
  if (body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 60) {
      return NextResponse.json(
        { error: "Tên lớp phải từ 1 đến 60 ký tự." },
        { status: 400 },
      );
    }
    patch.name = name;
  }

  if (body.grade !== undefined) {
    const gradeNum = Number(body.grade);
    if (gradeNum !== 10 && gradeNum !== 11 && gradeNum !== 12) {
      return NextResponse.json(
        { error: "Khối lớp phải là 10, 11 hoặc 12." },
        { status: 400 },
      );
    }
    patch.grade = gradeNum;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json(
      { error: "Không có thông tin cần cập nhật." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("classes")
    .update(patch)
    .eq("id", id)
    .select("id, name, grade, created_at")
    .maybeSingle();

  if (error) {
    if (error.code === "23505") {
      return NextResponse.json(
        { error: "Tên lớp này đã tồn tại." },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: "Không thể cập nhật thông tin lớp." },
      { status: 500 },
    );
  }

  if (!data) {
    return NextResponse.json({ error: "Không tìm thấy lớp." }, { status: 404 });
  }

  const { count } = await admin
    .from("profiles")
    .select("*", { count: "exact", head: true })
    .eq("role", "student")
    .eq("class_id", id);

  return NextResponse.json({
    classItem: { ...data, student_count: count ?? 0 },
  });
}

export async function DELETE(_request: Request, context: RouteContext) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "Mã lớp không hợp lệ." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { error } = await admin.from("classes").delete().eq("id", id);

  if (error) {
    return NextResponse.json(
      { error: "Không thể xóa lớp này." },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true });
}
