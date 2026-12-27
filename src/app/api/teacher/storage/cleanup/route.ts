import { NextResponse } from "next/server";
import { requireTeacher } from "../../_auth";
import { createAdminClient } from "@/lib/supabase/admin";

const ONE_GB_BYTES = 1024 * 1024 * 1024;

export async function GET() {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const admin = createAdminClient();
  const [{ data: images }, { data: gradedSubs }] = await Promise.all([
    admin.from("essay_images").select("submission_id, file_size_bytes"),
    admin
      .from("exam_submissions")
      .select("id")
      .eq("status", "graded")
      .eq("essay_images_cleaned", false),
  ]);

  const gradedSet = new Set((gradedSubs ?? []).map((s) => s.id));
  const gradedSubsWithImages = new Set<string>();
  let usedBytes = 0;
  let gradedBytes = 0;
  let gradedImageCount = 0;

  for (const img of images ?? []) {
    const size = img.file_size_bytes ?? 0;
    usedBytes += size;
    if (gradedSet.has(img.submission_id)) {
      gradedSubsWithImages.add(img.submission_id);
      gradedBytes += size;
      gradedImageCount += 1;
    }
  }

  return NextResponse.json({
    usedBytes,
    limitBytes: ONE_GB_BYTES,
    imageCount: (images ?? []).length,
    gradedImageCount,
    gradedBytes,
    gradedSubmissionsWithImagesCount: gradedSubsWithImages.size,
  });
}

export async function POST(request: Request) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  let body: { mode?: unknown; olderThanDays?: unknown };
  try {
    body = (await request.json()) as { mode?: unknown; olderThanDays?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu dọn dẹp không hợp lệ." },
      { status: 400 },
    );
  }

  const mode = body.mode === "all_graded" ? "all_graded" : "days";
  const olderThanDays =
    typeof body.olderThanDays === "number" && Number.isFinite(body.olderThanDays)
      ? Math.max(0, Math.floor(body.olderThanDays))
      : 30;

  const admin = createAdminClient();

  const { data: candidates, error: candError } = await admin
    .from("exam_submissions")
    .select("id, graded_at, submitted_at")
    .eq("status", "graded")
    .eq("essay_images_cleaned", false);

  if (candError) {
    return NextResponse.json(
      { error: "Không thể truy vấn bài nộp đã chấm." },
      { status: 500 },
    );
  }

  const cutoffMs = Date.now() - olderThanDays * 24 * 60 * 60 * 1000;
  const targetSubIds = (candidates ?? [])
    .filter((sub) => {
      if (mode === "all_graded") return true;
      const ts = sub.graded_at ?? sub.submitted_at;
      const timeMs = new Date(ts).getTime();
      return Number.isFinite(timeMs) && timeMs <= cutoffMs;
    })
    .map((sub) => sub.id);

  if (targetSubIds.length === 0) {
    return NextResponse.json({
      deletedImages: 0,
      freedBytes: 0,
      cleanedSubmissions: 0,
    });
  }

  const { data: images, error: imgError } = await admin
    .from("essay_images")
    .select("id, submission_id, storage_path, file_size_bytes")
    .in("submission_id", targetSubIds);

  if (imgError) {
    return NextResponse.json(
      { error: "Không thể tải danh sách ảnh tự luận cần dọn." },
      { status: 500 },
    );
  }

  const rows = images ?? [];
  if (rows.length === 0) {
    return NextResponse.json({
      deletedImages: 0,
      freedBytes: 0,
      cleanedSubmissions: 0,
    });
  }

  const cleanedSubIds = Array.from(new Set(rows.map((r) => r.submission_id)));
  const paths = rows.map((r) => r.storage_path).filter(Boolean);
  let freedBytes = 0;
  for (const r of rows) {
    freedBytes += r.file_size_bytes ?? 0;
  }

  // Delete actual files from essay-submissions bucket in chunks of 100
  for (let i = 0; i < paths.length; i += 100) {
    const chunk = paths.slice(i, i + 100);
    const { error: removeError } = await admin.storage
      .from("essay-submissions")
      .remove(chunk);
    if (removeError) {
      return NextResponse.json(
        { error: "Lỗi khi xóa file ảnh trên Supabase Storage." },
        { status: 500 },
      );
    }
  }

  // Delete essay_images metadata rows in chunks
  const imageIds = rows.map((r) => r.id);
  for (let i = 0; i < imageIds.length; i += 200) {
    const chunk = imageIds.slice(i, i + 200);
    const { error: delRowError } = await admin
      .from("essay_images")
      .delete()
      .in("id", chunk);
    if (delRowError) {
      return NextResponse.json(
        { error: "Đã xóa file nhưng lỗi khi cập nhật bảng essay_images." },
        { status: 500 },
      );
    }
  }

  // Mark cleaned submissions while preserving 100% of scores, grades, and feedback
  for (let i = 0; i < cleanedSubIds.length; i += 200) {
    const chunk = cleanedSubIds.slice(i, i + 200);
    const { error: markError } = await admin
      .from("exam_submissions")
      .update({ essay_images_cleaned: true })
      .in("id", chunk);
    if (markError) {
      return NextResponse.json(
        { error: "Không thể cập nhật trạng thái dọn ảnh của bài nộp." },
        { status: 500 },
      );
    }
  }

  return NextResponse.json({
    deletedImages: rows.length,
    freedBytes,
    cleanedSubmissions: cleanedSubIds.length,
  });
}
