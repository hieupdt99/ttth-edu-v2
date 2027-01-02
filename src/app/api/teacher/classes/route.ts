import { NextResponse } from "next/server";
import { requireTeacher } from "../_auth";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET() {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const admin = createAdminClient();

  const [
    { data: classes, error: classesError },
    { data: countRows, error: countsError },
  ] = await Promise.all([
    admin
      .from("classes")
      .select("id, name, grade, created_at")
      .order("grade", { ascending: true })
      .order("name", { ascending: true }),
    admin.rpc("get_class_student_counts"),
  ]);

  if (classesError) {
    return NextResponse.json(
      { error: "Không thể tải danh sách lớp." },
      { status: 500 },
    );
  }
  if (countsError) {
    console.error("[classes] get_class_student_counts error:", countsError);
    return NextResponse.json(
      { error: "Không thể đếm sĩ số lớp." },
      { status: 500 },
    );
  }

  const countMap = new Map<string, number>();
  let unassignedCount = 0;
  let totalStudents = 0;
  let lockedStudents = 0;

  for (const row of countRows ?? []) {
    const count = Number(row.student_count ?? 0);
    const locked = Number(row.locked_count ?? 0);
    totalStudents += count;
    lockedStudents += locked;
    if (row.class_id) {
      countMap.set(row.class_id, count);
    } else {
      unassignedCount += count;
    }
  }

  return NextResponse.json({
    classes: (classes ?? []).map((cls) => ({
      ...cls,
      student_count: countMap.get(cls.id) ?? 0,
    })),
    unassignedCount,
    totalStudents,
    lockedStudents,
  });
}

export async function POST(request: Request) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  let body: { name?: unknown; grade?: unknown };
  try {
    body = (await request.json()) as { name?: unknown; grade?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu gửi lên không hợp lệ." },
      { status: 400 },
    );
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const gradeNum = Number(body.grade);

  if (!name || name.length > 60) {
    return NextResponse.json(
      { error: "Tên lớp phải từ 1 đến 60 ký tự." },
      { status: 400 },
    );
  }

  if (gradeNum !== 10 && gradeNum !== 11 && gradeNum !== 12) {
    return NextResponse.json(
      { error: "Khối lớp phải là 10, 11 hoặc 12." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("classes")
    .insert({ name, grade: gradeNum })
    .select("id, name, grade, created_at")
    .single();

  if (error) {
    if (error.code === "23505") {
      return NextResponse.json(
        { error: `Lớp "${name}" đã tồn tại.` },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: "Không thể tạo lớp mới." },
      { status: 500 },
    );
  }

  return NextResponse.json(
    { classItem: { ...data, student_count: 0 } },
    { status: 201 },
  );
}
