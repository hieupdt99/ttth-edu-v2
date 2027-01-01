export type DetectedImageMime =
  | "image/png"
  | "image/jpeg"
  | "image/gif"
  | "image/webp";

export const ALLOWED_IMAGE_MIME_TYPES: ReadonlySet<DetectedImageMime> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

export const IMAGE_MIME_TO_EXT: Record<
  DetectedImageMime,
  "png" | "jpg" | "gif" | "webp"
> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

export function normalizeDeclaredImageMime(
  rawMime: string | undefined | null,
): DetectedImageMime | null {
  if (!rawMime) return null;
  const cleaned = rawMime.split(";")[0]?.trim().toLowerCase();
  if (!cleaned) return null;
  if (cleaned === "image/jpg") return "image/jpeg";
  if (ALLOWED_IMAGE_MIME_TYPES.has(cleaned as DetectedImageMime)) {
    return cleaned as DetectedImageMime;
  }
  return null;
}

export function detectImageMimeFromBytes(
  bytes: Uint8Array,
): DetectedImageMime | null {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }

  // GIF: GIF87a / GIF89a (47 49 46 38 [37|39] 61)
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }

  // WEBP: "RIFF" (bytes 0..3) and "WEBP" (bytes 8..11)
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

export function isPdfMagicBytes(bytes: Uint8Array): boolean {
  // "%PDF-" = 25 50 44 46 2D
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}
