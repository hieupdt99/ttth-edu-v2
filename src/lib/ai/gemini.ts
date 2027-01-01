import "server-only";
import {
  GoogleGenAI,
  type ImageContent,
  type TextContent,
} from "@google/genai";
import { createAdminClient } from "@/lib/supabase/admin";
import { repairLatexDeep } from "@/lib/latex/repair";
import {
  detectImageMimeFromBytes,
  normalizeDeclaredImageMime,
  type DetectedImageMime,
} from "@/lib/file-signature";
import { isSafeStoragePath } from "@/lib/ai/validation";

export const LATEX_JSON_ESCAPE_RULE =
  "Khi xuất chuỗi JSON chứa LaTeX, MỌI dấu `\\` BẮT BUỘC phải escape đôi thành `\\\\` (ví dụ: `\\\\neq`, `\\\\ne`, `\\\\frac`, `\\\\dfrac`, `\\\\text`, `\\\\times`, `\\\\right`, `\\\\left`, `\\\\begin{aligned}`, `\\\\Leftrightarrow`). Giữ nguyên 100% biểu thức Toán gốc, tuyệt đối không bịa macro lạ.";

const DEFAULT_PRIMARY_MODEL = "gemini-helium";
const FALLBACK_MODEL = "gemini-3.5-flash-lite";
const DEPRECATED_MODEL_PREFIXES = ["gemini-2.5-", "gemini-2.0-", "gemini-1.5-"];
const MAX_RETRIES_PER_MODEL = 2;
const RETRY_DELAY_MS = 2000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB (Storage downloads)
const MAX_BASE64_IMAGE_BYTES = 3 * 1024 * 1024; // 3 MB (Vercel 4.5 MB body safety)
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export type GeminiInputPart = TextContent | ImageContent;

export interface EssayImageInput {
  imageBase64?: string;
  mimeType?: string;
  storagePath?: string;
}

export interface StructuredInteractionOptions {
  input: string | GeminiInputPart[];
  systemInstruction?: string;
  schema: Record<string, unknown>;
  maxOutputTokens?: number;
  thinkingLevel?: "minimal" | "low" | "medium" | "high";
  preferFastModel?: boolean;
}

export interface StructuredInteractionResult<T> {
  data: T;
  model: string;
}

export class AiServiceError extends Error {
  readonly status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = "AiServiceError";
    this.status = status;
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new AiServiceError(
      "Chưa cấu hình GEMINI_API_KEY trên máy chủ.",
      503,
    );
  }
  return new GoogleGenAI({ apiKey });
}

