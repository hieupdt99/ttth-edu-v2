import { NextRequest, NextResponse } from "next/server";
import { requireTeacher } from "@/lib/ai/auth";
import {
  runStructuredInteraction,
  toVietnameseAiError,
} from "@/lib/ai/gemini";
import {
  findLessonByCode,
  getKnttLessons,
  KNTT_CLASSIFICATION_RULES,
  validateId6,
} from "@/lib/curriculum/kntt";
import type { DifficultyLevel } from "@/types/database";

export const runtime = "nodejs";
export const maxDuration = 60;

const CHUNK_SIZE = 6;
const MAX_QUESTIONS = 100;

interface ClassifyInputQuestion {
  id: string;
  stem: string;
  options?: unknown;
  rawSolution?: string | null;
  partType?: string;
}

interface AiClassifyItem {
  id: string;
  topic_code: string;
  difficulty: string;
  reason: string;
}

interface AiClassifyPayload {
  results: AiClassifyItem[];
}

export interface ClassifyResultItem {
  id: string;
  topic_code: string | null;
  difficulty: DifficultyLevel | null;
  id6_code: string | null;
  reason: string;
  valid: boolean;
}

const CLASSIFY_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          topic_code: { type: "string" },
          difficulty: { type: "string", enum: ["B", "H", "V"] },
          reason: { type: "string" },
        },
        required: ["id", "topic_code", "difficulty", "reason"],
      },
    },
  },
  required: ["results"],
};

function buildClassifySystemInstruction(): string {
  const lessons = getKnttLessons();
  const lessonCatalog = lessons
    .map(
      (lesson) =>
        `[${lesson.code}] Lớp ${lesson.grade} | Chương ${lesson.chapterRoman}: ${lesson.chapterTitle} | Bài ${lesson.lessonNumber}: ${lesson.title} — ${lesson.scope}`,
    )
    .join("\n");

  return [
    "Bạn là chuyên gia phân loại đề thi Toán THPT theo chương trình GDPT 2018 (bộ sách Kết nối tri thức với cuộc sống - KNTT).",
    "Hãy phân loại MỖI câu hỏi được gửi vào đúng 1 mã bài học 5 ký tự (topic_code) trong danh sách 79 bài chuẩn bên dưới và 1 mức độ tư duy (difficulty: B, H hoặc V).",
    "",
    KNTT_CLASSIFICATION_RULES,
    "",
    "DANH SÁCH 79 MÃ BÀI HỌC CHUẨN (CHỈ ĐƯỢC CHỌN ĐÚNG 1 MÃ TRONG DANH SÁCH NÀY):",
    lessonCatalog,
    "",
    "YÊU CẦU ĐẦU RA:",
    "- Trả về đầy đủ mọi câu hỏi với đúng trường `id` đã cung cấp.",
    "- `topic_code`: chính xác 5 ký tự in hoa thuộc danh sách 79 bài trên (không kèm dấu ngoặc vuông, không kèm ký tự mức độ).",
    "- `difficulty`: chỉ nhận 1 trong 3 giá trị: `B` (Biết), `H` (Hiểu), `V` (Vận dụng).",
    "- `reason`: giải thích ngắn gọn 1 câu bằng tiếng Việt nêu rõ gốc kiến thức và lý do chọn mức độ.",
  ].join("\n");
}

function formatOptions(options: unknown): string {
  if (options == null) return "";
  if (typeof options === "string") return options.trim();
  try {
    return JSON.stringify(options);
  } catch {
    return "";
  }
}

function validateClassifyQuestion(raw: unknown): ClassifyInputQuestion | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const stem = typeof obj.stem === "string" ? obj.stem.trim() : "";
  if (!id || !stem) return null;

  return {
    id,
    stem,
    options: obj.options,
    rawSolution: typeof obj.rawSolution === "string" ? obj.rawSolution : null,
    partType: typeof obj.partType === "string" ? obj.partType : undefined,
  };
}

