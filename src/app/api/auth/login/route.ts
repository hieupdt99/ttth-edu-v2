import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  isValidUsername,
  normalizeUsername,
  studentUsernameToEmail,
} from "@/app/api/teacher/_auth";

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
  let preloadedProfile: {
    id: string;
    role: string;
    is_locked: boolean;
    full_name: string;
  } | null = null;

  // If user enters a student username (no '@'), look up profile once and derive email deterministically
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
      .select("id, role, is_locked, full_name")
      .eq("username", normalizedUsername)
      .maybeSingle();

    if (lookupError || !profileByUsername) {
      return NextResponse.json(
        { error: "Sai tài khoản hoặc mật khẩu." },
        { status: 401 },
      );
    }

    preloadedProfile = profileByUsername;
    if (profileByUsername.role === "teacher") {
      const { data: authUserRes, error: authUserError } =
        await admin.auth.admin.getUserById(profileByUsername.id);
      const teacherEmail = authUserRes?.user?.email?.trim().toLowerCase();
      if (authUserError || !teacherEmail) {
        return NextResponse.json(
          { error: "Sai tài khoản hoặc mật khẩu." },
          { status: 401 },
        );
      }
      email = teacherEmail;
    } else {
      email = studentUsernameToEmail(normalizedUsername);
    }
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

  // Reuse profile already fetched for username login; otherwise query once for email login
  let profile = preloadedProfile;
  if (!profile || profile.id !== signInData.user.id) {
    const { data: fetchedProfile, error: profileError } = await admin
      .from("profiles")
      .select("id, role, is_locked, full_name")
      .eq("id", signInData.user.id)
      .maybeSingle();

    if (profileError || !fetchedProfile) {
      await supabase.auth.signOut();
      return NextResponse.json(
        { error: "Tài khoản chưa được cấp hồ sơ trên hệ thống." },
        { status: 403 },
      );
    }
    profile = fetchedProfile;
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
