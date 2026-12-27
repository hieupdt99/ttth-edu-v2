import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isValidUsername, normalizeUsername } from "@/app/api/teacher/_auth";

interface LoginRequestBody {
  identifier?: string;
  password?: string;
}

export async function POST(request: Request) {
  let body: LoginRequestBody;
  try {
    body = (await request.json()) as LoginRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu đăng nhập không hợp lệ." },
      { status: 400 },
    );
  }

  const identifier = body.identifier?.trim() ?? "";
  const password = body.password ?? "";

  if (!identifier || !password) {
    return NextResponse.json(
      { error: "Vui lòng nhập tài khoản và mật khẩu." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  let email = identifier.toLowerCase();

  // If user enters a student username (no '@'), resolve its auth email server-side
  if (!identifier.includes("@")) {
    const normalizedUsername = normalizeUsername(identifier);
    if (!isValidUsername(normalizedUsername)) {
      return NextResponse.json(
        { error: "Sai tài khoản hoặc mật khẩu." },
        { status: 401 },
      );
    }

    const { data: profileByUsername, error: lookupError } = await admin
      .from("profiles")
      .select("id")
      .eq("username", normalizedUsername)
      .maybeSingle();

    if (lookupError || !profileByUsername) {
      return NextResponse.json(
        { error: "Sai tài khoản hoặc mật khẩu." },
        { status: 401 },
      );
    }

    const { data: authUserResult, error: authUserError } =
      await admin.auth.admin.getUserById(profileByUsername.id);

    if (authUserError || !authUserResult.user?.email) {
      return NextResponse.json(
        { error: "Sai tài khoản hoặc mật khẩu." },
        { status: 401 },
      );
    }

    email = authUserResult.user.email;
  }

  const supabase = await createClient();
  const { data: signInData, error: signInError } =
    await supabase.auth.signInWithPassword({
      email,
      password,
    });

  if (signInError || !signInData.user) {
    return NextResponse.json(
      { error: "Sai tài khoản hoặc mật khẩu." },
      { status: 401 },
    );
  }

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("role, is_locked, full_name")
    .eq("id", signInData.user.id)
    .maybeSingle();

  if (profileError || !profile) {
    await supabase.auth.signOut();
    return NextResponse.json(
      { error: "Tài khoản chưa được cấp hồ sơ trên hệ thống." },
      { status: 403 },
    );
  }

  if (profile.is_locked) {
    await supabase.auth.signOut();
    return NextResponse.json(
      { error: "Tài khoản đã bị khóa. Vui lòng liên hệ giáo viên." },
      { status: 403 },
    );
  }

  const redirectTo = profile.role === "teacher" ? "/teacher" : "/student";

  return NextResponse.json({
    ok: true,
    role: profile.role,
    fullName: profile.full_name,
    redirectTo,
  });
}
