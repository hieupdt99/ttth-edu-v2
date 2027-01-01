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

const BULK_CONCURRENCY = 6;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export async function POST(request: Request) {
  const auth = await requireTeacher();
  if (!auth.ok) {
    auth.response.headers.set("Cache-Control", "no-store");
    return auth.response;
  }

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
    return jsonNoStore({ error: "Dữ liệu gửi lên không hợp lệ." }, 400);
  }

  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (rows.length === 0) {
    return jsonNoStore({ error: "Danh sách học sinh trống." }, 400);
  }

  if (rows.length > 500) {
    return jsonNoStore(
      { error: "Mỗi lần chỉ nhập tối đa 500 học sinh." },
      400,
    );
  }

  const admin = createAdminClient();

  const { data: classesData, error: classesError } = await admin
    .from("classes")
    .select("id, name, grade");

  if (classesError) {
    return jsonNoStore(
      { error: "Không thể kiểm tra dữ liệu lớp hiện có." },
      500,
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

  // Build candidate username lookup list so we only query duplicates once with .in("username", list)
  const candidateUsernames = new Set<string>();
  const baseCounts = new Map<string, number>();
  for (const row of rows) {
    const rawUsername = normalizeUsername(row.username ?? "");
    if (rawUsername) {
      candidateUsernames.add(rawUsername);
      continue;
    }
    const fullName = (row.fullName ?? "").trim();
    if (!fullName) continue;
    let resolvedClass: { id: string; name: string; grade: number } | null = null;
    if (row.classId && isUuid(row.classId)) {
      resolvedClass = classById.get(row.classId) ?? null;
    } else if (row.className && row.className.trim()) {
      resolvedClass =
        classByName.get(row.className.trim().toLowerCase()) ?? defaultClass;
    } else {
      resolvedClass = defaultClass;
    }
    const base = generateBaseStudentUsername(
      resolvedClass?.name ?? row.className ?? "",
      fullName,
    );
    if (base) {
      const count = (baseCounts.get(base) ?? 0) + 1;
      baseCounts.set(base, count);
      candidateUsernames.add(base);
      for (let n = 2; n <= count + 5; n++) {
        candidateUsernames.add(`${base}${n}`);
      }
    }
  }

  const existingUsernames = new Set<string>();
  const lookupList = [...candidateUsernames];
  if (lookupList.length > 0) {
    const { data: existingProfiles, error: profilesError } = await admin
      .from("profiles")
      .select("username")
      .in("username", lookupList);

    if (profilesError) {
      return jsonNoStore(
        { error: "Không thể kiểm tra danh sách tài khoản hiện có." },
        500,
      );
    }

    for (const p of existingProfiles ?? []) {
      const u = p.username?.trim().toLowerCase();
      if (u) existingUsernames.add(u);
    }
  }

  const seenInBatch = new Set<string>();
  const failed: Array<{
    index: number;
    fullName: string;
    username: string;
    reason: string;
  }> = [];
  const toCreate: Array<{
    index: number;
    fullName: string;
    username: string;
    password: string;
    resolvedClass: { id: string; name: string; grade: number } | null;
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
    toCreate.push({
      index: i + 1,
      fullName,
      username,
      password,
      resolvedClass,
    });
  }

  const created: Array<{
    id: string;
    fullName: string;
    username: string;
    password: string;
    classId: string | null;
    className: string;
    grade: number | null;
    createdAt: string;
  }> = [];

  // Process valid rows with controlled concurrency (6 accounts in parallel)
  let nextCursor = 0;
  async function worker() {
    while (nextCursor < toCreate.length) {
      const item = toCreate[nextCursor++];
      if (!item) return;

      const email = studentUsernameToEmail(item.username);
      const { data: authCreated, error: authCreateError } =
        await admin.auth.admin.createUser({
          email,
          password: item.password,
          email_confirm: true,
          user_metadata: {
            full_name: item.fullName,
            role: "student",
            username: item.username,
          },
        });

      if (authCreateError || !authCreated.user) {
        failed.push({
          index: item.index,
          fullName: item.fullName,
          username: item.username,
          reason: authCreateError?.message || "Lỗi tạo tài khoản Auth.",
        });
        continue;
      }

      const { data: profileRow, error: profileError } = await admin
        .from("profiles")
        .insert({
          id: authCreated.user.id,
          full_name: item.fullName,
          username: item.username,
          role: "student",
          class_id: item.resolvedClass?.id ?? null,
          is_locked: false,
        })
        .select("created_at")
        .single();

      if (profileError) {
        await admin.auth.admin.deleteUser(authCreated.user.id);
        failed.push({
          index: item.index,
          fullName: item.fullName,
          username: item.username,
          reason: "Lỗi lưu hồ sơ học sinh.",
        });
        continue;
      }

      created.push({
        id: authCreated.user.id,
        fullName: item.fullName,
        username: item.username,
        password: item.password,
        classId: item.resolvedClass?.id ?? null,
        className: item.resolvedClass?.name ?? "",
        grade: item.resolvedClass?.grade ?? null,
        createdAt: profileRow?.created_at ?? new Date().toISOString(),
      });
    }
  }

  const workerCount = Math.min(BULK_CONCURRENCY, toCreate.length);
  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  failed.sort((a, b) => a.index - b.index);

  return jsonNoStore({
    createdCount: created.length,
    failedCount: failed.length,
    created,
    failed,
  });
}
