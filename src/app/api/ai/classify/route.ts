import { NextRequest, NextResponse } from "next/server";
import { requireTeacher } from "@/lib/ai/auth";
import {
  LATEX_JSON_ESCAPE_RULE,
  runStructuredInteraction,
  toVietnameseAiError,
} from "@/lib/ai/gemini";
import { readJsonBodyWithLimit } from "@/lib/ai/validation";
import { repairLatexJsonEscapes } from "@/lib/latex/repair";
import {
  findLessonByCode,
  getKnttLessons,
  KNTT_CLASSIFICATION_RULES,
  validateId6,
} from "@/lib/curriculum/kntt";
import type {
  DifficultyLevel,
  McqOptions,
  QuestionPartType,
  TrueFalseOption,
} from "@/types/database";

export const runtime = "nodejs";
export const maxDuration = 60;

const CHUNK_SIZE = 6;
const MAX_QUESTIONS = 20;
const MAX_BODY_BYTES = 512 * 1024; // 512 KB
const MAX_ID_LENGTH = 100;
const MAX_PART_TYPE_LENGTH = 32;
const MAX_STEM_LENGTH = 10_000;
const MAX_OPTIONS_LENGTH = 8_000;
const MAX_CORRECT_ANSWER_LENGTH = 2_000;
const MAX_SOLUTION_LENGTH = 20_000;

interface ClassifyInputQuestion {
  id: string;
  stem: string;
  options?: unknown;
  correctAnswer?: string | null;
  maxPoints?: number | null;
  rawSolution?: string | null;
  partType?: QuestionPartType | string;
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
  raw_ai_code?: string | null;
  reason: string;
  warning?: string | null;
  valid: boolean;
}

function buildClassifyResponseSchema(): Record<string, unknown> {
  const validCodes = getKnttLessons().map((l) => l.code);
  return {
    type: "object",
    properties: {
      results: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            topic_code: { type: "string", enum: validCodes },
            difficulty: { type: "string", enum: ["B", "H", "V"] },
            reason: { type: "string" },
          },
          required: ["id", "topic_code", "difficulty", "reason"],
        },
      },
    },
    required: ["results"],
  };
}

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
    "Hãy phân loại ĐẦY ĐỦ MỖI câu hỏi được gửi (BẮT BUỘC bao gồm TẤT CẢ 4 dạng: `mcq`, `true_false`, `short_answer`, `essay` — tuyệt đối KHÔNG bỏ sót câu `true_false` hay `short_answer`) vào đúng 1 mã bài học 5 ký tự (`topic_code`) trong danh sách 79 bài chuẩn bên dưới và 1 mức độ tư duy (`difficulty`: B, H hoặc V).",
    "",
    "HƯỚNG DẪN ĐỌC NGỮ CẢNH THEO TỪNG DẠNG CÂU:",
    "- `mcq` (Phần I - Trắc nghiệm 4 PA): đọc kỹ đề bài + 4 phương án A, B, C, D + đáp án đúng + lời giải gốc.",
    "- `true_false` (Phần II - Đúng/Sai 4 mệnh đề): đọc tổng thể đề dẫn + ĐỦ cả 4 mệnh đề a), b), c), d) + lời giải gốc để xác định đúng bài học gốc kiến thức chính và mức độ chung của câu hỏi.",
    "- `short_answer` (Phần III - Trả lời ngắn): đọc kỹ đề bài + đáp số chuẩn + lời giải gốc.",
    "- `essay` (Phần IV - Tự luận): đọc kỹ đề bài + biểu điểm/đáp án + lời giải gốc.",
    "",
    KNTT_CLASSIFICATION_RULES,
    "",
    "DANH SÁCH 79 MÃ BÀI HỌC CHUẨN (CHỈ ĐƯỢC CHỌN ĐÚNG 1 MÃ TRONG DANH SÁCH NÀY):",
    lessonCatalog,
    "",
    "YÊU CẦU ĐẦU RA:",
    "- Trả về đúng số lượng câu đã gửi và giữ chính xác trường `id` ngắn (`Q1`, `Q2`, ...) đã cung cấp.",
    "- `topic_code`: chính xác 5 ký tự in hoa thuộc danh sách 79 bài trên (không kèm dấu ngoặc vuông, không kèm ký tự mức độ).",
    "- `difficulty`: chỉ nhận 1 trong 3 giá trị: `B` (Biết), `H` (Hiểu), `V` (Vận dụng).",
    "- `reason`: giải thích ngắn gọn 1 câu bằng tiếng Việt nêu rõ gốc kiến thức và lý do chọn mức độ.",
    `- ${LATEX_JSON_ESCAPE_RULE}`,
  ].join("\n");
}

