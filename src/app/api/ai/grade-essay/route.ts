import { NextRequest, NextResponse } from "next/server";
import { requireTeacher } from "@/lib/ai/auth";
import {
  formatSolutionStepText,
  normalizeSolutionSteps,
} from "@/lib/latex/steps";
import {
  LATEX_JSON_ESCAPE_RULE,
  type EssayImageInput,
  type GeminiInputPart,
  loadImagePartWithMeta,
  runStructuredInteraction,
  toVietnameseAiError,
} from "@/lib/ai/gemini";
import {
  readJsonBodyWithLimit,
  verifyEssayStoragePathsExist,
} from "@/lib/ai/validation";
import { repairLatexJsonEscapes } from "@/lib/latex/repair";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_BODY_BYTES = 4 * 1024 * 1024; // 4 MB
const MAX_IMAGES = 10;
const MAX_TOTAL_BASE64_BYTES = 3 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB total across all images per request
const MAX_STEM_LENGTH = 10_000;
const MAX_SOLUTION_LENGTH = 20_000;
const MAX_SOLUTION_STEPS = 20;
const MAX_TOTAL_STEPS_LENGTH = 20_000;
const MAX_POINTS = 100;

interface AiGradeDraftPayload {
  suggestedScore: number;
  feedback: string;
  stepNotes: string[];
}

const GRADE_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    suggestedScore: { type: "number" },
    feedback: { type: "string" },
    stepNotes: {
      type: "array",
      items: { type: "string" },
    },
  },
  required: ["suggestedScore", "feedback", "stepNotes"],
};

const GRADE_SYSTEM_INSTRUCTION = [
  "Bạn là trợ lý chấm nháp bài tự luận Toán THPT hỗ trợ giáo viên.",
  "Lưu ý quan trọng: Điểm bạn trả về CHỈ LÀ GỢI Ý NHÁP để giáo viên tham khảo và duyệt lại.",
  "Hãy đối chiếu cẩn thận từng dòng chữ viết tay trong ảnh bài làm của học sinh với đề bài, đáp án và biểu điểm/các bước hướng dẫn chấm.",
  "YÊU CẦU:",
  "- `suggestedScore`: số điểm đề xuất trong khoảng [0, maxPoints] (làm tròn tối đa 2 chữ số thập phân, ưu tiên bội số 0.25 nếu phù hợp).",
  "- `feedback`: nhận xét ngắn gọn, khách quan bằng tiếng Việt (chỉ rõ điểm làm đúng, lỗi sai tính toán/lập luận nếu có, hoặc ghi rõ nếu ảnh mờ khó đọc).",
  "- `stepNotes`: mảng ghi chú từng bước/ý chấm cụ thể (ví dụ: `Ý 1 (đúng): Thiết lập đúng phương trình`, `Ý 2 (sai dấu): Tính sai nghiệm ở dòng 3`). Giữ nguyên công thức LaTeX khi cần.",
  `- ${LATEX_JSON_ESCAPE_RULE}`,
].join("\n");

function clampScore(value: unknown, maxPoints: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const clamped = Math.min(maxPoints, Math.max(0, num));
  return Math.round(clamped * 100) / 100;
}

