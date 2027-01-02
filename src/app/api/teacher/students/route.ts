import { NextResponse } from "next/server";
import {
  isValidUsername,
  normalizeUsername,
  requireTeacher,
  studentUsernameToEmail,
  isUuid,
} from "../_auth";
import { createAdminClient } from "@/lib/supabase/admin";

const DEFAULT_PAGE_SIZE = 30;
const MAX_PAGE_SIZE = 100;

function parsePositiveInt(raw: string | null, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : fallback;
}

/**
 * Làm sạch chuỗi tìm kiếm cho PostgREST `.or(...)`: loại bỏ ký tự điều khiển logic/wildcard
 * nhưng giữ nguyên tiếng Việt có dấu và khoảng trắng.
 */
function sanitizePostgrestSearch(raw: string): string {
  return raw
    .replace(/[,()"\\*%_]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

export async function GET(request: Request) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const classId = url.searchParams.get("classId")?.trim() || "";
  const gradeParam = url.searchParams.get("grade")?.trim() || "";
  const lockedParam = url.searchParams.get("locked")?.trim() || "";
  const searchQuery = sanitizePostgrestSearch(url.searchParams.get("q") || "");

  const page = parsePositiveInt(url.searchParams.get("page"), 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    parsePositiveInt(url.searchParams.get("pageSize"), DEFAULT_PAGE_SIZE),
  );
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  const gradeNum =
    gradeParam === "10" || gradeParam === "11" || gradeParam === "12"
      ? Number(gradeParam)
      : null;

  const filterByClassNone = classId === "none";
  const hasSpecificClassFilter =
    classId !== "" && classId !== "all" && !filterByClassNone;

  // Short-circuit: chưa phân lớp không thuộc khối nào, hoặc mã lớp không hợp lệ -> trả rỗng
  if (
    (filterByClassNone && gradeNum !== null) ||
    (hasSpecificClassFilter && !isUuid(classId))
  ) {
    return NextResponse.json({
      students: [],
      pagination: {
        page,
        pageSize,
        total: 0,
        totalPages: 0,
      },
    });
  }

  const admin = createAdminClient();
  const classEmbed =
    gradeNum !== null
      ? "classes!profiles_class_id_fkey!inner(id, name, grade)"
      : "classes!profiles_class_id_fkey(id, name, grade)";

  let query = admin
    .from("profiles")
    .select(
      `id, full_name, username, role, class_id, is_locked, created_at, ${classEmbed}`,
      { count: "exact" },
    )
    .eq("role", "student")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to);

  if (filterByClassNone) {
    query = query.is("class_id", null);
  } else if (hasSpecificClassFilter) {
    query = query.eq("class_id", classId);
  }

  if (gradeNum !== null) {
    query = query.eq("classes.grade", gradeNum);
  }

  if (lockedParam === "true") {
    query = query.eq("is_locked", true);
  } else if (lockedParam === "false") {
    query = query.eq("is_locked", false);
  }

  if (searchQuery) {
    const quotedPattern = `"*${searchQuery}*"`;
    query = query.or(
      `full_name.ilike.${quotedPattern},username.ilike.${quotedPattern}`,
    );
  }

  const { data, error, count: totalCount } = await query;

  if (error) {
    console.error("[students] list query error:", error);
    return NextResponse.json(
      { error: "Không thể tải danh sách học sinh." },
      { status: 500 },
    );
  }

  const total = totalCount ?? 0;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);

  const students = (data ?? []).map((row) => {
    const clsRaw = row.classes as unknown;
    const cls = Array.isArray(clsRaw) ? clsRaw[0] : clsRaw;
    const classInfo =
      cls && typeof cls === "object" && "id" in cls
        ? (cls as { id: string; name: string; grade: number })
        : null;
    return {
      id: row.id,
      full_name: row.full_name,
      username: row.username,
      role: row.role,
      class_id: row.class_id,
      is_locked: row.is_locked,
      created_at: row.created_at,
      class: classInfo,
    };
  });

  return NextResponse.json({
    students,
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
    },
  });
}

