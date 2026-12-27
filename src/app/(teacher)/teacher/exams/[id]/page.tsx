import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ExamDetailClient } from "@/components/teacher/ExamDetailClient";

interface TeacherExamDetailPageProps {
  params: Promise<{ id: string }>;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function TeacherExamDetailPage({
  params,
}: TeacherExamDetailPageProps) {
  const { id } = await params;
  if (!UUID_REGEX.test(id)) {
    notFound();
  }

  const supabase = await createClient();
  const { data: exam } = await supabase
    .from("mock_exams")
    .select("id")
    .eq("id", id)
    .maybeSingle();

  if (!exam) {
    notFound();
  }

  return <ExamDetailClient examId={id} />;
}
