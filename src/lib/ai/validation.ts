import "server-only";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const MAX_STORAGE_PATH_LENGTH = 300;

export function isSafeStoragePath(storagePath: string): boolean {
  const trimmed = storagePath.trim();
  if (
    !trimmed ||
    trimmed.length > MAX_STORAGE_PATH_LENGTH ||
    trimmed.startsWith("/") ||
    trimmed.includes("\\")
  ) {
    return false;
  }
  const parts = trimmed.split("/");
  return parts.every((part) => part.length > 0 && part !== "." && part !== "..");
}

export async function readJsonBodyWithLimit(
  req: Request,
  maxBytes: number,
  tooLargeMessage: string,
): Promise<{ ok: true; data: unknown } | { ok: false; response: NextResponse }> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return {
        ok: false,
        response: NextResponse.json({ error: tooLargeMessage }, { status: 413 }),
      };
    }
  }

  let rawText: string;
  try {
    rawText = await req.text();
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Không thể đọc dữ liệu yêu cầu." },
        { status: 400 },
      ),
    };
  }

  if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
    return {
      ok: false,
      response: NextResponse.json({ error: tooLargeMessage }, { status: 413 }),
    };
  }

  try {
    const data = JSON.parse(rawText) as unknown;
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Dữ liệu yêu cầu không đúng định dạng JSON." },
        { status: 400 },
      ),
    };
  }
}

export async function verifyEssayStoragePathsExist(
  storagePaths: string[],
): Promise<
  | { ok: true; declaredBytesByPath: Map<string, number> }
  | { ok: false; error: string; status: number }
> {
  const normalizedPaths: string[] = [];
  for (const rawPath of storagePaths) {
    const trimmed = rawPath.trim();
    if (!isSafeStoragePath(trimmed)) {
      return {
        ok: false,
        error: "Đường dẫn ảnh bài làm không hợp lệ.",
        status: 400,
      };
    }
    normalizedPaths.push(trimmed);
  }

  const uniquePaths = Array.from(new Set(normalizedPaths));
  if (uniquePaths.length === 0) {
    return { ok: true, declaredBytesByPath: new Map() };
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("essay_images")
    .select("storage_path, file_size_bytes")
    .in("storage_path", uniquePaths);

  if (error) {
    return {
      ok: false,
      error: "Không thể xác minh ảnh bài làm trong hệ thống.",
      status: 500,
    };
  }

  const declaredBytesByPath = new Map<string, number>();
  for (const row of data ?? []) {
    if (typeof row.storage_path === "string" && row.storage_path) {
      const size =
        typeof row.file_size_bytes === "number" &&
        Number.isFinite(row.file_size_bytes) &&
        row.file_size_bytes > 0
          ? row.file_size_bytes
          : 0;
      declaredBytesByPath.set(row.storage_path, size);
    }
  }

  for (const path of uniquePaths) {
    if (!declaredBytesByPath.has(path)) {
      return {
        ok: false,
        error: "Một hoặc nhiều ảnh bài làm không tồn tại trong hồ sơ bài nộp.",
        status: 400,
      };
    }
  }

  return { ok: true, declaredBytesByPath };
}