export async function POST(request: Request) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  let body: {
    fullName?: unknown;
    username?: unknown;
    password?: unknown;
    classId?: unknown;
  };
  try {
    body = (await request.json()) as {
      fullName?: unknown;
      username?: unknown;
      password?: unknown;
      classId?: unknown;
    };
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu gửi lên không hợp lệ." },
      { status: 400 },
    );
  }

  const fullName =
    typeof body.fullName === "string" ? body.fullName.trim() : "";
  const username =
    typeof body.username === "string" ? normalizeUsername(body.username) : "";
  const password = typeof body.password === "string" ? body.password : "";
  const classId =
    typeof body.classId === "string" && body.classId.trim()
      ? body.classId.trim()
      : null;

  if (!fullName || fullName.length > 100) {
    return NextResponse.json(
      { error: "Họ và tên không hợp lệ." },
      { status: 400 },
    );
  }

  if (!isValidUsername(username)) {
    return NextResponse.json(
      {
        error:
          "Tên đăng nhập gồm 2–50 ký tự, bắt đầu bằng chữ/số và chỉ chứa a-z, 0-9, . _ -",
      },
      { status: 400 },
    );
  }

  if (password.length < 6) {
    return NextResponse.json(
      { error: "Mật khẩu tối thiểu 6 ký tự." },
      { status: 400 },
    );
  }

  if (classId && !isUuid(classId)) {
    return NextResponse.json({ error: "Lớp không hợp lệ." }, { status: 400 });
  }

  const admin = createAdminClient();

  if (classId) {
    const { data: cls } = await admin
      .from("classes")
      .select("id")
      .eq("id", classId)
      .maybeSingle();
    if (!cls) {
      return NextResponse.json(
        { error: "Lớp đã chọn không tồn tại." },
        { status: 400 },
      );
    }
  }

  const { data: existingProfile } = await admin
    .from("profiles")
    .select("id")
    .eq("username", username)
    .maybeSingle();

  if (existingProfile) {
    return NextResponse.json(
      { error: `Tài khoản "${username}" đã tồn tại.` },
      { status: 409 },
    );
  }

  const email = studentUsernameToEmail(username);
  const { data: authCreated, error: authCreateError } =
    await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName, role: "student", username },
    });

  if (authCreateError || !authCreated.user) {
    const msg = authCreateError?.message?.toLowerCase() ?? "";
    if (msg.includes("already") || msg.includes("exists")) {
      return NextResponse.json(
        { error: `Tài khoản "${username}" đã tồn tại trong hệ thống xác thực.` },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: authCreateError?.message || "Không thể tạo tài khoản học sinh." },
      { status: 500 },
    );
  }

  const { data: profileRow, error: profileError } = await admin
    .from("profiles")
    .insert({
      id: authCreated.user.id,
      full_name: fullName,
      username,
      role: "student",
      class_id: classId,
      is_locked: false,
    })
    .select(
      "id, full_name, username, role, class_id, is_locked, created_at, classes(id, name, grade)",
    )
    .single();

  if (profileError) {
    await admin.auth.admin.deleteUser(authCreated.user.id);
    return NextResponse.json(
      { error: "Không thể lưu hồ sơ học sinh." },
      { status: 500 },
    );
  }

  const clsRaw = profileRow.classes as unknown;
  const cls = Array.isArray(clsRaw) ? clsRaw[0] : clsRaw;

  return NextResponse.json(
    {
      student: {
        id: profileRow.id,
        full_name: profileRow.full_name,
        username: profileRow.username,
        role: profileRow.role,
        class_id: profileRow.class_id,
        is_locked: profileRow.is_locked,
        created_at: profileRow.created_at,
        class:
          cls && typeof cls === "object" && "id" in cls
            ? (cls as { id: string; name: string; grade: number })
            : null,
      },
    },
    { status: 201 },
  );
}
