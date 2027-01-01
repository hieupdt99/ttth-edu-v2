import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  MAX_LOGIN_IDENTIFIER_LENGTH,
  MAX_LOGIN_PASSWORD_LENGTH,
  isValidUsername,
  normalizeUsername,
  studentUsernameToEmail,
} from "@/lib/username";

interface LoginRequestBody {
  identifier?: unknown;
  password?: unknown;
}

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export async function POST(request: Request) {
  let body: LoginRequestBody;
  try {
    body = (await request.json()) as LoginRequestBody;
  } catch {
    return jsonNoStore({ error: "Dữ liệu đăng nhập không hợp lệ." }, 400);
  }

  if (
    !body ||
    typeof body !== "object" ||
    (body.identifier !== undefined && typeof body.identifier !== "string") ||
    (body.password !== undefined && typeof body.password !== "string")
  ) {
    return jsonNoStore({ error: "Dữ liệu đăng nhập không hợp lệ." }, 400);
  }

  const identifier =
    typeof body.identifier === "string" ? body.identifier.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!identifier || !password) {
    return jsonNoStore(
      { error: "Vui lòng nhập tài khoản và mật khẩu." },
      400,
    );
  }

  if (
    identifier.length > MAX_LOGIN_IDENTIFIER_LENGTH ||
    password.length > MAX_LOGIN_PASSWORD_LENGTH
  ) {
    return jsonNoStore({ error: "Dữ liệu đăng nhập không hợp lệ." }, 400);
  }

  let email = identifier.toLowerCase();

  // For username logins (no '@'), validate format and deterministically map to student email
  // without pre-querying `profiles`, so every attempt goes through Supabase Auth rate limits & timing.
  if (!identifier.includes("@")) {
    const normalizedUsername = normalizeUsername(identifier);
    if (!isValidUsername(normalizedUsername)) {
      return jsonNoStore({ error: "Sai tài khoản hoặc mật khẩu." }, 401);
    }
    email = studentUsernameToEmail(normalizedUsername);
  }

  const supabase = await createClient();
  const { data: signInData, error: signInError } =
    await supabase.auth.signInWithPassword({
      email,
      password,
    });

  if (signInError || !signInData.user) {
    return jsonNoStore({ error: "Sai tài khoản hoặc mật khẩu." }, 401);
  }

  const admin = createAdminClient();
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("id, role, is_locked, full_name")
    .eq("id", signInData.user.id)
    .maybeSingle();

  if (profileError || !profile) {
    await supabase.auth.signOut();
    return jsonNoStore(
      { error: "Tài khoản chưa được cấp hồ sơ trên hệ thống." },
      403,
    );
  }

  if (profile.is_locked) {
    await supabase.auth.signOut();
    return jsonNoStore(
      { error: "Tài khoản đã bị khóa. Vui lòng liên hệ giáo viên." },
      403,
    );
  }

  const redirectTo = profile.role === "teacher" ? "/teacher" : "/student";

  return jsonNoStore({
    ok: true,
    role: profile.role,
    fullName: profile.full_name,
    redirectTo,
  });
}
