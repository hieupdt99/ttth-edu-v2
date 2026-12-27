import { ExamsTabsShell } from "@/components/teacher/ExamsTabsShell";

interface TeacherExamsPageProps {
  searchParams: Promise<{ tab?: string; examId?: string }>;
}

export default async function TeacherExamsPage({
  searchParams,
}: TeacherExamsPageProps) {
  const sp = await searchParams;
  const tab =
    sp.tab === "upload" || sp.tab === "published" || sp.tab === "submissions"
      ? sp.tab
      : "published";

  return <ExamsTabsShell initialTab={tab} initialExamId={sp.examId} />;
}
