import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SubmissionResultClient } from "@/components/student/SubmissionResultClient";

export const dynamic = "force-dynamic";

export default async function StudentSubmissionResultPage({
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

  return <SubmissionResultClient submissionId={id} />;
}