function hasAnyOptionContent(options: unknown): boolean {
  if (options == null) return false;
  if (typeof options === "string") return options.trim().length > 0;
  if (Array.isArray(options)) {
    return options.some(
      (item) =>
        item &&
        typeof item === "object" &&
        typeof (item as { text?: unknown }).text === "string" &&
        (item as { text: string }).text.trim().length > 0,
    );
  }
  if (typeof options === "object") {
    return Object.values(options as Record<string, unknown>).some(
      (val) => typeof val === "string" && val.trim().length > 0,
    );
  }
  return false;
}

function formatPartLabel(partType: string | undefined): string {
  switch (partType) {
    case "mcq":
      return "Phần I - Trắc nghiệm 4 phương án (mcq)";
    case "true_false":
      return "Phần II - Trắc nghiệm Đúng/Sai 4 mệnh đề (true_false)";
    case "short_answer":
      return "Phần III - Trả lời ngắn (short_answer)";
    case "essay":
      return "Phần IV - Tự luận (essay)";
    default:
      return partType ? `Dạng câu hỏi: ${partType}` : "Không rõ dạng câu hỏi";
  }
}

function formatOptionsForPrompt(
  options: unknown,
  partType: string | undefined,
): string[] {
  if (options == null) return [];
  if (typeof options === "string") {
    return options.trim() ? [`Phương án: ${options.trim()}`] : [];
  }

  // true_false: array of { id, text, answer }
  if (Array.isArray(options)) {
    const tfLines: string[] = [];
    const labels = ["a", "b", "c", "d"];
    options.forEach((item, idx) => {
      if (!item || typeof item !== "object") return;
      const obj = item as Partial<TrueFalseOption>;
      const id =
        typeof obj.id === "string" && obj.id.trim()
          ? obj.id.trim().toLowerCase()
          : labels[idx] ?? String(idx + 1);
      const text = typeof obj.text === "string" ? obj.text.trim() : "";
      const truthTag =
        typeof obj.answer === "boolean"
          ? obj.answer
            ? "[Đúng] "
            : "[Sai] "
          : "";
      if (text || truthTag) {
        tfLines.push(`  ${id}) ${truthTag}${text}`);
      }
    });
    if (tfLines.length > 0) {
      return ["4 mệnh đề Đúng/Sai:", ...tfLines];
    }
    return [];
  }

  // mcq: { A, B, C, D }
  if (typeof options === "object") {
    const obj = options as Partial<McqOptions>;
    const mcqLines: string[] = [];
    for (const key of ["A", "B", "C", "D"] as const) {
      const val = typeof obj[key] === "string" ? obj[key]!.trim() : "";
      if (val) {
        mcqLines.push(`  ${key}. ${val}`);
      }
    }
    if (mcqLines.length > 0) {
      return [
        partType === "mcq" ? "4 phương án lựa chọn:" : "Phương án:",
        ...mcqLines,
      ];
    }
  }

  return [];
}

