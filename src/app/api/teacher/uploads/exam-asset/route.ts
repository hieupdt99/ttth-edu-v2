import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireTeacher } from "../../_auth";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  IMAGE_MIME_TO_EXT,
  detectImageMimeFromBytes,
  normalizeDeclaredImageMime,
} from "@/lib/file-signature";

const MAX_BYTES = 4 * 1024 * 1024;

export async function POST(request: Request) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu tải ảnh không hợp lệ." },
      { status: 400 },
    );
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "Chưa chọn tệp ảnh." },
      { status: 400 },
    );
  }

  const hasDeclaredType = Boolean(file.type && file.type.trim());
  const declaredMime = hasDeclaredType
    ? normalizeDeclaredImageMime(file.type)
    : null;
  if (hasDeclaredType && !declaredMime) {
    return NextResponse.json(
      { error: "Chỉ hỗ trợ định dạng PNG, JPG, WEBP hoặc GIF." },
      { status: 400 },
    );
  }

  if (file.size <= 0 || file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: "Dung lượng ảnh phải nhỏ hơn 4 MB." },
      { status: 400 },
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (buffer.byteLength <= 0 || buffer.byteLength > MAX_BYTES) {
    return NextResponse.json(
      { error: "Dung lượng ảnh phải nhỏ hơn 4 MB." },
      { status: 400 },
    );
  }

  const detectedMime = detectImageMimeFromBytes(buffer);
  if (!detectedMime) {
    return NextResponse.json(
      {
        error:
          "Tệp tải lên không phải ảnh hợp lệ (chỉ hỗ trợ PNG, JPG, WEBP hoặc GIF).",
      },
      { status: 400 },
    );
  }

  if (declaredMime && declaredMime !== detectedMime) {
    return NextResponse.json(
      { error: "Định dạng ảnh không khớp với nội dung tệp thực tế." },
      { status: 400 },
    );
  }

  const ext = IMAGE_MIME_TO_EXT[detectedMime];
  const path = `questions/${randomUUID()}.${ext}`;

  const admin = createAdminClient();
  const { error: uploadError } = await admin.storage
    .from("exam-assets")
    .upload(path, buffer, {
      contentType: detectedMime,
      upsert: false,
    });

  if (uploadError) {
    return NextResponse.json(
      { error: "Không thể tải ảnh lên Storage." },
      { status: 500 },
    );
  }

  const { data: publicUrlData } = admin.storage
    .from("exam-assets")
    .getPublicUrl(path);

  return NextResponse.json({
    url: publicUrlData.publicUrl,
    path,
  });
}