function resolveModels(preferFastModel = false): string[] {
  const envModel = process.env.GEMINI_MODEL?.trim();
  const isDeprecated =
    envModel !== undefined &&
    DEPRECATED_MODEL_PREFIXES.some((prefix) => envModel.startsWith(prefix));
  const primary =
    envModel && !isDeprecated ? envModel : DEFAULT_PRIMARY_MODEL;

  if (preferFastModel) {
    const envFast = process.env.GEMINI_FAST_MODEL?.trim();
    const isFastDeprecated =
      envFast !== undefined &&
      DEPRECATED_MODEL_PREFIXES.some((prefix) => envFast.startsWith(prefix));
    const fast = envFast && !isFastDeprecated ? envFast : FALLBACK_MODEL;
    return fast === primary ? [fast] : [fast, primary];
  }

  return primary === FALLBACK_MODEL ? [primary] : [primary, FALLBACK_MODEL];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractErrorStatus(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const candidate = err as {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
    error?: { code?: unknown; status?: unknown };
  };
  for (const val of [
    candidate.status,
    candidate.statusCode,
    candidate.code,
    candidate.error?.code,
    candidate.error?.status,
  ]) {
    if (typeof val === "number" && Number.isFinite(val)) return val;
  }
  return null;
}

function extractErrorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function isTransientError(err: unknown): boolean {
  const status = extractErrorStatus(err);
  if (
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504
  ) {
    return true;
  }
  const msg = extractErrorText(err).toLowerCase();
  return (
    msg.includes("503") ||
    msg.includes("429") ||
    msg.includes("unavailable") ||
    msg.includes("resource_exhausted") ||
    msg.includes("overloaded") ||
    msg.includes("rate limit") ||
    msg.includes("quota") ||
    msg.includes("timeout") ||
    msg.includes("econnreset") ||
    msg.includes("fetch failed") ||
    msg.includes("high demand")
  );
}

function isModelNotFoundError(err: unknown): boolean {
  const status = extractErrorStatus(err);
  if (status === 404) return true;
  const msg = extractErrorText(err).toLowerCase();
  return (
    msg.includes("not found") &&
    (msg.includes("model") || msg.includes("404"))
  );
}

function stripJsonCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

function parseJsonResponse<T>(rawText: string | undefined): T {
  if (!rawText || !rawText.trim()) {
    throw new AiServiceError("AI trả về nội dung rỗng, vui lòng thử lại.", 502);
  }
  const cleaned = stripJsonCodeFence(rawText);
  try {
    const parsed = JSON.parse(cleaned) as T;
    return repairLatexDeep(parsed);
  } catch {
    throw new AiServiceError(
      "AI trả về dữ liệu JSON không hợp lệ, vui lòng thử lại.",
      502,
    );
  }
}

export function toVietnameseAiError(err: unknown): {
  status: number;
  message: string;
} {
  if (err instanceof AiServiceError) {
    return { status: err.status, message: err.message };
  }

  const status = extractErrorStatus(err);
  const msg = extractErrorText(err).toLowerCase();

  if (status === 401 || status === 403 || msg.includes("api key")) {
    return {
      status: 502,
      message: "Khóa GEMINI_API_KEY không hợp lệ hoặc không có quyền truy cập.",
    };
  }
  if (status === 429 || msg.includes("resource_exhausted") || msg.includes("quota")) {
    return {
      status: 429,
      message: "Hệ thống AI đang quá tải hoặc vượt hạn mức. Vui lòng thử lại sau ít phút.",
    };
  }
  if (status === 503 || msg.includes("overloaded") || msg.includes("unavailable")) {
    return {
      status: 503,
      message: "Dịch vụ AI tạm thời bận (503). Vui lòng thử lại sau giây lát.",
    };
  }
  if (status === 400) {
    return {
      status: 400,
      message: "Dữ liệu gửi lên AI chưa hợp lệ. Vui lòng kiểm tra lại nội dung hoặc ảnh.",
    };
  }
  return {
    status: 502,
    message: "Không thể kết nối dịch vụ AI lúc này. Vui lòng thử lại sau.",
  };
}

export async function runStructuredInteraction<T>(
  options: StructuredInteractionOptions,
): Promise<StructuredInteractionResult<T>> {
  const ai = getGeminiClient();
  const models = resolveModels(options.preferFastModel);
  let lastError: unknown = null;

  for (let mIdx = 0; mIdx < models.length; mIdx += 1) {
    const model = models[mIdx];

    for (let attempt = 0; attempt <= MAX_RETRIES_PER_MODEL; attempt += 1) {
      try {
        const generationConfig =
          options.maxOutputTokens || options.thinkingLevel
            ? {
                ...(options.maxOutputTokens
                  ? { max_output_tokens: options.maxOutputTokens }
                  : {}),
                ...(options.thinkingLevel
                  ? { thinking_level: options.thinkingLevel }
                  : {}),
              }
            : undefined;

        const interaction = await ai.interactions.create({
          model,
          input: options.input,
          system_instruction: options.systemInstruction,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: options.schema,
          },
          ...(generationConfig ? { generation_config: generationConfig } : {}),
          store: false,
        });

        const parsed = parseJsonResponse<T>(interaction.output_text);
        return { data: parsed, model };
      } catch (err) {
        lastError = err;

        if (isModelNotFoundError(err) && mIdx < models.length - 1) {
          console.warn(
            `[AI] Model ${model} unavailable, switching to fallback ${models[mIdx + 1]}.`,
          );
          break;
        }

        const retryable = isTransientError(err);
        if (!retryable) {
          if (err instanceof AiServiceError && mIdx < models.length - 1 && attempt === 0) {
            console.warn(
              `[AI] Model ${model} returned invalid JSON, retrying fallback ${models[mIdx + 1]}.`,
            );
            break;
          }
          const mapped = toVietnameseAiError(err);
          throw new AiServiceError(mapped.message, mapped.status);
        }

        if (attempt < MAX_RETRIES_PER_MODEL) {
          console.warn(
            `[AI] Transient error on ${model} (attempt ${attempt + 1}/${MAX_RETRIES_PER_MODEL + 1}), retrying in ${RETRY_DELAY_MS}ms.`,
          );
          await sleep(RETRY_DELAY_MS);
        } else if (mIdx < models.length - 1) {
          console.warn(
            `[AI] Exhausted retries on ${model}, switching to fallback ${models[mIdx + 1]}.`,
          );
        }
      }
    }
  }

  console.error("[AI] All Gemini attempts failed:", lastError);
  const mapped = toVietnameseAiError(lastError);
  throw new AiServiceError(mapped.message, mapped.status);
}

export interface LoadedImagePartResult {
  part: ImageContent;
  byteLength: number;
}

