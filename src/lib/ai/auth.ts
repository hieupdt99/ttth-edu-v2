import "server-only";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export type TeacherAuthResult =
  | { ok: true; userId: string }
  | { ok: false; response: NextResponse };

export async function requireTeacher(): Promise<TeacherAuthResult> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Vui lòng đăng nhập để sử dụng tính năng AI." },
        { status: 401 },
      ),
    };
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role, is_locked")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Không thể xác minh quyền truy cập giáo viên." },
        { status: 500 },
      ),
    };
  }

  if (!profile || profile.role !== "teacher" || profile.is_locked === true) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Bạn không có quyền sử dụng tính năng AI này." },
        { status: 403 },
      ),
    };
  }

  return { ok: true, userId: user.id };
}