function formatQuestionForClassifyPrompt(
  q: ClassifyInputQuestion,
  shortId: string,
  idx: number,
): string {
  const lines: string[] = [
    `--- Câu ${idx + 1} (id: ${shortId}) ---`,
    `Loại câu hỏi: ${formatPartLabel(q.partType)}`,
    `Đề bài: ${q.stem.trim() || "(Đề bài có thể nằm trong hình minh họa)"}`,
  ];

  const optionLines = formatOptionsForPrompt(q.options, q.partType);
  if (optionLines.length > 0) {
    lines.push(...optionLines);
  }

  if (q.partType === "mcq" && q.correctAnswer?.trim()) {
    lines.push(`Đáp án đúng: ${q.correctAnswer.trim().toUpperCase()}`);
  } else if (q.partType === "short_answer" && q.correctAnswer?.trim()) {
    lines.push(`Đáp số chuẩn: ${q.correctAnswer.trim()}`);
  } else if (q.partType === "essay") {
    if (typeof q.maxPoints === "number" && Number.isFinite(q.maxPoints)) {
      lines.push(`Biểu điểm tối đa: ${q.maxPoints} điểm`);
    }
    if (q.correctAnswer?.trim()) {
      lines.push(`Đáp án / Biểu điểm: ${q.correctAnswer.trim()}`);
    }
  } else if (q.correctAnswer?.trim()) {
    lines.push(`Đáp án tham khảo: ${q.correctAnswer.trim()}`);
  }

  if (q.rawSolution?.trim()) {
    lines.push(`Lời giải gốc:\n${q.rawSolution.trim()}`);
  }

  return lines.join("\n");
}

function measureOptionsLength(options: unknown): number {
  if (options == null) return 0;
  if (typeof options === "string") return options.length;
  try {
    return JSON.stringify(options).length;
  } catch {
    return MAX_OPTIONS_LENGTH + 1;
  }
}

function validateClassifyQuestion(
  raw: unknown,
): { ok: true; value: ClassifyInputQuestion } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return {
      ok: false,
      error: "Mỗi câu hỏi cần có `id` và nội dung đề/phương án/lời giải hợp lệ.",
    };
  }
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const stem = typeof obj.stem === "string" ? obj.stem.trim() : "";
  const rawSolution =
    typeof obj.rawSolution === "string" ? obj.rawSolution.trim() : "";
  const correctAnswer =
    typeof obj.correctAnswer === "string" ? obj.correctAnswer : null;
  const partType =
    typeof obj.partType === "string" ? obj.partType.trim() : undefined;
  const options = obj.options;

  if (!id || (!stem && !rawSolution && !hasAnyOptionContent(options))) {
    return {
      ok: false,
      error: "Mỗi câu hỏi cần có `id` và nội dung đề/phương án/lời giải hợp lệ.",
    };
  }

  if (id.length > MAX_ID_LENGTH) {
    return {
      ok: false,
      error: `Mã câu hỏi \`id\` vượt quá giới hạn ${MAX_ID_LENGTH} ký tự.`,
    };
  }
  if (partType && partType.length > MAX_PART_TYPE_LENGTH) {
    return {
      ok: false,
      error: `Trường \`partType\` vượt quá giới hạn ${MAX_PART_TYPE_LENGTH} ký tự.`,
    };
  }
  if (stem.length > MAX_STEM_LENGTH) {
    return {
      ok: false,
      error: `Nội dung đề bài vượt quá giới hạn ${MAX_STEM_LENGTH} ký tự mỗi câu.`,
    };
  }
  if (measureOptionsLength(options) > MAX_OPTIONS_LENGTH) {
    return {
      ok: false,
      error: `Nội dung phương án vượt quá giới hạn ${MAX_OPTIONS_LENGTH} ký tự mỗi câu.`,
    };
  }
  if (correctAnswer && correctAnswer.length > MAX_CORRECT_ANSWER_LENGTH) {
    return {
      ok: false,
      error: `Đáp án chuẩn vượt quá giới hạn ${MAX_CORRECT_ANSWER_LENGTH} ký tự mỗi câu.`,
    };
  }
  if (rawSolution.length > MAX_SOLUTION_LENGTH) {
    return {
      ok: false,
      error: `Lời giải gốc vượt quá giới hạn ${MAX_SOLUTION_LENGTH} ký tự mỗi câu.`,
    };
  }

  const maxPointsRaw =
    typeof obj.maxPoints === "number"
      ? obj.maxPoints
      : typeof obj.maxPoints === "string" && obj.maxPoints.trim()
        ? Number(obj.maxPoints)
        : null;

  return {
    ok: true,
    value: {
      id,
      stem,
      options,
      correctAnswer,
      maxPoints:
        maxPointsRaw !== null && Number.isFinite(maxPointsRaw)
          ? maxPointsRaw
          : null,
      rawSolution: rawSolution || null,
      partType,
    },
  };
}

