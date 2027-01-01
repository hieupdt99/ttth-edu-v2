import { NextResponse } from "next/server";
import { requireTeacher } from "../../_auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const ONE_GB_BYTES = 1024 * 1024 * 1024;
const DEFAULT_ORPHAN_MIN_AGE_MINUTES = 1440; // 24 giờ
const MIN_ORPHAN_AGE_MINUTES = 1440; // Tuyệt đối bảo vệ tệp mới tải lên trong 24 giờ gần nhất
const MAX_ORPHAN_AGE_MINUTES = 10_080; // 7 ngày
const ORPHAN_BATCH_LIMIT = 500;
const GRADED_BATCH_SIZE = 80;
const MAX_GRADED_BATCHES_PER_REQUEST = 5;

async function removeStoragePathsWithRetry(
  admin: ReturnType<typeof createAdminClient>,
  paths: string[],
): Promise<{ failedCount: number }> {
  const cleanPaths = paths.filter((p) => typeof p === "string" && p.length > 0);
  if (cleanPaths.length === 0) return { failedCount: 0 };

  let failedCount = 0;
  for (let i = 0; i < cleanPaths.length; i += 100) {
    const chunk = cleanPaths.slice(i, i + 100);
    let removeError = (
      await admin.storage.from("essay-submissions").remove(chunk)
    ).error;

    if (removeError) {
      // Retry 1 lần sau 500ms nếu gặp lỗi mạng tạm thời
      await new Promise((resolve) => setTimeout(resolve, 500));
      removeError = (
        await admin.storage.from("essay-submissions").remove(chunk)
      ).error;
    }

    if (removeError) {
      console.error(
        "[storage/cleanup] Failed to remove storage chunk after DB commit:",
        { count: chunk.length, error: removeError },
      );
      failedCount += chunk.length;
    }
  }

  return { failedCount };
}

export async function GET() {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const admin = createAdminClient();
  const [
    { data: dbStatsRows, error: dbStatsError },
    { data: overviewRows, error: overviewError },
  ] = await Promise.all([
    admin.rpc("get_essay_db_storage_stats"),
    admin.rpc("get_essay_storage_overview", {
      p_min_age_minutes: DEFAULT_ORPHAN_MIN_AGE_MINUTES,
    }),
  ]);

  if (dbStatsError) {
    console.error(
      "[storage/cleanup] get_essay_db_storage_stats error:",
      dbStatsError,
    );
    return NextResponse.json(
      { error: "Không thể thống kê dung lượng ảnh tự luận." },
      { status: 500 },
    );
  }

  if (overviewError) {
    console.error(
      "[storage/cleanup] get_essay_storage_overview error:",
      overviewError,
    );
  }

  const dbStats = Array.isArray(dbStatsRows) ? dbStatsRows[0] : null;
  const dbUsedBytes = Number(dbStats?.db_used_bytes ?? 0);
  const imageCount = Number(dbStats?.image_count ?? 0);
  const gradedBytes = Number(dbStats?.graded_bytes ?? 0);
  const gradedImageCount = Number(dbStats?.graded_image_count ?? 0);
  const gradedSubmissionsWithImagesCount = Number(
    dbStats?.graded_submissions_with_images_count ?? 0,
  );

  const overview = Array.isArray(overviewRows) ? overviewRows[0] : null;
  const storageObjectCount = Number(overview?.total_storage_objects ?? 0);
  const storageUsedBytes = Number(overview?.total_storage_bytes ?? 0);
  const orphanImageCount = Number(overview?.orphan_count ?? 0);
  const orphanBytes = Number(overview?.orphan_bytes ?? 0);
  const activeDraftImageCount = Number(overview?.active_draft_count ?? 0);
  const activeDraftBytes = Number(overview?.active_draft_bytes ?? 0);
  const usedBytes = Math.max(dbUsedBytes, storageUsedBytes);

  return NextResponse.json({
    usedBytes,
    limitBytes: ONE_GB_BYTES,
    imageCount,
    gradedImageCount,
    gradedBytes,
    gradedSubmissionsWithImagesCount,
    storageObjectCount,
    storageUsedBytes,
    orphanImageCount,
    orphanBytes,
    activeDraftImageCount,
    activeDraftBytes,
    orphanMinAgeMinutes: DEFAULT_ORPHAN_MIN_AGE_MINUTES,
  });
}

