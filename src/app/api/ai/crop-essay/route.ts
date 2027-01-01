import { NextRequest, NextResponse } from "next/server";
import { requireTeacher } from "@/lib/ai/auth";
import {
  loadImagePart,
  runStructuredInteraction,
  toVietnameseAiError,
} from "@/lib/ai/gemini";
import {
  readJsonBodyWithLimit,
  verifyEssayStoragePathsExist,
} from "@/lib/ai/validation";

export const runtime = "nodejs";
export const maxDuration = 60;

const MIN_BOX_SPAN = 10;
const MAX_BODY_BYTES = 4 * 1024 * 1024; // 4 MB
const MAX_QUESTION_LABELS = 20;
const MAX_LABEL_LENGTH = 100;

interface AiCropBox {
  label: string;
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
  confidence?: number;
}

interface AiCropPayload {
  boxes: AiCropBox[];
}

export interface NormalizedCropBox {
  label: string;
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
  confidence?: number;
}

const CROP_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    boxes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          ymin: { type: "number" },
          xmin: { type: "number" },
          ymax: { type: "number" },
          xmax: { type: "number" },
          confidence: { type: "number" },
        },
        required: ["label", "ymin", "xmin", "ymax", "xmax"],
      },
    },
  },
  required: ["boxes"],
};

const CROP_SYSTEM_INSTRUCTION = [
  "Bạn là công cụ định vị vùng bài làm tự luận viết tay trên ảnh chụp giấy thi Toán.",
  "Hãy trả về các khung chữ nhật (bounding box) bao trọn phần chữ viết tay và hình vẽ của từng bài làm (có thêm một khoảng lề an toàn nhỏ để không cắt mất nét chữ hay dấu trừ/mũ/căn).",
  "Quy ước tọa độ chuẩn hóa: số nguyên trong khoảng [0, 1000] với (0,0) là góc trên-trái và (1000,1000) là góc dưới-phải của ảnh.",
  "Luôn đảm bảo ymin < ymax và xmin < xmax. Loại bỏ phần bàn, bóng tay, mép vở trống thừa.",
].join("\n");

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function normalizeBox(raw: unknown, fallbackLabel: string): NormalizedCropBox | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  const rawYmin = Number(obj.ymin);
  const rawXmin = Number(obj.xmin);
  const rawYmax = Number(obj.ymax);
  const rawXmax = Number(obj.xmax);

  if (
    !Number.isFinite(rawYmin) ||
    !Number.isFinite(rawXmin) ||
    !Number.isFinite(rawYmax) ||
    !Number.isFinite(rawXmax)
  ) {
    return null;
  }

  let ymin = clampInt(rawYmin, 0, 1000);
  let ymax = clampInt(rawYmax, 0, 1000);
  let xmin = clampInt(rawXmin, 0, 1000);
  let xmax = clampInt(rawXmax, 0, 1000);

  if (ymin > ymax) [ymin, ymax] = [ymax, ymin];
  if (xmin > xmax) [xmin, xmax] = [xmax, xmin];

  if (ymax - ymin < MIN_BOX_SPAN || xmax - xmin < MIN_BOX_SPAN) {
    return null;
  }

  const label =
    typeof obj.label === "string" && obj.label.trim()
      ? obj.label.trim()
      : fallbackLabel;

  const box: NormalizedCropBox = { label, ymin, xmin, ymax, xmax };
  const conf = Number(obj.confidence);
  if (Number.isFinite(conf)) {
    box.confidence = Math.round(Math.min(1, Math.max(0, conf)) * 100) / 100;
  }

  return box;
}

export async function POST(req: NextRequest) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const bodyResult = await readJsonBodyWithLimit(
    req,
    MAX_BODY_BYTES,
    "Dung lượng dữ liệu cắt ảnh vượt quá giới hạn 4 MB.",
  );
  if (!bodyResult.ok) return bodyResult.response;
  const body = bodyResult.data;

  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu không hợp lệ." },
      { status: 400 },
    );
  }

  const payload = body as {
    imageBase64?: unknown;
    mimeType?: unknown;
    storagePath?: unknown;
    questionLabels?: unknown;
  };

  if (
    payload.questionLabels !== undefined &&
    !Array.isArray(payload.questionLabels)
  ) {
    return NextResponse.json(
      { error: "Danh sách nhãn `questionLabels` không hợp lệ." },
      { status: 400 },
    );
  }

  if (
    Array.isArray(payload.questionLabels) &&
    payload.questionLabels.length > MAX_QUESTION_LABELS
  ) {
    return NextResponse.json(
      {
        error: `Chỉ hỗ trợ tối đa ${MAX_QUESTION_LABELS} nhãn câu hỏi.`,
      },
      { status: 400 },
    );
  }

  const questionLabels: string[] = [];
  if (Array.isArray(payload.questionLabels)) {
    for (const item of payload.questionLabels) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (!trimmed) continue;
      if (trimmed.length > MAX_LABEL_LENGTH) {
        return NextResponse.json(
          {
            error: `Mỗi nhãn câu hỏi tối đa ${MAX_LABEL_LENGTH} ký tự.`,
          },
          { status: 400 },
        );
      }
      questionLabels.push(trimmed);
    }
  }

  const storagePath =
    typeof payload.storagePath === "string"
      ? payload.storagePath.trim()
      : undefined;

  if (storagePath) {
    const verifyRes = await verifyEssayStoragePathsExist([storagePath]);
    if (!verifyRes.ok) {
      return NextResponse.json(
        { error: verifyRes.error },
        { status: verifyRes.status },
      );
    }
  }

  try {
    const imagePart = await loadImagePart({
      imageBase64:
        typeof payload.imageBase64 === "string"
          ? payload.imageBase64
          : undefined,
      mimeType:
        typeof payload.mimeType === "string" ? payload.mimeType : undefined,
      storagePath,
    });

    const promptText =
      questionLabels.length > 0
        ? `Xác định vùng bài làm tự luận tương ứng với các nhãn sau: ${questionLabels.join(", ")}. Nếu cả ảnh chỉ có một bài làm thì trả về 1 bounding box bao gọn phần chữ viết tay chính.`
        : "Xác định và cắt gọn vùng chữ viết tay bài làm tự luận trong ảnh này. Nếu có nhiều câu tách biệt, trả về từng bounding box theo thứ tự từ trên xuống dưới (nhãn gợi ý: \"Bài làm\", \"Câu 1\", \"Câu 2\", ...).";

    const { data } = await runStructuredInteraction<AiCropPayload>({
      systemInstruction: CROP_SYSTEM_INSTRUCTION,
      input: [imagePart, { type: "text", text: promptText }],
      schema: CROP_RESPONSE_SCHEMA,
    });

    const rawBoxes = Array.isArray(data?.boxes) ? data.boxes : [];
    const boxes: NormalizedCropBox[] = [];
    for (let i = 0; i < rawBoxes.length; i += 1) {
      const normalized = normalizeBox(
        rawBoxes[i],
        questionLabels[i] ?? `Vùng ${i + 1}`,
      );
      if (normalized) boxes.push(normalized);
    }

    return NextResponse.json({ boxes });
  } catch (err) {
    const { status, message } = toVietnameseAiError(err);
    return NextResponse.json({ error: message }, { status });
  }
}
