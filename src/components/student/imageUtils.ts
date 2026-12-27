const MAX_IMAGE_DIMENSION = 1400;
export const MAX_IMAGE_BYTES = 1048576; // strictly < 1 MB
const QUALITY_STEPS = [0.78, 0.68, 0.58, 0.48, 0.38, 0.3, 0.22];

export interface CompressedImageResult {
  blob: Blob;
  mimeType: string;
  ext: "webp" | "jpg";
  width: number;
  height: number;
}

interface LoadedImage {
  width: number;
  height: number;
  draw: (
    ctx: CanvasRenderingContext2D,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ) => void;
  cleanup: () => void;
}

async function loadImageSource(input: Blob): Promise<LoadedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(input);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, dx, dy, dw, dh) => {
          ctx.drawImage(bitmap, dx, dy, dw, dh);
        },
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below (e.g. older mobile WebView)
    }
  }

  return new Promise<LoadedImage>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(input);
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        draw: (ctx, dx, dy, dw, dh) => {
          ctx.drawImage(img, dx, dy, dw, dh);
        },
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Không thể đọc file ảnh. Vui lòng chọn ảnh khác."));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        resolve(blob);
      },
      mimeType,
      quality,
    );
  });
}

async function encodeCanvasUnderLimit(
  canvas: HTMLCanvasElement,
  maxBytes: number,
): Promise<{ blob: Blob; mimeType: string; ext: "webp" | "jpg" }> {
  // Kiểm tra trình duyệt có thực sự hỗ trợ xuất WebP hay không (iOS cũ trả PNG)
  const webpProbe = await canvasToBlob(canvas, "image/webp", QUALITY_STEPS[0]);
  const prefersWebp = webpProbe !== null && webpProbe.type === "image/webp";

  if (prefersWebp && webpProbe.size < maxBytes) {
    return { blob: webpProbe, mimeType: "image/webp", ext: "webp" };
  }

  const mimeType = prefersWebp ? "image/webp" : "image/jpeg";
  const ext: "webp" | "jpg" = prefersWebp ? "webp" : "jpg";

  let lastBlob: Blob | null = webpProbe;
  for (const quality of QUALITY_STEPS) {
    if (prefersWebp && quality === QUALITY_STEPS[0]) continue;
    const candidate = await canvasToBlob(canvas, mimeType, quality);
    if (!candidate) continue;
    lastBlob = candidate;
    if (candidate.size < maxBytes) {
      return { blob: candidate, mimeType: candidate.type || mimeType, ext };
    }
  }

  // Fallback thu nhỏ thêm kích thước nếu vẫn >= maxBytes
  let scale = 0.8;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const resized = document.createElement("canvas");
    resized.width = Math.max(320, Math.round(canvas.width * scale));
    resized.height = Math.max(320, Math.round(canvas.height * scale));
    const rCtx = resized.getContext("2d");
    if (!rCtx) break;
    rCtx.fillStyle = "#FFFFFF";
    rCtx.fillRect(0, 0, resized.width, resized.height);
    rCtx.drawImage(canvas, 0, 0, resized.width, resized.height);

    const candidate = await canvasToBlob(resized, mimeType, 0.65);
    if (candidate && candidate.size < maxBytes) {
      return { blob: candidate, mimeType: candidate.type || mimeType, ext };
    }

    const fallbackJpeg = await canvasToBlob(resized, "image/jpeg", 0.5);
    if (fallbackJpeg && fallbackJpeg.size < maxBytes) {
      return {
        blob: fallbackJpeg,
        mimeType: "image/jpeg",
        ext: "jpg",
      };
    }

    lastBlob = fallbackJpeg ?? candidate ?? lastBlob;
    scale *= 0.8;
  }

  if (!lastBlob || lastBlob.size >= maxBytes) {
    throw new Error("Không thể nén ảnh xuống dưới 1 MB. Vui lòng chụp lại rõ hơn.");
  }

  return {
    blob: lastBlob,
    mimeType: lastBlob.type || mimeType,
    ext: lastBlob.type === "image/webp" ? "webp" : "jpg",
  };
}

function fitDimensions(
  srcWidth: number,
  srcHeight: number,
  maxDimension: number,
): { width: number; height: number } {
  const longest = Math.max(srcWidth, srcHeight);
  if (longest <= maxDimension) {
    return {
      width: Math.max(1, Math.round(srcWidth)),
      height: Math.max(1, Math.round(srcHeight)),
    };
  }
  const ratio = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(srcWidth * ratio)),
    height: Math.max(1, Math.round(srcHeight * ratio)),
  };
}

/**
 * Nén ảnh trên client (tối đa 1400px, ưu tiên WebP fallback JPEG, bảo đảm < 1 MB).
 */
export async function compressImageToBlob(
  input: Blob,
  maxDimension = MAX_IMAGE_DIMENSION,
  maxBytes = MAX_IMAGE_BYTES,
): Promise<CompressedImageResult> {
  const loaded = await loadImageSource(input);
  try {
    const target = fitDimensions(loaded.width, loaded.height, maxDimension);
    const canvas = document.createElement("canvas");
    canvas.width = target.width;
    canvas.height = target.height;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Trình duyệt không hỗ trợ xử lý ảnh bằng Canvas.");
    }

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, target.width, target.height);
    loaded.draw(ctx, 0, 0, target.width, target.height);

    const encoded = await encodeCanvasUnderLimit(canvas, maxBytes);
    return {
      ...encoded,
      width: target.width,
      height: target.height,
    };
  } finally {
    loaded.cleanup();
  }
}

/**
 * Xoay ảnh 90° theo chiều kim đồng hồ và nén lại < 1 MB.
 */
export async function rotateImageBlob90(
  input: Blob,
  maxDimension = MAX_IMAGE_DIMENSION,
  maxBytes = MAX_IMAGE_BYTES,
): Promise<CompressedImageResult> {
  const loaded = await loadImageSource(input);
  try {
    const target = fitDimensions(loaded.width, loaded.height, maxDimension);
    const canvas = document.createElement("canvas");
    canvas.width = target.height;
    canvas.height = target.width;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Trình duyệt không hỗ trợ xoay ảnh.");
    }

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(Math.PI / 2);
    loaded.draw(ctx, -target.width / 2, -target.height / 2, target.width, target.height);

    const encoded = await encodeCanvasUnderLimit(canvas, maxBytes);
    return {
      ...encoded,
      width: canvas.width,
      height: canvas.height,
    };
  } finally {
    loaded.cleanup();
  }
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTimeVi(iso: string | null): string {
  if (!iso) return "Không giới hạn";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Không xác định";
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}