export async function POST(request: Request) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  let body: {
    mode?: unknown;
    olderThanDays?: unknown;
    minAgeMinutes?: unknown;
    dryRun?: unknown;
  };
  try {
    body = (await request.json()) as {
      mode?: unknown;
      olderThanDays?: unknown;
      minAgeMinutes?: unknown;
      dryRun?: unknown;
    };
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu dọn dẹp không hợp lệ." },
      { status: 400 },
    );
  }

  const mode =
    body.mode === "orphans"
      ? "orphans"
      : body.mode === "all_graded"
        ? "all_graded"
        : "days";

  const admin = createAdminClient();

  if (mode === "orphans") {
    const minAgeMinutes =
      typeof body.minAgeMinutes === "number" &&
      Number.isFinite(body.minAgeMinutes)
        ? Math.min(
            MAX_ORPHAN_AGE_MINUTES,
            Math.max(MIN_ORPHAN_AGE_MINUTES, Math.floor(body.minAgeMinutes)),
          )
        : DEFAULT_ORPHAN_MIN_AGE_MINUTES;
    const dryRun = body.dryRun === true;

    const { data: orphanRows, error: orphanError } = await admin.rpc(
      "list_orphan_essay_objects",
      {
        p_min_age_minutes: minAgeMinutes,
        p_limit: ORPHAN_BATCH_LIMIT + 1,
      },
    );

    if (orphanError) {
      console.error(
        "[storage/cleanup] list_orphan_essay_objects error:",
        orphanError,
      );
      return NextResponse.json(
        { error: "Không thể kiểm kê tệp ảnh mồ côi trên Supabase Storage." },
        { status: 500 },
      );
    }

    const rawRows = orphanRows ?? [];
    const hasMore = rawRows.length > ORPHAN_BATCH_LIMIT;
    const batch = hasMore ? rawRows.slice(0, ORPHAN_BATCH_LIMIT) : rawRows;

    if (batch.length === 0) {
      return NextResponse.json({
        mode: "orphans",
        deletedImages: 0,
        freedBytes: 0,
        cleanedSubmissions: 0,
        hasMore: false,
        dryRun,
      });
    }

    if (dryRun) {
      const candidateBytes = batch.reduce(
        (sum, row) => sum + Number(row.file_size_bytes ?? 0),
        0,
      );
      return NextResponse.json({
        mode: "orphans",
        deletedImages: 0,
        freedBytes: 0,
        cleanedSubmissions: 0,
        candidateOrphans: batch.length,
        candidateBytes,
        hasMore,
        dryRun: true,
      });
    }

    let deletedImages = 0;
    let freedBytes = 0;

    for (let i = 0; i < batch.length; i += 100) {
      const chunk = batch.slice(i, i + 100);
      const chunkPaths = chunk
        .map((row) => row.storage_path)
        .filter((p): p is string => typeof p === "string" && p.length > 0);
      if (chunkPaths.length === 0) continue;

      const { error: removeError } = await admin.storage
        .from("essay-submissions")
        .remove(chunkPaths);

      if (removeError) {
        return NextResponse.json(
          {
            error: "Lỗi khi xóa tệp ảnh mồ côi trên Supabase Storage.",
            deletedImages,
            freedBytes,
          },
          { status: 500 },
        );
      }

      deletedImages += chunkPaths.length;
      for (const row of chunk) {
        freedBytes += Number(row.file_size_bytes ?? 0);
      }
    }

    return NextResponse.json({
      mode: "orphans",
      deletedImages,
      freedBytes,
      cleanedSubmissions: 0,
      hasMore,
    });
  }

  // Chế độ dọn ảnh bài đã chấm (days | all_graded):
  // Mỗi lô thực hiện nguyên tử DB RPC (có advisory lock chống chạy song song) TRƯỚC,
  // sau đó mới xóa file vật lý tương ứng trên Supabase Storage (<= 100 file/lô).
  const olderThanDays =
    typeof body.olderThanDays === "number" && Number.isFinite(body.olderThanDays)
      ? Math.max(0, Math.floor(body.olderThanDays))
      : 30;

  let totalDeletedImages = 0;
  let totalFreedBytes = 0;
  let totalCleanedSubmissions = 0;
  let totalStorageRemoveFailed = 0;
  let hasMore = false;

  for (let batchIdx = 0; batchIdx < MAX_GRADED_BATCHES_PER_REQUEST; batchIdx += 1) {
    const { data: batchRows, error: batchError } = await admin.rpc(
      "cleanup_graded_essay_batch",
      {
        p_mode: mode,
        p_older_than_days: olderThanDays,
        p_batch_limit: GRADED_BATCH_SIZE,
      },
    );

    if (batchError) {
      if (
        batchError.code === "P0005" ||
        batchError.message?.includes("CLEANUP_IN_PROGRESS")
      ) {
        if (totalDeletedImages > 0) {
          hasMore = true;
          break;
        }
        return NextResponse.json(
          {
            error:
              "Đang có một tiến trình dọn ảnh khác chạy. Vui lòng thử lại sau giây lát.",
          },
          { status: 409 },
        );
      }

      console.error(
        "[storage/cleanup] cleanup_graded_essay_batch error:",
        batchError,
      );
      return NextResponse.json(
        {
          error: "Không thể dọn dữ liệu ảnh tự luận trong cơ sở dữ liệu.",
          deletedImages: totalDeletedImages,
          freedBytes: totalFreedBytes,
          cleanedSubmissions: totalCleanedSubmissions,
        },
        { status: 500 },
      );
    }

    const batch = Array.isArray(batchRows) ? batchRows[0] : null;
    const deletedCount = Number(batch?.deleted_images ?? 0);
    if (deletedCount === 0) {
      hasMore = false;
      break;
    }

    const batchPaths = Array.isArray(batch?.storage_paths)
      ? batch.storage_paths
      : [];
    const { failedCount } = await removeStoragePathsWithRetry(
      admin,
      batchPaths,
    );

    totalDeletedImages += deletedCount;
    totalFreedBytes += Number(batch?.freed_bytes ?? 0);
    totalCleanedSubmissions += Number(batch?.cleaned_submissions ?? 0);
    totalStorageRemoveFailed += failedCount;
    hasMore = Boolean(batch?.has_more);

    if (!hasMore) break;
  }

  return NextResponse.json({
    mode,
    deletedImages: totalDeletedImages,
    freedBytes: totalFreedBytes,
    cleanedSubmissions: totalCleanedSubmissions,
    hasMore,
    ...(totalStorageRemoveFailed > 0
      ? {
          storageRemoveFailedCount: totalStorageRemoveFailed,
          warning: `Đã cập nhật DB nhưng có ${totalStorageRemoveFailed} tệp trên Storage gặp lỗi mạng tạm thời; các tệp này có thể dọn lại ở mục Tệp ảnh mồ côi.`,
        }
      : {}),
  });
}
