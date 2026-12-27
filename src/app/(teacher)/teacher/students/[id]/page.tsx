import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { StudentDetailClient } from "@/components/teacher/StudentDetailClient";

interface TeacherStudentDetailPageProps {
  params: Promise<{ id: string }>;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function TeacherStudentDetailPage({
  params,
}: TeacherStudentDetailPageProps) {
  const { id } = await params;
  if (!UUID_REGEX.test(id)) {
    notFound();
  }

  const supabase = await createClient();
  const { data: student } = await supabase
    .from("profiles")
    .select("id")
    .eq("id", id)
    .eq("role", "student")
    .maybeSingle();

  if (!student) {
    notFound();
  }

  return <StudentDetailClient studentId={id} />;
}
