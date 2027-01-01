import { isPdfMagicBytes } from "@/lib/file-signature";

export interface PdfThumbnailPage {
  pageNumber: number;
  width: number;
  height: number;
  thumbnailDataUrl: string;
}

export interface RenderedPdfPage {
  pageNumber: number;
  width: number;
  height: number;
  blob: Blob;
  objectUrl: string;
}

export interface RenderedPdfPageWithBase64 extends RenderedPdfPage {
  base64: string;
  mimeType: string;
}

export interface LoadedPdfHandle {
  numPages: number;
  renderThumbnails: (
    onProgress?: (done: number, total: number) => void,
  ) => Promise<PdfThumbnailPage[]>;
  renderPageHighRes: (pageNumber: number) => Promise<RenderedPdfPageWithBase64>;
  destroy: () => Promise<void>;
}

const THUMBNAIL_TARGET_WIDTH = 220;
const THUMBNAIL_MAX_SCALE = 0.6;
const HIGH_RES_MAX_WIDTH = 1600;
const HIGH_RES_MAX_SCALE = 2.0;
const MAX_PAGE_BYTES = 900 * 1024; // strictly < 900 KB per page (Vercel 4.5 MB safety)
const MAX_PDF_FILE_BYTES = 30 * 1024 * 1024; // 30 MB client-side safety limit
const QUALITY_STEPS = [0.84, 0.76, 0.68, 0.58, 0.48];

type PdfJsModule = typeof import("pdfjs-dist");

let pdfJsPromise: Promise<PdfJsModule> | null = null;

async function loadPdfJs(): Promise<PdfJsModule> {
  if (typeof window === "undefined") {
    throw new Error("Trình đọc PDF chỉ hoạt động trên trình duyệt.");
  }
  if (!pdfJsPromise) {
    pdfJsPromise = (async () => {
      const pdfjsLib = await import("pdfjs-dist");
      if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();
      }
      return pdfjsLib;
    })();
  }
  return pdfJsPromise;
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

async function encodePageCanvas(
  canvas: HTMLCanvasElement,
): Promise<{ blob: Blob; mimeType: string }> {
  const probe = await canvasToBlob(canvas, "image/webp", QUALITY_STEPS[0]);
  const prefersWebp = probe !== null && probe.type === "image/webp";

  if (prefersWebp && probe.size < MAX_PAGE_BYTES) {
    return { blob: probe, mimeType: "image/webp" };
  }

  const mimeType = prefersWebp ? "image/webp" : "image/jpeg";
  let lastBlob: Blob | null = probe;

  for (const quality of QUALITY_STEPS) {
    if (prefersWebp && quality === QUALITY_STEPS[0]) continue;
    const candidate = await canvasToBlob(canvas, mimeType, quality);
    if (!candidate) continue;
    lastBlob = candidate;
    if (candidate.size < MAX_PAGE_BYTES) {
      return { blob: candidate, mimeType: candidate.type || mimeType };
    }
  }

  // Last-resort downscale if a scanned page is extremely dense
  const scaled = document.createElement("canvas");
  scaled.width = Math.max(600, Math.round(canvas.width * 0.8));
  scaled.height = Math.max(600, Math.round(canvas.height * 0.8));
  const sCtx = scaled.getContext("2d");
  if (sCtx) {
    sCtx.fillStyle = "#FFFFFF";
    sCtx.fillRect(0, 0, scaled.width, scaled.height);
    sCtx.drawImage(canvas, 0, 0, scaled.width, scaled.height);
    const jpegFallback = await canvasToBlob(scaled, "image/jpeg", 0.56);
    if (jpegFallback && jpegFallback.size < MAX_PAGE_BYTES) {
      return { blob: jpegFallback, mimeType: "image/jpeg" };
    }
    if (jpegFallback) lastBlob = jpegFallback;
  }

  if (!lastBlob) {
    throw new Error("Không thể nén ảnh trang PDF.");
  }
  return { blob: lastBlob, mimeType: lastBlob.type || mimeType };
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => {
      reject(new Error("Không thể mã hóa ảnh trang PDF."));
    };
    reader.readAsDataURL(blob);
  });
}

/**
 * Tải động `pdfjs-dist` hoàn toàn phía client để không làm nặng bundle ban đầu
 * và tuyệt đối không gây lỗi SSR (`DOMMatrix is not defined`).
 */
export async function loadPdfFromFile(file: File): Promise<LoadedPdfHandle> {
  if (file.size <= 0 || file.size > MAX_PDF_FILE_BYTES) {
    throw new Error("Dung lượng tệp PDF phải lớn hơn 0 và nhỏ hơn 30 MB.");
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (!isPdfMagicBytes(bytes)) {
    throw new Error("Tệp tải lên không phải định dạng PDF hợp lệ.");
  }

  const pdfjsLib = await loadPdfJs();

  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
  });
  const doc = await loadingTask.promise;

  return {
    numPages: doc.numPages,

    async renderThumbnails(onProgress) {
      const results: PdfThumbnailPage[] = [];
      for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
        const page = await doc.getPage(pageNumber);
        const vp1 = page.getViewport({ scale: 1 });
        const scale = Math.min(
          THUMBNAIL_MAX_SCALE,
          THUMBNAIL_TARGET_WIDTH / Math.max(1, vp1.width),
        );
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          throw new Error("Trình duyệt không hỗ trợ Canvas để xem trước PDF.");
        }

        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({
          canvas,
          viewport,
        }).promise;

        results.push({
          pageNumber,
          width: Math.round(vp1.width),
          height: Math.round(vp1.height),
          thumbnailDataUrl: canvas.toDataURL("image/jpeg", 0.72),
        });

        page.cleanup();
        onProgress?.(pageNumber, doc.numPages);
      }
      return results;
    },

    async renderPageHighRes(pageNumber) {
      const page = await doc.getPage(pageNumber);
      const vp1 = page.getViewport({ scale: 1 });
      const scale = Math.min(
        HIGH_RES_MAX_SCALE,
        HIGH_RES_MAX_WIDTH / Math.max(1, vp1.width),
      );
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error("Trình duyệt không hỗ trợ Canvas để render trang PDF.");
      }

      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvas,
        viewport,
      }).promise;

      const { blob, mimeType } = await encodePageCanvas(canvas);
      const base64 = await blobToBase64(blob);
      const objectUrl = URL.createObjectURL(blob);

      page.cleanup();

      return {
        pageNumber,
        width: canvas.width,
        height: canvas.height,
        blob,
        objectUrl,
        base64,
        mimeType,
      };
    },

    async destroy() {
      await loadingTask.destroy();
    },
  };
}
