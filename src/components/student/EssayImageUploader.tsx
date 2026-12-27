"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Eye,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  RefreshCw,
  RotateCw,
  Trash2,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useModalBehavior } from "@/components/ui/useModalBehavior";
import {
  compressImageToBlob,
  formatFileSize,
  rotateImageBlob90,
} from "./imageUtils";
import type { UploadedEssayImage } from "./types";

interface EssayImageUploaderProps {
  examId: string;
  userId: string;
  questionId: string;
  images: UploadedEssayImage[];
  onImagesChange: (
    questionId: string,
    updater: (prev: UploadedEssayImage[]) => UploadedEssayImage[],
  ) => void;
  onFilePickerOpen: () => void;
  onFilePickerClose: () => void;
  disabled?: boolean;
}

const IMAGE_EXT_REGEX = /\.(jpe?g|png|webp|gif|heic|heif)$/i;
const HEIC_REGEX = /\.(heic|heif)$/i;

function isAllowedImageFile(file: File): boolean {
  if (file.type && file.type.startsWith("image/")) {
    return true;
  }
  if (!file.type) {
    return IMAGE_EXT_REGEX.test(file.name);
  }
  return false;
}

function revokeBlobUrl(url: string | null | undefined) {
  if (url && url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
}

export function EssayImageUploader({
  examId,
  userId,
  questionId,
  images,
  onImagesChange,
  onFilePickerOpen,
  onFilePickerClose,
  disabled = false,
}: EssayImageUploaderProps) {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const confirmDeleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const [formatError, setFormatError] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<UploadedEssayImage | null>(
    null,
  );

  useModalBehavior(Boolean(previewImage), () => setPreviewImage(null));

  useEffect(() => {
    return () => {
      if (confirmDeleteTimerRef.current) {
        clearTimeout(confirmDeleteTimerRef.current);
      }
    };
  }, []);

  // Lắng nghe sự kiện `cancel` gốc khi HS đóng trình chọn ảnh mà không chọn file
  useEffect(() => {
    const camEl = cameraInputRef.current;
    const galEl = galleryInputRef.current;
    const handleCancel = () => {
      onFilePickerClose();
    };
    camEl?.addEventListener("cancel", handleCancel);
    galEl?.addEventListener("cancel", handleCancel);
    return () => {
      camEl?.removeEventListener("cancel", handleCancel);
      galEl?.removeEventListener("cancel", handleCancel);
      onFilePickerClose();
    };
  }, [onFilePickerClose]);

  async function uploadCompressedBlob(
    localId: string,
    blob: Blob,
    mimeType: string,
    ext: "webp" | "jpg",
  ) {
    const supabase = createClient();
    const storagePath = `${examId}/${userId}/${questionId}/${crypto.randomUUID()}.${ext}`;

    onImagesChange(questionId, (prev) =>
      prev.map((img) =>
        img.localId === localId
          ? {
              ...img,
              status: "uploading",
              errorMessage: undefined,
              blob,
              fileSizeBytes: blob.size,
            }
          : img,
      ),
    );

    const { error } = await supabase.storage
      .from("essay-submissions")
      .upload(storagePath, blob, {
        contentType: mimeType,
        upsert: false,
      });

    if (error) {
      onImagesChange(questionId, (prev) =>
        prev.map((img) =>
          img.localId === localId
            ? {
                ...img,
                status: "error",
                errorMessage: "Tải ảnh lên thất bại. Vui lòng thử lại.",
              }
            : img,
        ),
      );
      return null;
    }

    onImagesChange(questionId, (prev) =>
      prev.map((img) =>
        img.localId === localId
          ? {
              ...img,
              status: "uploaded",
              storagePath,
              fileSizeBytes: blob.size,
              blob,
              errorMessage: undefined,
            }
          : img,
      ),
    );

    return storagePath;
  }

  async function handleFilesSelected(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    // Reset value để có thể chọn lại cùng 1 ảnh nếu cần
    e.target.value = "";
    onFilePickerClose();

    if (files.length === 0) return;
    setFormatError(null);

    const rejectedNames: string[] = [];

    for (const file of files) {
      if (!isAllowedImageFile(file)) {
        rejectedNames.push(file.name || "tệp không rõ tên");
        continue;
      }

      const localId = crypto.randomUUID();
      const tempPreviewUrl = URL.createObjectURL(file);

      onImagesChange(questionId, (prev) => [
        ...prev,
        {
          localId,
          questionId,
          storagePath: null,
          fileSizeBytes: file.size,
          previewUrl: tempPreviewUrl,
          blob: null,
          status: "compressing",
        },
      ]);

      try {
        const compressed = await compressImageToBlob(file);
        const compressedPreviewUrl = URL.createObjectURL(compressed.blob);
        revokeBlobUrl(tempPreviewUrl);

        onImagesChange(questionId, (prev) =>
          prev.map((img) =>
            img.localId === localId
              ? {
                  ...img,
                  previewUrl: compressedPreviewUrl,
                  blob: compressed.blob,
                  fileSizeBytes: compressed.blob.size,
                }
              : img,
          ),
        );

        await uploadCompressedBlob(
          localId,
          compressed.blob,
          compressed.mimeType,
          compressed.ext,
        );
      } catch (err) {
        const isHeic =
          HEIC_REGEX.test(file.name) || /heic|heif/i.test(file.type);
        const message = isHeic
          ? "Trình duyệt chưa hỗ trợ trực tiếp ảnh HEIC. Vui lòng chụp trực tiếp hoặc chọn ảnh JPG/PNG."
          : err instanceof Error
            ? err.message
            : "Không thể xử lý ảnh. Vui lòng thử lại.";
        onImagesChange(questionId, (prev) =>
          prev.map((img) =>
            img.localId === localId
              ? { ...img, status: "error", errorMessage: message }
              : img,
          ),
        );
      }
    }

    if (rejectedNames.length > 0) {
      setFormatError(
        `Đã bỏ qua tệp không hỗ trợ (${rejectedNames.join(", ")}). Chỉ chấp nhận ảnh JPG, PNG, WEBP, GIF hoặc HEIC.`,
      );
    }
  }

  async function handleRetry(image: UploadedEssayImage) {
    if (!image.blob) return;
    const isWebp = image.blob.type === "image/webp";
    await uploadCompressedBlob(
      image.localId,
      image.blob,
      image.blob.type || (isWebp ? "image/webp" : "image/jpeg"),
      isWebp ? "webp" : "jpg",
    );
  }

  async function handleRotate(image: UploadedEssayImage) {
    if (!image.blob || rotatingId) return;
    setRotatingId(image.localId);
    const oldPath = image.storagePath;
    const oldPreviewUrl = image.previewUrl;

    try {
      const rotated = await rotateImageBlob90(image.blob);
      const newPreviewUrl = URL.createObjectURL(rotated.blob);

      onImagesChange(questionId, (prev) =>
        prev.map((img) =>
          img.localId === image.localId
            ? {
                ...img,
                previewUrl: newPreviewUrl,
                blob: rotated.blob,
                fileSizeBytes: rotated.blob.size,
                status: "uploading",
                errorMessage: undefined,
              }
            : img,
        ),
      );

      const newPath = await uploadCompressedBlob(
        image.localId,
        rotated.blob,
        rotated.mimeType,
        rotated.ext,
      );

      revokeBlobUrl(oldPreviewUrl);

      if (newPath && oldPath) {
        const supabase = createClient();
        await supabase.storage.from("essay-submissions").remove([oldPath]);
      }

      if (previewImage?.localId === image.localId) {
        setPreviewImage((prev) =>
          prev
            ? {
                ...prev,
                previewUrl: newPreviewUrl,
                storagePath: newPath,
                fileSizeBytes: rotated.blob.size,
                blob: rotated.blob,
              }
            : null,
        );
      }
    } catch {
      onImagesChange(questionId, (prev) =>
        prev.map((img) =>
          img.localId === image.localId
            ? {
                ...img,
                status: "error",
                errorMessage: "Không thể xoay ảnh. Vui lòng thử lại.",
              }
            : img,
        ),
      );
    } finally {
      setRotatingId(null);
    }
  }

  function handleDeleteClick(image: UploadedEssayImage) {
    if (confirmDeleteId === image.localId) {
      if (confirmDeleteTimerRef.current) {
        clearTimeout(confirmDeleteTimerRef.current);
        confirmDeleteTimerRef.current = null;
      }
      setConfirmDeleteId(null);
      void handleDelete(image);
      return;
    }
    setConfirmDeleteId(image.localId);
    if (confirmDeleteTimerRef.current) {
      clearTimeout(confirmDeleteTimerRef.current);
    }
    confirmDeleteTimerRef.current = setTimeout(() => {
      setConfirmDeleteId(null);
      confirmDeleteTimerRef.current = null;
    }, 4000);
  }

  async function handleDelete(image: UploadedEssayImage) {
    onImagesChange(questionId, (prev) =>
      prev.filter((img) => img.localId !== image.localId),
    );
    revokeBlobUrl(image.previewUrl);

    if (previewImage?.localId === image.localId) {
      setPreviewImage(null);
    }

    if (image.storagePath) {
      const supabase = createClient();
      await supabase.storage
        .from("essay-submissions")
        .remove([image.storagePath]);
    }
  }

  function triggerCamera() {
    if (disabled) return;
    onFilePickerOpen();
    cameraInputRef.current?.click();
  }

  function triggerGallery() {
    if (disabled) return;
    onFilePickerOpen();
    galleryInputRef.current?.click();
  }

  return (
    <div className="space-y-3 rounded-xl border border-dashed border-border bg-background/70 p-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          onClick={onFilePickerOpen}
          onChange={handleFilesSelected}
          disabled={disabled}
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          multiple
          className="sr-only"
          onClick={onFilePickerOpen}
          onChange={handleFilesSelected}
          disabled={disabled}
        />

        <button
          type="button"
          onClick={triggerCamera}
          disabled={disabled}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-60"
        >
          <Camera className="h-4 w-4" aria-hidden="true" />
          Chụp ảnh bài làm
        </button>

        <button
          type="button"
          onClick={triggerGallery}
          disabled={disabled}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-60"
        >
          <ImagePlus className="h-4 w-4 text-secondary" aria-hidden="true" />
          Chọn ảnh từ máy
        </button>

        <span className="text-xs text-muted-foreground">
          Tự động nén &lt; 1 MB · Có thể nộp nhiều trang
        </span>
      </div>

      {formatError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive-soft px-3 py-2 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{formatError}</span>
        </div>
      )}

      {images.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
          {images.map((img, idx) => (
            <div
              key={img.localId}
              className="overflow-hidden rounded-lg border border-border bg-card"
            >
              <button
                type="button"
                disabled={!img.previewUrl}
                onClick={() => img.previewUrl && setPreviewImage(img)}
                className="group relative block aspect-[4/3] w-full overflow-hidden bg-muted disabled:cursor-default"
                aria-label={`Xem lớn ảnh trang ${idx + 1}`}
              >
                {img.previewUrl ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={img.previewUrl}
                      alt={`Bài làm tự luận trang ${idx + 1}`}
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute inset-0 flex items-center justify-center bg-foreground/0 transition-colors group-hover:bg-foreground/20">
                      <Eye
                        className="h-5 w-5 text-white opacity-0 transition-opacity group-hover:opacity-100"
                        aria-hidden="true"
                      />
                    </span>
                  </>
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-2 text-center text-muted-foreground">
                    <ImageIcon className="h-6 w-6 text-success" aria-hidden="true" />
                    <span className="text-[11px] font-medium">Ảnh đã tải lên</span>
                  </div>
                )}
                <span className="absolute left-1.5 top-1.5 rounded bg-foreground/75 px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-white">
                  Trang {idx + 1}
                </span>
              </button>

              <div className="space-y-1.5 p-2">
                <div className="flex items-center justify-between gap-1 text-[11px]">
                  <span className="font-mono tabular-nums text-muted-foreground">
                    {formatFileSize(img.fileSizeBytes)}
                  </span>

                  {img.status === "compressing" && (
                    <span className="inline-flex items-center gap-1 text-secondary">
                      <Loader2
                        className="h-3 w-3 animate-spin"
                        aria-hidden="true"
                      />
                      Đang nén...
                    </span>
                  )}
                  {img.status === "uploading" && (
                    <span className="inline-flex items-center gap-1 text-secondary">
                      <Loader2
                        className="h-3 w-3 animate-spin"
                        aria-hidden="true"
                      />
                      Đang tải...
                    </span>
                  )}
                  {img.status === "uploaded" && (
                    <span className="inline-flex items-center gap-1 font-medium text-success">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      Đã tải
                    </span>
                  )}
                  {img.status === "error" && (
                    <span className="inline-flex items-center gap-1 font-medium text-destructive">
                      <AlertCircle className="h-3 w-3" aria-hidden="true" />
                      Lỗi
                    </span>
                  )}
                </div>

                {img.errorMessage && (
                  <p className="text-[11px] leading-snug text-destructive">
                    {img.errorMessage}
                  </p>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  {img.status === "error" && img.blob ? (
                    <button
                      type="button"
                      onClick={() => handleRetry(img)}
                      disabled={disabled}
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      Thử lại
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleRotate(img)}
                      disabled={
                        disabled ||
                        !img.blob ||
                        rotatingId === img.localId ||
                        img.status === "compressing" ||
                        img.status === "uploading"
                      }
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
                      title="Xoay ảnh 90°"
                    >
                      <RotateCw
                        className={`h-3.5 w-3.5 ${rotatingId === img.localId ? "animate-spin" : ""}`}
                        aria-hidden="true"
                      />
                      Xoay 90°
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleDeleteClick(img)}
                    disabled={disabled}
                    className={`inline-flex min-h-[40px] min-w-[40px] items-center justify-center gap-1 rounded-md border px-2.5 py-2 text-xs font-medium transition-colors disabled:opacity-50 ${
                      confirmDeleteId === img.localId
                        ? "border-destructive bg-destructive text-white hover:opacity-90"
                        : "border-border bg-card text-destructive hover:bg-destructive-soft"
                    }`}
                    aria-label={
                      confirmDeleteId === img.localId
                        ? `Xác nhận xóa ảnh trang ${idx + 1}`
                        : `Xóa ảnh trang ${idx + 1}`
                    }
                    title={
                      confirmDeleteId === img.localId
                        ? "Bấm lần nữa để xóa"
                        : "Xóa ảnh"
                    }
                  >
                    <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {confirmDeleteId === img.localId && (
                      <span className="whitespace-nowrap">Xóa?</span>
                    )}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {previewImage && previewImage.previewUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Xem trước ảnh bài làm"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-4xl overflow-hidden rounded-xl bg-card p-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between gap-4">
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                Dung lượng: {formatFileSize(previewImage.fileSizeBytes)}
              </span>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-border text-foreground hover:bg-muted"
                aria-label="Đóng xem trước"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewImage.previewUrl}
              alt="Xem lớn ảnh bài làm tự luận"
              className="max-h-[78vh] w-auto rounded-lg object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}
