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

const MAX_PASSWORD_LENGTH = 128;
const STORAGE_REMOVE_CHUNK_SIZE = 100;

function isAuthEmailConflictError(err: {
  code?: string;
  message?: string;
  status?: number;
}): boolean {
  const code = (err.code ?? "").toLowerCase();
  const msg = (err.message ?? "").toLowerCase();
  return (
    code === "email_exists" ||
    code === "user_already_exists" ||
    msg.includes("already been registered") ||
    msg.includes("already exists") ||
    msg.includes("duplicate key") ||
    (err.status === 422 && msg.includes("email"))
  );
}

async function rollbackAuthEmail(
  admin: ReturnType<typeof createAdminClient>,
  params: {
    studentId: string;
    oldEmail: string;
    attemptedEmail: string;
    updateError: unknown;
  },
): Promise<void> {
  const { studentId, oldEmail, attemptedEmail, updateError } = params;
  let rollbackError = (
    await admin.auth.admin.updateUserById(studentId, {
      email: oldEmail,
      email_confirm: true,
    })
  ).error;

  if (rollbackError) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    rollbackError = (
      await admin.auth.admin.updateUserById(studentId, {
        email: oldEmail,
        email_confirm: true,
      })
    ).error;
  }

  if (rollbackError) {
    console.error(
      "[teacher/students/patch] CRITICAL: Failed to rollback auth email after profiles.update failure:",
      {
        studentId,
        oldEmail,
        attemptedEmail,
        updateError,
        rollbackError,
      },
    );
  }
}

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

  // Tiền kiểm tra & chuẩn hóa đầy đủ trước khi chạm auth.users hoặc profiles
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
    if (
      typeof body.password !== "string" ||
      body.password.length < 6 ||
      body.password.length > MAX_PASSWORD_LENGTH
    ) {
      return NextResponse.json(
        {
          error: `Mật khẩu mới phải có từ 6 đến ${MAX_PASSWORD_LENGTH} ký tự.`,
        },
        { status: 400 },
      );
    }
    newPassword = body.password;
  }

  const hasProfilePatch = Object.keys(profilePatch).length > 0;

  if (newUsername !== undefined) {
    // Ghi nhận chính xác oldEmail trước khi cập nhật auth.users để có thể hoàn tác an toàn
    const { data: authUserData } = await admin.auth.admin.getUserById(id);
    const oldEmail =
      authUserData?.user?.email ??
      (existing.username ? studentUsernameToEmail(existing.username) : null);
    const newEmail = studentUsernameToEmail(newUsername);

    const { error: authEmailError } = await admin.auth.admin.updateUserById(
      id,
      {
        email: newEmail,
        email_confirm: true,
      },
    );

    if (authEmailError) {
      if (isAuthEmailConflictError(authEmailError)) {
        return NextResponse.json(
          { error: `Tài khoản "${newUsername}" đã tồn tại.` },
          { status: 409 },
        );
      }
      return NextResponse.json(
        {
          error:
            authEmailError.message || "Không thể cập nhật thông tin đăng nhập.",
        },
        { status: 500 },
      );
    }

    if (hasProfilePatch) {
      const { error: updateError } = await admin
        .from("profiles")
        .update(profilePatch)
        .eq("id", id);

      if (updateError) {
        if (oldEmail && oldEmail !== newEmail) {
          await rollbackAuthEmail(admin, {
            studentId: id,
            oldEmail,
            attemptedEmail: newEmail,
            updateError,
          });
        } else {
          console.error(
            "[teacher/students/patch] profiles.update failed without rollback target email:",
            { studentId: id, attemptedEmail: newEmail, updateError },
          );
        }

        if (updateError.code === "23505") {
          return NextResponse.json(
            { error: `Tài khoản "${newUsername}" đã tồn tại.` },
            { status: 409 },
          );
        }

        return NextResponse.json(
          { error: "Không thể cập nhật hồ sơ học sinh." },
          { status: 500 },
        );
      }
    }

    // Chỉ đổi mật khẩu sau khi profiles.update đã thành công để tránh đổi mật khẩu dở dang
    if (newPassword !== undefined) {
      const { error: authPasswordError } =
        await admin.auth.admin.updateUserById(id, {
          password: newPassword,
        });
      if (authPasswordError) {
        return NextResponse.json(
          {
            error:
              authPasswordError.message ||
              "Đã cập nhật hồ sơ nhưng không thể đặt lại mật khẩu.",
          },
          { status: 500 },
        );
      }
    }
  } else {
    // Không đổi username: ghi profiles trước, thành công mới đổi password (nếu có)
    if (hasProfilePatch) {
      const { error: updateError } = await admin
        .from("profiles")
        .update(profilePatch)
        .eq("id", id);

      if (updateError) {
        if (updateError.code === "23505") {
          return NextResponse.json(
            { error: "Thông tin học sinh bị trùng lặp." },
            { status: 409 },
          );
        }
        return NextResponse.json(
          { error: "Không thể cập nhật hồ sơ học sinh." },
          { status: 500 },
        );
      }
    }

    if (newPassword !== undefined) {
      const { error: authPasswordError } =
        await admin.auth.admin.updateUserById(id, {
          password: newPassword,
        });

      if (authPasswordError) {
        return NextResponse.json(
          {
            error:
              authPasswordError.message ||
              "Không thể cập nhật mật khẩu học sinh.",
          },
          { status: 500 },
        );
      }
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

  // Bước 1: Gom đầy đủ mọi storage_path ảnh tự luận của học sinh qua RPC (tránh cắt 1.000 dòng PostgREST)
  const { data: rawPaths, error: pathsError } = await admin.rpc(
    "get_student_essay_storage_paths",
    { p_student_id: id },
  );

  if (pathsError) {
    console.error(
      "[teacher/students/delete] get_student_essay_storage_paths error:",
      pathsError,
    );
    return NextResponse.json(
      { error: "Không thể đọc danh sách ảnh bài làm của học sinh trước khi xóa." },
      { status: 500 },
    );
  }

  const paths = Array.isArray(rawPaths)
    ? rawPaths.filter((p): p is string => typeof p === "string" && p.length > 0)
    : [];

  // Bước 2: Xóa auth.users TRƯỚC để Postgres cascade sạch profiles, exam_submissions, essay_images, exam_attempt_sessions
  const { error: deleteError } = await admin.auth.admin.deleteUser(id);
  if (deleteError) {
    console.error("[teacher/students/delete] auth.admin.deleteUser error:", {
      studentId: id,
      error: deleteError,
    });
    return NextResponse.json(
      { error: "Không thể xóa tài khoản học sinh." },
      { status: 500 },
    );
  }

  // Bước 3: SAU KHI DB đã xóa thành công mới dọn Storage theo chunk tối đa 100 tệp (có retry 1 lần)
  let storageFailedCount = 0;

  for (let i = 0; i < paths.length; i += STORAGE_REMOVE_CHUNK_SIZE) {
    const chunk = paths.slice(i, i + STORAGE_REMOVE_CHUNK_SIZE);
    let removeError = (
      await admin.storage.from("essay-submissions").remove(chunk)
    ).error;

    if (removeError) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      removeError = (
        await admin.storage.from("essay-submissions").remove(chunk)
      ).error;
    }

    if (removeError) {
      console.error(
        "[teacher/students/delete] Failed to remove storage chunk after user deletion:",
        { studentId: id, count: chunk.length, error: removeError },
      );
      storageFailedCount += chunk.length;
    }
  }

  return NextResponse.json({
    ok: true,
    ...(storageFailedCount > 0
      ? {
          storageWarning: `Đã xóa tài khoản học sinh nhưng có ${storageFailedCount} tệp ảnh trên Storage gặp lỗi mạng tạm thời; có thể dọn sau qua mục Tệp ảnh mồ côi.`,
        }
      : {}),
  });
}
