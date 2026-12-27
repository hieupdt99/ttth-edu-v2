import { NextRequest, NextResponse } from "next/server";
import { requireTeacher } from "@/lib/ai/auth";
import {
  type EssayImageInput,
  loadImagePart,
  runStructuredInteraction,
  toVietnameseAiError,
} from "@/lib/ai/gemini";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_IMAGES = 10;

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

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu không đúng định dạng JSON." },
      { status: 400 },
    );
  }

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

  const maxPoints = Number(payload.maxPoints);
  if (!Number.isFinite(maxPoints) || maxPoints <= 0) {
    return NextResponse.json(
      { error: "Điểm tối đa `maxPoints` phải là số dương hợp lệ." },
      { status: 400 },
    );
  }

  const rawSolution =
    typeof payload.rawSolution === "string" ? payload.rawSolution.trim() : "";
  const solutionSteps = Array.isArray(payload.solutionSteps)
    ? payload.solutionSteps
        .filter((s): s is string => typeof s === "string")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const imageInputs: EssayImageInput[] = [];
  for (const item of payload.images) {
    if (!item || typeof item !== "object") {
      return NextResponse.json(
        { error: "Danh sách ảnh bài làm không hợp lệ." },
        { status: 400 },
      );
    }
    const imgObj = item as Record<string, unknown>;
    imageInputs.push({
      imageBase64:
        typeof imgObj.imageBase64 === "string" ? imgObj.imageBase64 : undefined,
      mimeType:
        typeof imgObj.mimeType === "string" ? imgObj.mimeType : undefined,
      storagePath:
        typeof imgObj.storagePath === "string" ? imgObj.storagePath : undefined,
    });
  }

  try {
    const imageParts = await Promise.all(
      imageInputs.map((input) => loadImagePart(input)),
    );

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
        ? data.feedback.trim()
        : "Đã tạo gợi ý chấm nháp, vui lòng giáo viên kiểm tra lại trực tiếp trên bài làm.";
    const stepNotes = Array.isArray(data?.stepNotes)
      ? data.stepNotes
          .filter((n): n is string => typeof n === "string")
          .map((n) => n.trim())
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