function normalizeAiClassification(
  questionId: string,
  aiItem: AiClassifyItem | undefined,
): ClassifyResultItem {
  if (!aiItem) {
    return {
      id: questionId,
      topic_code: null,
      difficulty: null,
      id6_code: null,
      reason: "AI không trả về kết quả cho câu hỏi này.",
      valid: false,
    };
  }

  const topicCode =
    typeof aiItem.topic_code === "string"
      ? aiItem.topic_code.trim().toUpperCase().replace(/^\[|\]$/g, "")
      : "";
  const difficultyRaw =
    typeof aiItem.difficulty === "string"
      ? aiItem.difficulty.trim().toUpperCase()
      : "";
  const reason =
    typeof aiItem.reason === "string" ? aiItem.reason.trim() : "";

  const isDifficulty =
    difficultyRaw === "B" || difficultyRaw === "H" || difficultyRaw === "V";
  const candidateId6 = `${topicCode}${difficultyRaw}`;
  const lesson = topicCode ? findLessonByCode(topicCode) : null;

  if (!isDifficulty || !lesson || !validateId6(candidateId6)) {
    return {
      id: questionId,
      topic_code: null,
      difficulty: null,
      id6_code: null,
      reason:
        reason || "AI trả về mã bài học hoặc mức độ không hợp lệ theo chuẩn 79 bài KNTT.",
      valid: false,
    };
  }

  return {
    id: questionId,
    topic_code: lesson.code,
    difficulty: difficultyRaw,
    id6_code: candidateId6,
    reason,
    valid: true,
  };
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

  const rawQuestions =
    body && typeof body === "object"
      ? (body as { questions?: unknown }).questions
      : undefined;

  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    return NextResponse.json(
      { error: "Vui lòng cung cấp danh sách câu hỏi cần phân loại." },
      { status: 400 },
    );
  }

  if (rawQuestions.length > MAX_QUESTIONS) {
    return NextResponse.json(
      { error: `Mỗi lượt chỉ hỗ trợ phân loại tối đa ${MAX_QUESTIONS} câu hỏi.` },
      { status: 400 },
    );
  }

  const questions: ClassifyInputQuestion[] = [];
  for (const item of rawQuestions) {
    const validated = validateClassifyQuestion(item);
    if (!validated) {
      return NextResponse.json(
        { error: "Mỗi câu hỏi cần có `id` và nội dung `stem` hợp lệ." },
        { status: 400 },
      );
    }
    questions.push(validated);
  }

  try {
    const systemInstruction = buildClassifySystemInstruction();
    const resultMap = new Map<string, ClassifyResultItem>();

    for (let i = 0; i < questions.length; i += CHUNK_SIZE) {
      const chunk = questions.slice(i, i + CHUNK_SIZE);
      const formattedChunk = chunk
        .map((q, idx) => {
          const lines = [
            `--- Câu ${idx + 1} (id: ${q.id}) ---`,
            q.partType ? `Dạng câu hỏi: ${q.partType}` : "",
            `Đề bài: ${q.stem}`,
          ];
          const optionsText = formatOptions(q.options);
          if (optionsText) lines.push(`Phương án: ${optionsText}`);
          if (q.rawSolution?.trim()) {
            lines.push(`Lời giải tham khảo: ${q.rawSolution.trim()}`);
          }
          return lines.filter(Boolean).join("\n");
        })
        .join("\n\n");

      const { data } = await runStructuredInteraction<AiClassifyPayload>({
        systemInstruction,
        input: `Hãy phân loại ${chunk.length} câu hỏi sau đây:\n\n${formattedChunk}`,
        schema: CLASSIFY_RESPONSE_SCHEMA,
        thinkingLevel: "low",
      });

      const returnedItems = Array.isArray(data?.results) ? data.results : [];
      const returnedById = new Map<string, AiClassifyItem>();
      for (const item of returnedItems) {
        if (item && typeof item.id === "string") {
          returnedById.set(item.id.trim(), item);
        }
      }

      for (const q of chunk) {
        const normalized = normalizeAiClassification(
          q.id,
          returnedById.get(q.id),
        );
        resultMap.set(q.id, normalized);
      }
    }

    const results: ClassifyResultItem[] = questions.map(
      (q) =>
        resultMap.get(q.id) ?? {
          id: q.id,
          topic_code: null,
          difficulty: null,
          id6_code: null,
          reason: "Không thể phân loại câu hỏi này.",
          valid: false,
        },
    );

    return NextResponse.json({ results });
  } catch (err) {
    const { status, message } = toVietnameseAiError(err);
    return NextResponse.json({ error: message }, { status });
  }
}