export async function POST(req: NextRequest) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const bodyResult = await readJsonBodyWithLimit(
    req,
    MAX_BODY_BYTES,
    "Dung lượng dữ liệu chấm nháp vượt quá giới hạn 4 MB.",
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
    images?: unknown;
    questionStem?: unknown;
    maxPoints?: unknown;
    rawSolution?: unknown;
    solutionSteps?: unknown;
  };

  if (!Array.isArray(payload.images) || payload.images.length === 0) {
    return NextResponse.json(
      { error: "Cần ít nhất 1 ảnh bài làm tự luận để gợi ý chấm nháp." },
      { status: 400 },
    );
  }

  if (payload.images.length > MAX_IMAGES) {
    return NextResponse.json(
      { error: `Chỉ hỗ trợ tối đa ${MAX_IMAGES} ảnh cho mỗi câu tự luận.` },
      { status: 400 },
    );
  }

  const questionStem =
    typeof payload.questionStem === "string"
      ? payload.questionStem.trim()
      : "";
  if (!questionStem) {
    return NextResponse.json(
      { error: "Thiếu nội dung đề bài `questionStem`." },
      { status: 400 },
    );
  }
  if (questionStem.length > MAX_STEM_LENGTH) {
    return NextResponse.json(
      {
        error: `Nội dung đề bài vượt quá giới hạn ${MAX_STEM_LENGTH} ký tự.`,
      },
      { status: 400 },
    );
  }

  const maxPoints = Number(payload.maxPoints);
  if (!Number.isFinite(maxPoints) || maxPoints <= 0 || maxPoints > MAX_POINTS) {
    return NextResponse.json(
      {
        error: `Điểm tối đa \`maxPoints\` phải là số dương hợp lệ (<= ${MAX_POINTS}).`,
      },
      { status: 400 },
    );
  }

  const rawSolution =
    typeof payload.rawSolution === "string" ? payload.rawSolution.trim() : "";
  if (rawSolution.length > MAX_SOLUTION_LENGTH) {
    return NextResponse.json(
      {
        error: `Lời giải tham khảo vượt quá giới hạn ${MAX_SOLUTION_LENGTH} ký tự.`,
      },
      { status: 400 },
    );
  }

  if (
    Array.isArray(payload.solutionSteps) &&
    payload.solutionSteps.length > MAX_SOLUTION_STEPS
  ) {
    return NextResponse.json(
      {
        error: `Hướng dẫn chấm tối đa ${MAX_SOLUTION_STEPS} bước.`,
      },
      { status: 400 },
    );
  }

  const solutionSteps = normalizeSolutionSteps(payload.solutionSteps).map(
    formatSolutionStepText,
  );
  if (solutionSteps.length > MAX_SOLUTION_STEPS) {
    return NextResponse.json(
      {
        error: `Hướng dẫn chấm tối đa ${MAX_SOLUTION_STEPS} bước.`,
      },
      { status: 400 },
    );
  }
  const totalStepsLength = solutionSteps.reduce(
    (sum, step) => sum + step.length,
    0,
  );
  if (totalStepsLength > MAX_TOTAL_STEPS_LENGTH) {
    return NextResponse.json(
      {
        error: `Tổng độ dài các bước hướng dẫn chấm vượt quá giới hạn ${MAX_TOTAL_STEPS_LENGTH} ký tự.`,
      },
      { status: 400 },
    );
  }

  const imageInputs: EssayImageInput[] = [];
  const storagePathsToVerify: string[] = [];
  let totalBase64Bytes = 0;

  for (const item of payload.images) {
    if (!item || typeof item !== "object") {
      return NextResponse.json(
        { error: "Danh sách ảnh bài làm không hợp lệ." },
        { status: 400 },
      );
    }
    const imgObj = item as Record<string, unknown>;
    const storagePath =
      typeof imgObj.storagePath === "string"
        ? imgObj.storagePath.trim()
        : undefined;
    const imageBase64 =
      typeof imgObj.imageBase64 === "string" ? imgObj.imageBase64 : undefined;

    if (storagePath) {
      storagePathsToVerify.push(storagePath);
    } else if (imageBase64?.trim()) {
      const stripped = imageBase64
        .trim()
        .replace(/^data:[^;]+;base64,/, "")
        .replace(/\s+/g, "");
      totalBase64Bytes += Math.floor((stripped.length * 3) / 4);
      if (totalBase64Bytes > MAX_TOTAL_BASE64_BYTES) {
        return NextResponse.json(
          {
            error:
              "Tổng dung lượng ảnh base64 vượt quá giới hạn 3 MB. Vui lòng gửi storagePath thay vì base64.",
          },
          { status: 400 },
        );
      }
    }

    imageInputs.push({
      imageBase64,
      mimeType:
        typeof imgObj.mimeType === "string" ? imgObj.mimeType : undefined,
      storagePath,
    });
  }

  if (storagePathsToVerify.length > 0) {
    const verifyRes = await verifyEssayStoragePathsExist(storagePathsToVerify);
    if (!verifyRes.ok) {
      return NextResponse.json(
        { error: verifyRes.error },
        { status: verifyRes.status },
      );
    }
    let declaredStorageBytes = 0;
    for (const path of storagePathsToVerify) {
      declaredStorageBytes += verifyRes.declaredBytesByPath.get(path) ?? 0;
    }
    if (declaredStorageBytes + totalBase64Bytes > MAX_TOTAL_IMAGE_BYTES) {
      return NextResponse.json(
        {
          error:
            "Tổng dung lượng ảnh bài làm vượt quá giới hạn 15 MB cho mỗi lượt chấm nháp.",
        },
        { status: 400 },
      );
    }
  }

  try {
    // Load sequentially so we enforce the 15 MB cumulative memory cap before downloading more files
    const imageParts: GeminiInputPart[] = [];
    let totalLoadedBytes = 0;
    for (const input of imageInputs) {
      const loaded = await loadImagePartWithMeta(input);
      totalLoadedBytes += loaded.byteLength;
      if (totalLoadedBytes > MAX_TOTAL_IMAGE_BYTES) {
        return NextResponse.json(
          {
            error:
              "Tổng dung lượng ảnh bài làm vượt quá giới hạn 15 MB cho mỗi lượt chấm nháp.",
          },
          { status: 400 },
        );
      }
      imageParts.push(loaded.part);
    }

    const rubricParts = [
      `ĐỀ BÀI (Điểm tối đa: ${maxPoints}):\n${questionStem}`,
      solutionSteps.length > 0
        ? `CÁC BƯỚC HƯỚNG DẪN CHẤM:\n${solutionSteps.map((s, i) => `${i + 1}. ${s}`).join("\n")}`
        : "",
      rawSolution ? `LỜI GIẢI THAM KHẢO:\n${rawSolution}` : "",
      `Hãy đọc toàn bộ ${imageParts.length} ảnh bài làm tự luận đính kèm theo thứ tự và đề xuất chấm nháp (thang điểm 0 đến ${maxPoints}).`,
    ].filter(Boolean);

    // Strictly read-only draft suggestion: NEVER write to exam_submissions.
    const { data, model } = await runStructuredInteraction<AiGradeDraftPayload>(
      {
        systemInstruction: GRADE_SYSTEM_INSTRUCTION,
        input: [
          ...imageParts,
          { type: "text", text: rubricParts.join("\n\n") },
        ],
        schema: GRADE_RESPONSE_SCHEMA,
        thinkingLevel: "low",
      },
    );

    const suggestedScore = clampScore(data?.suggestedScore, maxPoints);
    const feedback =
      typeof data?.feedback === "string" && data.feedback.trim()
        ? repairLatexJsonEscapes(data.feedback.trim())
        : "Đã tạo gợi ý chấm nháp, vui lòng giáo viên kiểm tra lại trực tiếp trên bài làm.";
    const stepNotes = Array.isArray(data?.stepNotes)
      ? data.stepNotes
          .filter((n): n is string => typeof n === "string")
          .map((n) => repairLatexJsonEscapes(n.trim()))
          .filter(Boolean)
      : [];

    return NextResponse.json({
      draft: {
        suggestedScore,
        feedback,
        stepNotes,
        model,
        generatedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    const { status, message } = toVietnameseAiError(err);
    return NextResponse.json({ error: message }, { status });
  }
}
