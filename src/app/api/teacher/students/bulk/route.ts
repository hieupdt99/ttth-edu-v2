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
import type { Json } from "@/types/database";

interface BulkStudentInput {
  fullName?: string;
  username?: string;
  password?: string;
  classId?: string | null;
  className?: string | null;
}

interface CreatedStudentResult {
  id: string;
  fullName: string;
  username: string;
  password: string;
  classId: string | null;
  className: string;
  grade: number | null;
  createdAt: string;
}

interface FailedStudentResult {
  index: number;
  fullName: string;
  username: string;
  reason: string;
}

interface ResolvedBulkRow {
  index: number;
  fullName: string;
  rawUsername: string;
  password: string;
  resolvedClass: { id: string; name: string; grade: number } | null;
  rawClassName: string;
}

interface ToCreateStudent {
  index: number;
  fullName: string;
  username: string;
  password: string;
  resolvedClass: { id: string; name: string; grade: number } | null;
}

const BULK_CONCURRENCY = 6;
const PROFILE_BATCH_SIZE = 50;
const CLAIM_STALE_SECONDS = 300;
const CLIENT_REQUEST_KEY_REGEX = /^[A-Za-z0-9_-]{8,128}$/;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function makeNameClassKey(fullName: string, classId: string | null): string {
  return `${fullName.trim().toLowerCase()}::${classId ?? ""}`;
}

async function deleteAuthUserSafely(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  username: string,
) {
  const firstAttempt = await admin.auth.admin.deleteUser(userId);
  if (!firstAttempt.error) return;

  await new Promise((resolve) => setTimeout(resolve, 300));
  const retryAttempt = await admin.auth.admin.deleteUser(userId);
  if (retryAttempt.error) {
    console.error("[students/bulk] Failed to rollback orphan auth user:", {
      userId,
      username,
      error: retryAttempt.error,
    });
  }
}