export function normalizeMimeType(
  rawMime: string | undefined,
  fallbackPath?: string,
): DetectedImageMime | null {
  if (rawMime !== undefined && rawMime.trim() !== "") {
    return normalizeDeclaredImageMime(rawMime);
  }

  if (fallbackPath) {
    const lower = fallbackPath.toLowerCase();
    if (lower.endsWith(".webp")) return "image/webp";
    if (lower.endsWith(".png")) return "image/png";
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
    if (lower.endsWith(".gif")) return "image/gif";
  }

  return null;
}

function estimateBase64Bytes(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

export async function loadImagePartWithMeta(
  input: EssayImageInput,
): Promise<LoadedImagePartResult> {
  // Prefer storagePath when provided to keep request payloads small on Vercel
  const storagePath = input.storagePath?.trim();
  if (storagePath) {
    if (!isSafeStoragePath(storagePath)) {
      throw new AiServiceError("Đường dẫn ảnh bài làm không hợp lệ.", 400);
    }

    if (input.mimeType !== undefined && input.mimeType.trim() !== "") {
      const declaredMime = normalizeMimeType(input.mimeType);
      if (!declaredMime) {
        throw new AiServiceError("Định dạng ảnh không được hỗ trợ.", 400);
      }
    }

    const admin = createAdminClient();
    const { data: blob, error } = await admin.storage
      .from("essay-submissions")
      .download(storagePath);

    if (error || !blob) {
      throw new AiServiceError(
        "Không thể tải ảnh bài làm từ kho lưu trữ.",
        404,
      );
    }

    if (blob.size <= 0 || blob.size > MAX_IMAGE_BYTES) {
      throw new AiServiceError(
        "Kích thước ảnh bài làm không hợp lệ hoặc vượt quá giới hạn 10 MB.",
        400,
      );
    }

    const arrayBuffer = await blob.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (buffer.byteLength <= 0 || buffer.byteLength > MAX_IMAGE_BYTES) {
      throw new AiServiceError(
        "Kích thước ảnh bài làm không hợp lệ hoặc vượt quá giới hạn 10 MB.",
        400,
      );
    }

    const sniffedMime = detectImageMimeFromBytes(buffer);
    if (!sniffedMime) {
      throw new AiServiceError(
        "Tệp ảnh bài làm không hợp lệ. Chỉ hỗ trợ PNG, JPG, WEBP hoặc GIF.",
        400,
      );
    }

    return {
      part: {
        type: "image",
        mime_type: sniffedMime,
        data: buffer.toString("base64"),
      },
      byteLength: buffer.byteLength,
    };
  }

  const rawBase64 = input.imageBase64?.trim();
  if (rawBase64) {
    let data = rawBase64;
    let detectedMime = input.mimeType;

    const dataUrlMatch = rawBase64.match(/^data:([^;]+);base64,([\s\S]+)$/);
    if (dataUrlMatch) {
      detectedMime = dataUrlMatch[1];
      data = dataUrlMatch[2];
    }

    let declaredMime: DetectedImageMime | null = null;
    if (detectedMime !== undefined && detectedMime.trim() !== "") {
      declaredMime = normalizeMimeType(detectedMime);
      if (!declaredMime) {
        throw new AiServiceError("Định dạng ảnh không được hỗ trợ.", 400);
      }
    }

    data = data.replace(/\s+/g, "");
    if (!data || !BASE64_PATTERN.test(data)) {
      throw new AiServiceError("Dữ liệu ảnh base64 không hợp lệ.", 400);
    }
    if (estimateBase64Bytes(data) > MAX_BASE64_IMAGE_BYTES) {
      throw new AiServiceError(
        "Kích thước ảnh base64 vượt quá giới hạn 3 MB. Vui lòng sử dụng storagePath.",
        400,
      );
    }

    const buffer = Buffer.from(data, "base64");
    if (buffer.byteLength <= 0 || buffer.byteLength > MAX_BASE64_IMAGE_BYTES) {
      throw new AiServiceError(
        "Kích thước ảnh base64 không hợp lệ hoặc vượt quá giới hạn 3 MB.",
        400,
      );
    }

    const sniffedMime = detectImageMimeFromBytes(buffer);
    if (!sniffedMime) {
      throw new AiServiceError(
        "Dữ liệu ảnh không hợp lệ. Chỉ hỗ trợ PNG, JPG, WEBP hoặc GIF.",
        400,
      );
    }

    if (declaredMime && declaredMime !== sniffedMime) {
      throw new AiServiceError(
        "Định dạng ảnh không khớp với nội dung thực tế.",
        400,
      );
    }

    return {
      part: {
        type: "image",
        mime_type: sniffedMime,
        data,
      },
      byteLength: buffer.byteLength,
    };
  }

  throw new AiServiceError(
    "Thiếu dữ liệu ảnh (imageBase64 hoặc storagePath).",
    400,
  );
}

export async function loadImagePart(
  input: EssayImageInput,
): Promise<ImageContent> {
  const { part } = await loadImagePartWithMeta(input);
  return part;
}
