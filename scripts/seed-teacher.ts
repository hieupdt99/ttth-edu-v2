/**
 * Script tạo tài khoản Giáo viên đầu tiên (idempotent).
 *
 * Cách chạy:
 *   npx tsx scripts/seed-teacher.ts --email gv@ttth.edu.vn --password "MatKhauManh!123" --name "GV Phạm Đoàn Trung Hiếu" --username "gv_hieu"
 *
 * Hoặc truyền qua biến môi trường:
 *   SEED_TEACHER_EMAIL, SEED_TEACHER_PASSWORD, SEED_TEACHER_NAME, SEED_TEACHER_USERNAME
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/types/database";

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;

  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

function getArg(flag: string): string | undefined {
  const args = process.argv.slice(2);
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1]?.trim();
}

async function main() {
  loadEnvLocal();

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    console.error(
      "Lỗi: Thiếu NEXT_PUBLIC_SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY trong .env.local.",
    );
    process.exit(1);
  }

  const email = (getArg("--email") ?? process.env.SEED_TEACHER_EMAIL ?? "")
    .trim()
    .toLowerCase();
  const password = getArg("--password") ?? process.env.SEED_TEACHER_PASSWORD ?? "";
  const fullName =
    getArg("--name") ??
    process.env.SEED_TEACHER_NAME ??
    "GV Phạm Đoàn Trung Hiếu";
  const username = (
    getArg("--username") ??
    process.env.SEED_TEACHER_USERNAME ??
    "gv_hieu"
  )
    .trim()
    .toLowerCase();

  if (!email || !password) {
    console.error(
      [
        "Thiếu thông tin tạo tài khoản Giáo viên.",
        "Cách dùng:",
        '  npx tsx scripts/seed-teacher.ts --email gv@ttth.edu.vn --password "MatKhauManh!123" --name "GV Phạm Đoàn Trung Hiếu" --username gv_hieu',
      ].join("\n"),
    );
    process.exit(1);
  }

  if (password.length < 8) {
    console.error("Lỗi: Mật khẩu nên có tối thiểu 8 ký tự.");
    process.exit(1);
  }

  const admin = createClient<Database>(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Check if user already exists (idempotent)
  const { data: listData, error: listError } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  if (listError) {
    console.error("Lỗi khi kiểm tra danh sách user:", listError.message);
    process.exit(1);
  }

  const existing = listData.users.find(
    (u) => u.email?.toLowerCase() === email,
  );

  let userId: string;
  if (existing) {
    userId = existing.id;
    console.log(`Tài khoản auth đã tồn tại (${email}), đang đồng bộ profile...`);
  } else {
    const { data: created, error: createError } =
      await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });

    if (createError || !created.user) {
      console.error(
        "Lỗi tạo user trên Supabase Auth:",
        createError?.message ?? "Không rõ nguyên nhân.",
      );
      process.exit(1);
    }

    userId = created.user.id;
    console.log(`Đã tạo tài khoản auth: ${email}`);
  }

  const { error: profileError } = await admin.from("profiles").upsert(
    {
      id: userId,
      full_name: fullName,
      username,
      role: "teacher",
      class_id: null,
      is_locked: false,
    },
    { onConflict: "id" },
  );

  if (profileError) {
    console.error("Lỗi cập nhật bảng profiles:", profileError.message);
    process.exit(1);
  }

  console.log(
    `Hoàn tất! Giáo viên "${fullName}" (username: ${username}, email: ${email}) đã sẵn sàng đăng nhập tại /login.`,
  );
}

main().catch((err) => {
  console.error("Lỗi không mong đợi:", err);
  process.exit(1);
});
