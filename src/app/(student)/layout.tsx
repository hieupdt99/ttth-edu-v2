import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { StudentShell } from "@/components/student/StudentShell";

export default async function StudentLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name, username, role, is_locked, class_id")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || profile.is_locked) {
    redirect("/login?error=locked");
  }

  if (profile.role !== "student") {
    redirect("/teacher");
  }

  let classNameLabel: string | null = null;
  if (profile.class_id) {
    const { data: cls } = await supabase
      .from("classes")
      .select("name")
      .eq("id", profile.class_id)
      .maybeSingle();
    classNameLabel = cls?.name ?? null;
  }

  return (
    <StudentShell
      fullName={profile.full_name}
      username={profile.username}
      classNameLabel={classNameLabel}
    >
      {children}
    </StudentShell>
  );
}
