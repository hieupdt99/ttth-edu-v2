import { NextResponse } from "next/server";
import {
  isUuid,
  isValidUsername,
  normalizeUsername,
  requireTeacher,
  studentUsernameToEmail,
} from "../../_auth";
import {
  deduplicateUsername,
  generateBaseStudentUsername,
} from "@/lib/username";
import { createAdminClient } from "@/lib/supabase/admin";

interface BulkStudentInput {
  fullName?: string;
  username?: string;
  password?: string;
  classId?: string | null;
  className?: string | null;
}

export async function POST(request: Request) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  let body: {
    rows?: BulkStudentInput[];
    defaultClassId?: string | null;
  };
  try {
    body = (await request.json()) as {
      rows?: BulkStudentInput[];
      defaultClassId?: string | null;
    };
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu gửi lên không hợp lệ." },
      { status: 400 },
    );
  }

  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (rows.length === 0) {
    return NextResponse.json(
      { error: "Danh sách học sinh trống." },
      { status: 400 },
    );
  }

  if (rows.length > 500) {
    return NextResponse.json(
      { error: "Mỗi lần chỉ nhập tối đa 500 học sinh." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();

  const [
    { data: classesData, error: classesError },
    { data: existingProfiles, error: profilesError },
  ] = await Promise.all([
    admin.from("classes").select("id, name, grade"),
    admin.from("profiles").select("username").not("username", "is", null),
  ]);

  if (classesError || profilesError) {
    return NextResponse.json(
      { error: "Không thể kiểm tra dữ liệu lớp và tài khoản hiện có." },
      { status: 500 },
    );
  }

  const classById = new Map<string, { id: string; name: string; grade: number }>();
  const classByName = new Map<string, { id: string; name: string; grade: number }>();
  for (const cls of classesData ?? []) {
    classById.set(cls.id, cls);
    classByName.set(cls.name.trim().toLowerCase(), cls);
  }

  const defaultClass =
    body.defaultClassId && isUuid(body.defaultClassId)
      ? classById.get(body.defaultClassId) ?? null
      : null;

  const existingUsernames = new Set<string>(
    (existingProfiles ?? [])
      .map((p) => p.username?.trim().toLowerCase() ?? "")
      .filter(Boolean),
  );
  const seenInBatch = new Set<string>();

  const created: Array<{
    id: string;
    fullName: string;
    username: string;
    password: string;
    classId: string | null;
    className: string;
    grade: number | null;
  }> = [];
  const failed: Array<{
    index: number;
    fullName: string;
    username: string;
    reason: string;
  }> = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const fullName = (row.fullName ?? "").trim();
    const rawUsername = normalizeUsername(row.username ?? "");
    const password = (row.password ?? "").trim();

    if (!fullName) {
      failed.push({
        index: i + 1,
        fullName,
        username: rawUsername,
        reason: "Thiếu họ tên.",
      });
      continue;
    }

    let resolvedClass: { id: string; name: string; grade: number } | null = null;
    if (row.classId && isUuid(row.classId)) {
      resolvedClass = classById.get(row.classId) ?? null;
    } else if (row.className && row.className.trim()) {
      resolvedClass =
        classByName.get(row.className.trim().toLowerCase()) ?? defaultClass;
    } else {
      resolvedClass = defaultClass;
    }

    let username = rawUsername;
    if (!username) {
      const base = generateBaseStudentUsername(
        resolvedClass?.name ?? row.className ?? "",
        fullName,
      );
      const reserved = new Set<string>([...existingUsernames, ...seenInBatch]);
      username = deduplicateUsername(base, reserved);
    }

    if (!isValidUsername(username)) {
      failed.push({
        index: i + 1,
        fullName,
        username,
        reason:
          "Tài khoản không hợp lệ (2–50 ký tự, bắt đầu bằng chữ/số, chỉ chứa a-z, 0-9, . _ -).",
      });
      continue;
    }

    if (password.length < 6) {
      failed.push({
        index: i + 1,
        fullName,
        username,
        reason: "Mật khẩu tối thiểu 6 ký tự.",
      });
      continue;
    }

    if (existingUsernames.has(username) || seenInBatch.has(username)) {
      failed.push({
        index: i + 1,
        fullName,
        username,
        reason: "Trùng tên đăng nhập.",
      });
      continue;
    }

    seenInBatch.add(username);

    const email = studentUsernameToEmail(username);
    const { data: authCreated, error: authCreateError } =
      await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, role: "student", username },
      });

    if (authCreateError || !authCreated.user) {
      failed.push({
        index: i + 1,
        fullName,
        username,
        reason: authCreateError?.message || "Lỗi tạo tài khoản Auth.",
      });
      continue;
    }

    const { error: profileError } = await admin.from("profiles").insert({
      id: authCreated.user.id,
      full_name: fullName,
      username,
      role: "student",
      class_id: resolvedClass?.id ?? null,
      is_locked: false,
    });

    if (profileError) {
      await admin.auth.admin.deleteUser(authCreated.user.id);
      failed.push({
        index: i + 1,
        fullName,
        username,
        reason: "Lỗi lưu hồ sơ học sinh.",
      });
      continue;
    }

    existingUsernames.add(username);
    created.push({
      id: authCreated.user.id,
      fullName,
      username,
      password,
      classId: resolvedClass?.id ?? null,
      className: resolvedClass?.name ?? "",
      grade: resolvedClass?.grade ?? null,
    });
  }

  return NextResponse.json({
    createdCount: created.length,
    failedCount: failed.length,
    created,
    failed,
  });
}
