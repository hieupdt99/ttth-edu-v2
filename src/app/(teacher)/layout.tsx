import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { TeacherShell } from "@/components/teacher/TeacherShell";

export default async function TeacherLayout({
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
    .select("full_name, username, role, is_locked")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || profile.is_locked) {
    redirect("/login?error=locked");
  }

  if (profile.role !== "teacher") {
    redirect("/student");
  }

  return (
    <TeacherShell fullName={profile.full_name} username={profile.username}>
      {children}
    </TeacherShell>
  );
}