function matchReturnedItemsByShortId(
  chunk: ClassifyInputQuestion[],
  shortIds: string[],
  returnedItems: AiClassifyItem[],
): Map<string, AiClassifyItem> {
  const matched = new Map<string, AiClassifyItem>();
  const shortToOriginal = new Map<string, string>();
  shortIds.forEach((sid, idx) => {
    shortToOriginal.set(sid.toUpperCase(), chunk[idx].id);
    shortToOriginal.set(String(idx + 1), chunk[idx].id);
    shortToOriginal.set(`CÂU ${idx + 1}`, chunk[idx].id);
    shortToOriginal.set(`CAU ${idx + 1}`, chunk[idx].id);
    shortToOriginal.set(chunk[idx].id.toUpperCase(), chunk[idx].id);
  });

  for (const item of returnedItems) {
    if (!item || typeof item !== "object") continue;
    const rawId = typeof item.id === "string" ? item.id.trim() : "";
    const normalizedKey = rawId.toUpperCase();
    const mappedId = shortToOriginal.get(normalizedKey);
    if (mappedId && !matched.has(mappedId)) {
      matched.set(mappedId, item);
      continue;
    }
    // Extract trailing Qn pattern (e.g. "Câu Q2" or "id: Q2")
    const qMatch = /\bQ(\d+)\b/i.exec(rawId);
    if (qMatch) {
      const altId = shortToOriginal.get(`Q${qMatch[1]}`);
      if (altId && !matched.has(altId)) {
        matched.set(altId, item);
      }
    }
  }

  // Only fallback to positional order when returned array matches exact chunk length
  if (
    matched.size < chunk.length &&
    returnedItems.length === chunk.length
  ) {
    chunk.forEach((q, idx) => {
      if (!matched.has(q.id) && returnedItems[idx]) {
        matched.set(q.id, returnedItems[idx]);
      }
    });
  }

  return matched;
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
      raw_ai_code: null,
      reason: "AI không trả về kết quả cho câu hỏi này.",
      warning: "AI chưa trả mã cho câu hỏi này — vui lòng phân loại lại hoặc chọn thủ công.",
      valid: false,
    };
  }

  let topicCode =
    typeof aiItem.topic_code === "string"
      ? aiItem.topic_code
          .trim()
          .toUpperCase()
          .replace(/^\[|\]$/g, "")
          .replace(/[\s_-]+/g, "")
      : "";
  let difficultyRaw =
    typeof aiItem.difficulty === "string"
      ? aiItem.difficulty.trim().toUpperCase()
      : "";
  const reason =
    typeof aiItem.reason === "string"
      ? repairLatexJsonEscapes(aiItem.reason.trim())
      : "";

  const rawAiCode = `${topicCode}${difficultyRaw}` || null;

  // Handle case where AI accidentally puts full 6-char ID inside topic_code
  if (topicCode.length === 6 && /^[012][DHX][1-9]\d{2}[BHV]$/.test(topicCode)) {
    const trailingDiff = topicCode[5];
    topicCode = topicCode.slice(0, 5);
    if (difficultyRaw !== "B" && difficultyRaw !== "H" && difficultyRaw !== "V") {
      difficultyRaw = trailingDiff;
    }
  }

  const isDifficulty =
    difficultyRaw === "B" || difficultyRaw === "H" || difficultyRaw === "V";
  const candidateId6 = `${topicCode}${difficultyRaw}`;
  const lesson = topicCode ? findLessonByCode(topicCode) : null;

  if (!isDifficulty || !lesson || !validateId6(candidateId6)) {
    const badCodeMsg = rawAiCode
      ? `AI trả mã "${rawAiCode}" chưa khớp danh sách 79 bài KNTT — vui lòng chọn lại thủ công.`
      : "AI trả mã chưa khớp danh sách 79 bài KNTT — vui lòng chọn lại thủ công.";
    return {
      id: questionId,
      topic_code: null,
      difficulty: null,
      id6_code: null,
      raw_ai_code: rawAiCode,
      reason: reason || badCodeMsg,
      warning: badCodeMsg,
      valid: false,
    };
  }

  return {
    id: questionId,
    topic_code: lesson.code,
    difficulty: difficultyRaw as DifficultyLevel,
    id6_code: candidateId6,
    raw_ai_code: candidateId6,
    reason,
    warning: null,
    valid: true,
  };
}

