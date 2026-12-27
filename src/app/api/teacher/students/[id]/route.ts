import { NextResponse } from "next/server";
import {
  isUuid,
  isValidUsername,
  normalizeUsername,
  requireTeacher,
  studentUsernameToEmail,
} from "../../_auth";
import { createAdminClient } from "@/lib/supabase/admin";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return NextResponse.json(
      { error: "Mã học sinh không hợp lệ." },
      { status: 400 },
    );
  }

  let body: {
    fullName?: unknown;
    username?: unknown;
    classId?: unknown;
    isLocked?: unknown;
    password?: unknown;
  };
  try {
    body = (await request.json()) as {
      fullName?: unknown;
      username?: unknown;
      classId?: unknown;
      isLocked?: unknown;
      password?: unknown;
    };
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu gửi lên không hợp lệ." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  const { data: existing, error: fetchError } = await admin
    .from("profiles")
    .select("id, role, username")
    .eq("id", id)
    .maybeSingle();

  if (fetchError || !existing || existing.role !== "student") {
    return NextResponse.json(
      { error: "Không tìm thấy học sinh." },
      { status: 404 },
    );
  }

  const profilePatch: {
    full_name?: string;
    username?: string;
    class_id?: string | null;
    is_locked?: boolean;
  } = {};

  if (body.fullName !== undefined) {
    const fullName =
      typeof body.fullName === "string" ? body.fullName.trim() : "";
    if (!fullName || fullName.length > 100) {
      return NextResponse.json(
        { error: "Họ và tên không hợp lệ." },
        { status: 400 },
      );
    }
    profilePatch.full_name = fullName;
  }

  let newUsername: string | undefined;
  if (body.username !== undefined) {
    const normalized =
      typeof body.username === "string" ? normalizeUsername(body.username) : "";
    if (!isValidUsername(normalized)) {
      return NextResponse.json(
        {
          error:
            "Tên đăng nhập gồm 2–50 ký tự, bắt đầu bằng chữ/số và chỉ chứa a-z, 0-9, . _ -",
        },
        { status: 400 },
      );
    }
    if (normalized !== existing.username?.toLowerCase()) {
      const { data: conflict } = await admin
        .from("profiles")
        .select("id")
        .eq("username", normalized)
        .neq("id", id)
        .maybeSingle();
      if (conflict) {
        return NextResponse.json(
          { error: `Tài khoản "${normalized}" đã tồn tại.` },
          { status: 409 },
        );
      }
      newUsername = normalized;
      profilePatch.username = normalized;
    }
  }

  if (body.classId !== undefined) {
    if (body.classId === null || body.classId === "") {
      profilePatch.class_id = null;
    } else if (typeof body.classId === "string" && isUuid(body.classId)) {
      const { data: cls } = await admin
        .from("classes")
        .select("id")
        .eq("id", body.classId)
        .maybeSingle();
      if (!cls) {
        return NextResponse.json(
          { error: "Lớp đã chọn không tồn tại." },
          { status: 400 },
        );
      }
      profilePatch.class_id = body.classId;
    } else {
      return NextResponse.json(
        { error: "Mã lớp không hợp lệ." },
        { status: 400 },
      );
    }
  }

  if (body.isLocked !== undefined) {
    profilePatch.is_locked = Boolean(body.isLocked);
  }

  let newPassword: string | undefined;
  if (body.password !== undefined) {
    if (typeof body.password !== "string" || body.password.length < 6) {
      return NextResponse.json(
        { error: "Mật khẩu mới phải có tối thiểu 6 ký tự." },
        { status: 400 },
      );
    }
    newPassword = body.password;
  }

  if (newPassword !== undefined || newUsername !== undefined) {
    const authUpdate: {
      password?: string;
      email?: string;
      email_confirm?: boolean;
    } = {};
    if (newPassword !== undefined) authUpdate.password = newPassword;
    if (newUsername !== undefined) {
      authUpdate.email = studentUsernameToEmail(newUsername);
      authUpdate.email_confirm = true;
    }

    const { error: authUpdateError } =
      await admin.auth.admin.updateUserById(id, authUpdate);

    if (authUpdateError) {
      return NextResponse.json(
        {
          error:
            authUpdateError.message || "Không thể cập nhật thông tin đăng nhập.",
        },
        { status: 500 },
      );
    }
  }

  if (Object.keys(profilePatch).length > 0) {
    const { error: updateError } = await admin
      .from("profiles")
      .update(profilePatch)
      .eq("id", id);

    if (updateError) {
      return NextResponse.json(
        { error: "Không thể cập nhật hồ sơ học sinh." },
        { status: 500 },
      );
    }
  }

  const { data: updated } = await admin
    .from("profiles")
    .select(
      "id, full_name, username, role, class_id, is_locked, created_at, classes(id, name, grade)",
    )
    .eq("id", id)
    .single();

  const clsRaw = updated?.classes as unknown;
  const cls = Array.isArray(clsRaw) ? clsRaw[0] : clsRaw;

  return NextResponse.json({
    student: updated
      ? {
          id: updated.id,
          full_name: updated.full_name,
          username: updated.username,
          role: updated.role,
          class_id: updated.class_id,
          is_locked: updated.is_locked,
          created_at: updated.created_at,
          class:
            cls && typeof cls === "object" && "id" in cls
              ? (cls as { id: string; name: string; grade: number })
              : null,
        }
      : null,
  });
}

export async function DELETE(_request: Request, context: RouteContext) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return NextResponse.json(
      { error: "Mã học sinh không hợp lệ." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("profiles")
    .select("id, role")
    .eq("id", id)
    .maybeSingle();

  if (!existing || existing.role !== "student") {
    return NextResponse.json(
      { error: "Không tìm thấy học sinh để xóa." },
      { status: 404 },
    );
  }

  // Also best-effort remove essay images from Storage before cascade delete
  const { data: submissions } = await admin
    .from("exam_submissions")
    .select("id")
    .eq("student_id", id);

  const submissionIds = (submissions ?? []).map((s) => s.id);
  if (submissionIds.length > 0) {
    const { data: imgs } = await admin
      .from("essay_images")
      .select("storage_path")
      .in("submission_id", submissionIds);
    const paths = (imgs ?? []).map((img) => img.storage_path).filter(Boolean);
    if (paths.length > 0) {
      await admin.storage.from("essay-submissions").remove(paths);
    }
  }

  const { error: deleteError } = await admin.auth.admin.deleteUser(id);
  if (deleteError) {
    return NextResponse.json(
      { error: "Không thể xóa tài khoản học sinh." },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true });
}
