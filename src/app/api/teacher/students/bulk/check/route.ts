import { NextResponse } from "next/server";
import { isUuid, normalizeUsername, requireTeacher } from "../../../_auth";
import { generateBaseStudentUsername } from "@/lib/username";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/types/database";

interface BulkCheckRowInput {
  fullName?: string;
  username?: string;
  classId?: string | null;
  className?: string | null;
}

const MAX_CHECK_ROWS = 500;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function makeNameClassKey(fullName: string, classId: string | null): string {
  const norm = fullName.trim().toLowerCase();
  return norm ? `${norm}::${classId ?? ""}` : "";
}

/**
 * Endpoint kiểm tra trước (pre-check) trùng tài khoản & trùng (họ tên, lớp)
 * trên toàn bộ DB cho BulkImportStudentsModal khi StudentsManager đã phân trang.
 * Tuyệt đối không nhận hoặc lưu mật khẩu; tái sử dụng 2 RPC SQL sẵn có từ DB-5 (012).
 */
export async function POST(request: Request) {
  const auth = await requireTeacher();
  if (!auth.ok) {
    auth.response.headers.set("Cache-Control", "no-store");
    return auth.response;
  }

  let body: {
    rows?: BulkCheckRowInput[];
    defaultClassId?: string | null;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonNoStore({ error: "Dữ liệu kiểm tra không hợp lệ." }, 400);
  }

  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (rows.length === 0) {
    return jsonNoStore({
      existingUsernames: [],
      existingNameClassKeys: [],
    });
  }

  if (rows.length > MAX_CHECK_ROWS) {
    return jsonNoStore(
      { error: `Chỉ hỗ trợ kiểm tra tối đa ${MAX_CHECK_ROWS} dòng mỗi lần.` },
      400,
    );
  }

  const admin = createAdminClient();
  const { data: classesData, error: classesError } = await admin
    .from("classes")
    .select("id, name, grade");

  if (classesError) {
    console.error("[students/bulk/check] classes query error:", classesError);
    return jsonNoStore(
      { error: "Không thể tải danh sách lớp để kiểm tra trùng." },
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

  const prefixSet = new Set<string>();
  const exactSet = new Set<string>();
  const pairMap = new Map<
    string,
    { full_name: string; class_id: string | null }
  >();

  for (const row of rows) {
    const fullName = typeof row?.fullName === "string" ? row.fullName.trim() : "";
    const rawUsername =
      typeof row?.username === "string" ? normalizeUsername(row.username) : "";
    const rawClassName =
      typeof row?.className === "string" ? row.className.trim() : "";

    let resolvedClass: { id: string; name: string; grade: number } | null = null;
    if (typeof row?.classId === "string" && isUuid(row.classId)) {
      resolvedClass = classById.get(row.classId) ?? null;
    } else if (rawClassName) {
      resolvedClass =
        classByName.get(rawClassName.toLowerCase()) ?? defaultClass;
    } else {
      resolvedClass = defaultClass;
    }

    if (fullName) {
      const key = makeNameClassKey(fullName, resolvedClass?.id ?? null);
      if (key && !pairMap.has(key)) {
        pairMap.set(key, {
          full_name: fullName,
          class_id: resolvedClass?.id ?? null,
        });
      }
    }

    if (rawUsername) {
      exactSet.add(rawUsername);
    } else if (fullName) {
      const base = generateBaseStudentUsername(
        resolvedClass?.name ?? rawClassName,
        fullName,
      );
      if (base) {
        prefixSet.add(base);
      }
    }
  }

  const [usernameRes, nameMatchRes] = await Promise.all([
    prefixSet.size > 0 || exactSet.size > 0
      ? admin.rpc("find_existing_usernames_by_prefixes", {
          p_prefixes: Array.from(prefixSet),
          p_exact_usernames: Array.from(exactSet),
        })
      : Promise.resolve({ data: [] as string[], error: null }),
    pairMap.size > 0
      ? admin.rpc("find_existing_student_name_class_matches", {
          p_pairs: Array.from(pairMap.values()) as unknown as NonNullable<Json>,
        })
      : Promise.resolve({
          data: [] as Array<{
            normalized_full_name: string;
            class_id: string | null;
            existing_count: number;
          }>,
          error: null,
        }),
  ]);

  if (usernameRes.error) {
    console.error(
      "[students/bulk/check] find_existing_usernames_by_prefixes error:",
      usernameRes.error,
    );
    return jsonNoStore(
      { error: "Không thể kiểm tra danh sách tài khoản hiện có." },
      500,
    );
  }

  if (nameMatchRes.error) {
    console.error(
      "[students/bulk/check] find_existing_student_name_class_matches error:",
      nameMatchRes.error,
    );
    return jsonNoStore(
      { error: "Không thể kiểm tra học sinh trùng họ tên trong lớp." },
      500,
    );
  }

  const existingUsernames = Array.isArray(usernameRes.data)
    ? usernameRes.data
        .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
        .map((u) => u.trim().toLowerCase())
    : [];

  const existingNameClassKeys: string[] = [];
  for (const m of nameMatchRes.data ?? []) {
    const key = makeNameClassKey(m.normalized_full_name ?? "", m.class_id ?? null);
    if (key) {
      existingNameClassKeys.push(key);
    }
  }

  return jsonNoStore({
    existingUsernames,
    existingNameClassKeys,
  });
}
