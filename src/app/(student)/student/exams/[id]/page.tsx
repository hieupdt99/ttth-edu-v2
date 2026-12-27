import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ExamRoomClient } from "@/components/student/ExamRoomClient";

export const dynamic = "force-dynamic";

export default async function StudentExamRoomPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  return <ExamRoomClient examId={id} />;
}
