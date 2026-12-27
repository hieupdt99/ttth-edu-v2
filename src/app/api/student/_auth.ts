import "server-only";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { GradeLevel } from "@/types/database";
import type { User } from "@supabase/supabase-js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

export interface StudentAuthProfile {
  id: string;
  full_name: string;
  username: string | null;
  role: "student";
  is_locked: false;
  class_id: string;
}

export type StudentAuthResult =
  | {
      ok: true;
      supabase: Awaited<ReturnType<typeof createClient>>;
      user: User;
      profile: StudentAuthProfile;
      classId: string;
      className: string;
      grade: GradeLevel;
    }
  | {
      ok: false;
      response: NextResponse;
    };

export async function requireStudent(): Promise<StudentAuthResult> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Bạn cần đăng nhập để thực hiện thao tác này." },
        { status: 401 },
      ),
    };
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, full_name, username, role, is_locked, class_id")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError || !profile) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Không tìm thấy hồ sơ học sinh." },
        { status: 403 },
      ),
    };
  }

  if (profile.is_locked) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Tài khoản của bạn đã bị khóa. Vui lòng liên hệ giáo viên." },
        { status: 403 },
      ),
    };
  }

  if (profile.role !== "student") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Chỉ tài khoản học sinh mới được truy cập chức năng này." },
        { status: 403 },
      ),
    };
  }

  if (!profile.class_id) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error:
            "Tài khoản của bạn chưa được xếp vào lớp học. Vui lòng liên hệ giáo viên.",
        },
        { status: 403 },
      ),
    };
  }

  const { data: cls, error: classError } = await supabase
    .from("classes")
    .select("id, name, grade")
    .eq("id", profile.class_id)
    .maybeSingle();

  if (
    classError ||
    !cls ||
    (cls.grade !== 10 && cls.grade !== 11 && cls.grade !== 12)
  ) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Không xác định được khối lớp của học sinh." },
        { status: 403 },
      ),
    };
  }

  return {
    ok: true,
    supabase,
    user,
    profile: {
      id: profile.id,
      full_name: profile.full_name,
      username: profile.username,
      role: "student",
      is_locked: false,
      class_id: profile.class_id,
    },
    classId: cls.id,
    className: cls.name,
    grade: cls.grade,
  };
}