export async function POST(request: Request) {
  const auth = await requireTeacher();
  if (!auth.ok) {
    auth.response.headers.set("Cache-Control", "no-store");
    return auth.response;
  }

  // 1. Validate toàn bộ dữ liệu đầu vào TRƯỚC khi claim idempotency key
  let body: {
    rows?: BulkStudentInput[];
    defaultClassId?: string | null;
    clientRequestKey?: unknown;
    allowDuplicateNames?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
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

  let clientRequestKey: string | null = null;
  if (
    body.clientRequestKey !== undefined &&
    body.clientRequestKey !== null &&
    body.clientRequestKey !== ""
  ) {
    if (typeof body.clientRequestKey !== "string") {
      return jsonNoStore(
        { error: "Mã chống gửi trùng (clientRequestKey) không hợp lệ." },
        400,
      );
    }
    const trimmedKey = body.clientRequestKey.trim();
    if (!CLIENT_REQUEST_KEY_REGEX.test(trimmedKey)) {
      return jsonNoStore(
        { error: "Mã chống gửi trùng (clientRequestKey) không đúng định dạng." },
        400,
      );
    }
    clientRequestKey = trimmedKey;
  }

  const allowDuplicateNames = body.allowDuplicateNames === true;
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

  // Tiền kiểm tra cấu trúc cơ bản từng dòng (họ tên, mật khẩu, lớp) trước khi claim
  const failed: FailedStudentResult[] = [];
  const candidateRows: ResolvedBulkRow[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const fullName = (row?.fullName ?? "").trim();
    const rawUsername = normalizeUsername(row?.username ?? "");
    const password = (row?.password ?? "").trim();
    const rawClassName = (row?.className ?? "").trim();

    if (!fullName) {
      failed.push({
        index: i + 1,
        fullName,
        username: rawUsername,
        reason: "Thiếu họ tên.",
      });
      continue;
    }

    if (password.length < 6) {
      failed.push({
        index: i + 1,
        fullName,
        username: rawUsername,
        reason: "Mật khẩu tối thiểu 6 ký tự.",
      });
      continue;
    }

    if (rawUsername && !isValidUsername(rawUsername)) {
      failed.push({
        index: i + 1,
        fullName,
        username: rawUsername,
        reason:
          "Tài khoản không hợp lệ (2–50 ký tự, bắt đầu bằng chữ/số, chỉ chứa a-z, 0-9, . _ -).",
      });
      continue;
    }

    let resolvedClass: { id: string; name: string; grade: number } | null = null;
    if (row?.classId && isUuid(row.classId)) {
      resolvedClass = classById.get(row.classId) ?? null;
    } else if (rawClassName) {
      resolvedClass =
        classByName.get(rawClassName.toLowerCase()) ?? defaultClass;
    } else {
      resolvedClass = defaultClass;
    }

    candidateRows.push({
      index: i + 1,
      fullName,
      rawUsername,
      password,
      resolvedClass,
      rawClassName,
    });
  }

  // Nếu không có dòng hợp lệ nào về mặt đầu vào → trả ngay mà không claim key
  if (candidateRows.length === 0) {
    failed.sort((a, b) => a.index - b.index);
    return jsonNoStore({
      createdCount: 0,
      failedCount: failed.length,
      created: [],
      failed,
    });
  }

  // 2. Claim idempotency key (nếu client gửi) sau khi đã validate xong đầu vào
  let claimedKey: string | null = null;
  let requestFinalized = false;

  async function markRequestFailed() {
    if (!claimedKey || requestFinalized) return;
    requestFinalized = true;
    try {
      await admin
        .from("bulk_import_requests")
        .update({ status: "failed" })
        .eq("request_key", claimedKey);
    } catch (markErr) {
      console.error("[students/bulk] Failed to mark request as failed:", {
        requestKey: claimedKey,
        error: markErr,
      });
    }
  }

  if (clientRequestKey) {
    const { data: claimRows, error: claimError } = await admin.rpc(
      "claim_bulk_import_request",
      {
        p_request_key: clientRequestKey,
        p_teacher_id: auth.user.id,
        p_stale_seconds: CLAIM_STALE_SECONDS,
      },
    );

    if (claimError) {
      console.error("[students/bulk] claim_bulk_import_request error:", claimError);
      return jsonNoStore(
        { error: "Không thể xác thực phiên nhập học sinh hàng loạt." },
        500,
      );
    }

    const claim = Array.isArray(claimRows) ? claimRows[0] : null;
    if (!claim) {
      return jsonNoStore(
        { error: "Không thể khởi tạo phiên nhập học sinh hàng loạt." },
        500,
      );
    }

    if (claim.action === "completed") {
      const summary =
        claim.response_summary &&
        typeof claim.response_summary === "object" &&
        !Array.isArray(claim.response_summary)
          ? (claim.response_summary as Record<string, unknown>)
          : {};
      return jsonNoStore({
        createdCount: Number(summary.createdCount ?? 0),
        failedCount: Number(summary.failedCount ?? 0),
        created: Array.isArray(summary.created) ? summary.created : [],
        failed: Array.isArray(summary.failed) ? summary.failed : [],
        deduplicated: true,
      });
    }

    if (claim.action === "in_progress") {
      return jsonNoStore(
        {
          error:
            "Yêu cầu nhập danh sách học sinh này đang được xử lý. Vui lòng đợi hoàn tất trước khi gửi lại.",
          code: "BULK_IMPORT_IN_PROGRESS",
        },
        409,
      );
    }

    if (claim.action === "conflict") {
      return jsonNoStore(
        {
          error: "Mã yêu cầu nhập danh sách đã được sử dụng. Vui lòng thử lại.",
          code: "BULK_IMPORT_KEY_CONFLICT",
        },
        409,
      );
    }

    claimedKey = clientRequestKey;
  }

  // 3. Bọc toàn bộ phần xử lý sau khi claim trong try/catch để không bao giờ kẹt trạng thái 'processing'
  try {
    // 3a. Kiểm tra trùng (full_name, class_id) với học sinh ĐÃ CÓ trên hệ thống nếu chưa xác nhận
    if (!allowDuplicateNames) {
      const pairMap = new Map<
        string,
        { full_name: string; class_id: string | null }
      >();
      for (const item of candidateRows) {
        const key = makeNameClassKey(
          item.fullName,
          item.resolvedClass?.id ?? null,
        );
        if (!pairMap.has(key)) {
          pairMap.set(key, {
            full_name: item.fullName,
            class_id: item.resolvedClass?.id ?? null,
          });
        }
      }

      const { data: matchRows, error: matchError } = await admin.rpc(
        "find_existing_student_name_class_matches",
        {
          p_pairs: Array.from(pairMap.values()) as unknown as NonNullable<Json>,
        },
      );

      if (matchError) {
        console.error(
          "[students/bulk] find_existing_student_name_class_matches error:",
          matchError,
        );
        await markRequestFailed();
        return jsonNoStore(
          { error: "Không thể kiểm tra học sinh trùng họ tên trong lớp." },
          500,
        );
      }

      const existingNameClassCounts = new Map<string, number>();
      for (const m of matchRows ?? []) {
        const k = `${(m.normalized_full_name ?? "").trim().toLowerCase()}::${m.class_id ?? ""}`;
        existingNameClassCounts.set(k, Number(m.existing_count ?? 1));
      }

      if (existingNameClassCounts.size > 0) {
        const duplicateMatches: Array<{
          index: number;
          fullName: string;
          className: string;
          existingCount: number;
        }> = [];
        for (const item of candidateRows) {
          const k = makeNameClassKey(
            item.fullName,
            item.resolvedClass?.id ?? null,
          );
          const count = existingNameClassCounts.get(k);
          if (count) {
            duplicateMatches.push({
              index: item.index,
              fullName: item.fullName,
              className: item.resolvedClass?.name ?? "Chưa phân lớp",
              existingCount: count,
            });
          }
        }

        if (duplicateMatches.length > 0) {
          await markRequestFailed();
          return jsonNoStore(
            {
              error: `Phát hiện ${duplicateMatches.length} học sinh có cùng họ tên đã tồn tại trong lớp. Vui lòng kiểm tra tránh nhập đúp file Excel cũ, hoặc xác nhận tạo thêm nếu lớp có học sinh trùng tên thật.`,
              code: "DUPLICATE_STUDENT_NAMES",
              duplicateMatches,
            },
            409,
          );
        }
      }
    }

    // 3b. Tìm toàn bộ username hiện có qua RPC POST (trả scalar text[], tránh 414 & cắt 1.000 dòng)
    const prefixSet = new Set<string>();
    const exactSet = new Set<string>();
    for (const item of candidateRows) {
      if (item.rawUsername) {
        exactSet.add(item.rawUsername);
      } else {
        const base = generateBaseStudentUsername(
          item.resolvedClass?.name ?? item.rawClassName,
          item.fullName,
        );
        if (base) {
          prefixSet.add(base);
        }
      }
    }

    const existingUsernames = new Set<string>();
    if (prefixSet.size > 0 || exactSet.size > 0) {
      const { data: existingList, error: prefixError } = await admin.rpc(
        "find_existing_usernames_by_prefixes",
        {
          p_prefixes: Array.from(prefixSet),
          p_exact_usernames: Array.from(exactSet),
        },
      );

      if (prefixError) {
        console.error(
          "[students/bulk] find_existing_usernames_by_prefixes error:",
          prefixError,
        );
        await markRequestFailed();
        return jsonNoStore(
          { error: "Không thể kiểm tra danh sách tài khoản hiện có." },
          500,
        );
      }

      if (Array.isArray(existingList)) {
        for (const u of existingList) {
          if (typeof u === "string" && u.trim()) {
            existingUsernames.add(u.trim().toLowerCase());
          }
        }
      }
    }

    // 3c. Cấp phát username cuối cùng & loại trùng trong lô
    const reservedUsernames = new Set<string>(existingUsernames);
    const seenInBatch = new Set<string>();
    const toCreate: ToCreateStudent[] = [];

    // Đặt trước các username tường minh để tránh auto-generated đụng vào username nhập tay
    for (const item of candidateRows) {
      if (item.rawUsername) {
        reservedUsernames.add(item.rawUsername);
      }
    }

    for (const item of candidateRows) {
      let username = item.rawUsername;
      if (!username) {
        const base = generateBaseStudentUsername(
          item.resolvedClass?.name ?? item.rawClassName,
          item.fullName,
        );
        username = deduplicateUsername(base, reservedUsernames);
      }

      if (!isValidUsername(username)) {
        failed.push({
          index: item.index,
          fullName: item.fullName,
          username,
          reason:
            "Tài khoản không hợp lệ (2–50 ký tự, bắt đầu bằng chữ/số, chỉ chứa a-z, 0-9, . _ -).",
        });
        continue;
      }

      if (existingUsernames.has(username) || seenInBatch.has(username)) {
        failed.push({
          index: item.index,
          fullName: item.fullName,
          username,
          reason: "Trùng tên đăng nhập.",
        });
        continue;
      }

      reservedUsernames.add(username);
      seenInBatch.add(username);
      toCreate.push({
        index: item.index,
        fullName: item.fullName,
        username,
        password: item.password,
        resolvedClass: item.resolvedClass,
      });
    }

    // 3d. Tạo Auth user theo chunk 50 học sinh (concurrency = 6) + gom 1 lệnh batch profiles.insert mỗi chunk
    const created: CreatedStudentResult[] = [];

    for (
      let offset = 0;
      offset < toCreate.length;
      offset += PROFILE_BATCH_SIZE
    ) {
      const chunk = toCreate.slice(offset, offset + PROFILE_BATCH_SIZE);
      const authReady: Array<{
        item: ToCreateStudent;
        authUserId: string;
      }> = [];

      let nextCursor = 0;
      async function authWorker() {
        while (nextCursor < chunk.length) {
          const item = chunk[nextCursor++];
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

          authReady.push({
            item,
            authUserId: authCreated.user.id,
          });
        }
      }

      const workerCount = Math.min(BULK_CONCURRENCY, chunk.length);
      if (workerCount > 0) {
        await Promise.all(
          Array.from({ length: workerCount }, () => authWorker()),
        );
      }

      if (authReady.length === 0) continue;

      const profileRows = authReady.map(({ item, authUserId }) => ({
        id: authUserId,
        full_name: item.fullName,
        username: item.username,
        role: "student",
        class_id: item.resolvedClass?.id ?? null,
        is_locked: false,
      }));

      const { data: insertedProfiles, error: batchProfileError } = await admin
        .from("profiles")
        .insert(profileRows)
        .select("id, created_at");

      if (!batchProfileError && Array.isArray(insertedProfiles)) {
        const createdAtById = new Map<string, string>();
        for (const p of insertedProfiles) {
          createdAtById.set(p.id, p.created_at);
        }

        // Chỉ đưa vào `created` những dòng thực sự có bản ghi trong `profiles`; rollback Auth nếu thiếu
        for (const entry of authReady) {
          const savedCreatedAt = createdAtById.get(entry.authUserId);
          if (savedCreatedAt !== undefined) {
            created.push({
              id: entry.authUserId,
              fullName: entry.item.fullName,
              username: entry.item.username,
              password: entry.item.password,
              classId: entry.item.resolvedClass?.id ?? null,
              className: entry.item.resolvedClass?.name ?? "",
              grade: entry.item.resolvedClass?.grade ?? null,
              createdAt: savedCreatedAt,
            });
          } else {
            await deleteAuthUserSafely(
              admin,
              entry.authUserId,
              entry.item.username,
            );
            failed.push({
              index: entry.item.index,
              fullName: entry.item.fullName,
              username: entry.item.username,
              reason: "Lỗi lưu hồ sơ học sinh.",
            });
          }
        }
      } else {
        // Fallback an toàn khi batch lỗi (vd. 1 dòng đụng race condition unique username):
        // cứu các dòng hợp lệ và rollback sạch Auth user của dòng lỗi (không bao giờ push vào `created`).
        console.warn(
          "[students/bulk] Batch profiles.insert failed, falling back per-row for chunk:",
          { chunkSize: authReady.length, error: batchProfileError },
        );

        for (const entry of authReady) {
          const { data: singleProfile, error: singleError } = await admin
            .from("profiles")
            .insert({
              id: entry.authUserId,
              full_name: entry.item.fullName,
              username: entry.item.username,
              role: "student",
              class_id: entry.item.resolvedClass?.id ?? null,
              is_locked: false,
            })
            .select("id, created_at")
            .single();

          if (singleError || !singleProfile) {
            await deleteAuthUserSafely(
              admin,
              entry.authUserId,
              entry.item.username,
            );
            failed.push({
              index: entry.item.index,
              fullName: entry.item.fullName,
              username: entry.item.username,
              reason:
                singleError?.code === "23505"
                  ? "Trùng tên đăng nhập."
                  : "Lỗi lưu hồ sơ học sinh.",
            });
            continue;
          }

          created.push({
            id: entry.authUserId,
            fullName: entry.item.fullName,
            username: entry.item.username,
            password: entry.item.password,
            classId: entry.item.resolvedClass?.id ?? null,
            className: entry.item.resolvedClass?.name ?? "",
            grade: entry.item.resolvedClass?.grade ?? null,
            createdAt: singleProfile.created_at ?? new Date().toISOString(),
          });
        }
      }
    }

    failed.sort((a, b) => a.index - b.index);

    // 3e. Ghi nhận completed vào bulk_import_requests (TUYỆT ĐỐI KHÔNG lưu plaintext password vào DB)
    if (claimedKey) {
      const sanitizedSummary = {
        createdCount: created.length,
        failedCount: failed.length,
        created: created.map((c) => ({
          id: c.id,
          fullName: c.fullName,
          username: c.username,
          classId: c.classId,
          className: c.className,
          grade: c.grade,
          createdAt: c.createdAt,
        })),
        failed,
      };
      requestFinalized = true;
      const { error: completeErr } = await admin
        .from("bulk_import_requests")
        .update({
          status: "completed",
          response_summary: sanitizedSummary as unknown as NonNullable<Json>,
        })
        .eq("request_key", claimedKey);

      if (completeErr) {
        console.error(
          "[students/bulk] Failed to persist completed bulk_import_requests:",
          { requestKey: claimedKey, error: completeErr },
        );
      }
    }

    return jsonNoStore({
      createdCount: created.length,
      failedCount: failed.length,
      created,
      failed,
    });
  } catch (err) {
    console.error("[students/bulk] Unexpected error during bulk import:", err);
    await markRequestFailed();
    return jsonNoStore(
      { error: "Đã xảy ra lỗi không mong muốn khi nhập học sinh hàng loạt." },
      500,
    );
  }
}