async function classifyChunk(
  chunk: ClassifyInputQuestion[],
  systemInstruction: string,
  schema: Record<string, unknown>,
  retryNote?: string,
): Promise<Map<string, ClassifyResultItem>> {
  const shortIds = chunk.map((_, idx) => `Q${idx + 1}`);
  const formattedChunk = chunk
    .map((q, idx) => formatQuestionForClassifyPrompt(q, shortIds[idx], idx))
    .join("\n\n");

  const headerLines = [
    `Hãy phân loại ĐẦY ĐỦ TẤT CẢ ${chunk.length} câu hỏi sau đây (trả về đúng ${chunk.length} phần tử với id lần lượt là ${shortIds.join(", ")}):`,
  ];
  if (retryNote) {
    headerLines.push(`LƯU Ý SỬA LỖI: ${retryNote}`);
  }

  const { data } = await runStructuredInteraction<AiClassifyPayload>({
    systemInstruction,
    input: `${headerLines.join("\n")}\n\n${formattedChunk}`,
    schema,
    thinkingLevel: "low",
  });

  const returnedItems = Array.isArray(data?.results) ? data.results : [];
  const matchedById = matchReturnedItemsByShortId(chunk, shortIds, returnedItems);

  const output = new Map<string, ClassifyResultItem>();
  for (const q of chunk) {
    output.set(q.id, normalizeAiClassification(q.id, matchedById.get(q.id)));
  }
  return output;
}

export async function POST(req: NextRequest) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const bodyResult = await readJsonBodyWithLimit(
    req,
    MAX_BODY_BYTES,
    "Dung lượng dữ liệu phân loại vượt quá giới hạn 512 KB.",
  );
  if (!bodyResult.ok) return bodyResult.response;
  const body = bodyResult.data;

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
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }
    questions.push(validated.value);
  }

  try {
    const systemInstruction = buildClassifySystemInstruction();
    const schema = buildClassifyResponseSchema();
    const resultMap = new Map<string, ClassifyResultItem>();

    for (let i = 0; i < questions.length; i += CHUNK_SIZE) {
      const chunk = questions.slice(i, i + CHUNK_SIZE);
      const firstPass = await classifyChunk(chunk, systemInstruction, schema);

      for (const [id, item] of firstPass.entries()) {
        resultMap.set(id, item);
      }

      // Retry once specifically for missing or invalid codes in this chunk
      const failedQuestions = chunk.filter((q) => !firstPass.get(q.id)?.valid);
      if (failedQuestions.length > 0) {
        const retryPass = await classifyChunk(
          failedQuestions,
          systemInstruction,
          schema,
          "Lượt trước bị thiếu câu hoặc trả mã ngoài danh sách 79 bài KNTT. Hãy chọn đúng 1 mã 5 ký tự trong enum và mức độ B/H/V.",
        );
        for (const [id, item] of retryPass.entries()) {
          if (item.valid || !resultMap.get(id)?.valid) {
            resultMap.set(id, item);
          }
        }
      }
    }

    const results: ClassifyResultItem[] = questions.map(
      (q) =>
        resultMap.get(q.id) ?? {
          id: q.id,
          topic_code: null,
          difficulty: null,
          id6_code: null,
          raw_ai_code: null,
          reason: "Không thể phân loại câu hỏi này.",
          warning: "Không nhận được mã phân loại hợp lệ — vui lòng chọn thủ công.",
          valid: false,
        },
    );

    const invalidCount = results.filter((r) => !r.valid).length;

    return NextResponse.json({
      results,
      validCount: results.length - invalidCount,
      invalidCount,
    });
  } catch (err) {
    const { status, message } = toVietnameseAiError(err);
    return NextResponse.json({ error: message }, { status });
  }
}
