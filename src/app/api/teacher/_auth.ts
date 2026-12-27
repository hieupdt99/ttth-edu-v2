import "server-only";
import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { ProfileRow } from "@/types/database";

export type TeacherAuthSuccess = {
  ok: true;
  user: User;
  profile: ProfileRow;
  supabase: Awaited<ReturnType<typeof createClient>>;
};

export type TeacherAuthFailure = {
  ok: false;
  response: NextResponse;
};

export async function requireTeacher(): Promise<
  TeacherAuthSuccess | TeacherAuthFailure
> {
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Chưa đăng nhập hoặc phiên đăng nhập đã hết hạn." },
        { status: 401 },
      ),
    };
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  if (
    profileError ||
    !profile ||
    profile.role !== "teacher" ||
    profile.is_locked
  ) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Bạn không có quyền truy cập chức năng giáo viên." },
        { status: 403 },
      ),
    };
  }

  return { ok: true, user, profile, supabase };
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidUsername(username: string): boolean {
  return /^[a-z0-9._-]{3,40}$/.test(username);
}

export function studentUsernameToEmail(username: string): string {
  return `${normalizeUsername(username)}@student.ttth.local`;
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}
