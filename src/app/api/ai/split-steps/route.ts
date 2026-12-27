import { NextRequest, NextResponse } from "next/server";
import { requireTeacher } from "@/lib/ai/auth";
import {
  runStructuredInteraction,
  toVietnameseAiError,
} from "@/lib/ai/gemini";

export const runtime = "nodejs";
export const maxDuration = 60;

const CHUNK_SIZE = 6;
const MAX_QUESTIONS = 100;

interface SplitInputQuestion {
  id: string;
  stem: string;
  rawSolution: string;
}

interface AiSplitItem {
  id: string;
  steps: string[];
}

interface AiSplitPayload {
  results: AiSplitItem[];
}

const SPLIT_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          steps: {
            type: "array",
            items: { type: "string" },
          },
        },
        required: ["id", "steps"],
      },
    },
  },
  required: ["results"],
};

const SPLIT_SYSTEM_INSTRUCTION = [
  "Bạn là giáo viên Toán THPT giàu kinh nghiệm, nhiệm vụ là tách lời giải bài toán thành các bước rõ ràng, súc tích để học sinh dễ đọc theo dạng step-by-step.",
  "QUY TẮC BẮT BUỘC:",
  "- Viết bằng tiếng Việt chuẩn mực, ngắn gọn, logic; mỗi phần tử trong mảng `steps` là 1 bước độc lập (có thể mở đầu bằng `Bước 1: ...`, `Bước 2: ...`).",
  "- GIỮ NGUYÊN chính xác toàn bộ công thức và ký hiệu LaTeX (`$...$`, `$$...$$`, `\\ne`, `\\neq`, `\\sqrt`, `\\frac`, `\\left`, `\\right`, `\\begin{aligned}...\\end{aligned}`, v.v.).",
  "- Nếu lời giải có thẻ bảng HTML `<table>...</table>`, giữ nguyên trọn vẹn trên 1 dòng bên trong bước chứa nó.",
  "- KHÔNG làm sai lệch phép biến đổi hay kết quả cuối cùng, không bịa thêm dữ kiện ngoài đề/lời giải.",
  "- Trả về đầy đủ `id` cho từng câu hỏi đã gửi.",
].join("\n");

function parseSplitQuestion(raw: unknown): SplitInputQuestion | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const stem = typeof obj.stem === "string" ? obj.stem.trim() : "";
  const rawSolution =
    typeof obj.rawSolution === "string" ? obj.rawSolution.trim() : "";
  if (!id) return null;
  return { id, stem, rawSolution };
}

function cleanSteps(rawSteps: unknown): string[] {
  if (!Array.isArray(rawSteps)) return [];
  return rawSteps
    .filter((s): s is string => typeof s === "string")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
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

  const payload = body as Record<string, unknown>;
  let isSingleShorthand = false;
  let questions: SplitInputQuestion[] = [];

  if (Array.isArray(payload.questions)) {
    if (payload.questions.length === 0) {
      return NextResponse.json(
        { error: "Danh sách câu hỏi cần tách bước không được để trống." },
        { status: 400 },
      );
    }
    if (payload.questions.length > MAX_QUESTIONS) {
      return NextResponse.json(
        { error: `Mỗi lượt chỉ hỗ trợ tối đa ${MAX_QUESTIONS} câu hỏi.` },
        { status: 400 },
      );
    }
    for (const item of payload.questions) {
      const parsed = parseSplitQuestion(item);
      if (!parsed) {
        return NextResponse.json(
          { error: "Mỗi câu hỏi cần có `id` hợp lệ." },
          { status: 400 },
        );
      }
      questions.push(parsed);
    }
  } else if (typeof payload.rawSolution === "string") {
    isSingleShorthand = true;
    const id =
      typeof payload.id === "string" && payload.id.trim()
        ? payload.id.trim()
        : "single";
    const stem = typeof payload.stem === "string" ? payload.stem.trim() : "";
    const rawSolution = payload.rawSolution.trim();
    if (!rawSolution) {
      return NextResponse.json(
        { error: "Nội dung lời giải `rawSolution` không được để trống." },
        { status: 400 },
      );
    }
    questions = [{ id, stem, rawSolution }];
  } else {
    return NextResponse.json(
      {
        error:
          "Vui lòng gửi mảng `questions` hoặc cặp `{ stem, rawSolution }`.",
      },
      { status: 400 },
    );
  }

  try {
    const resultMap = new Map<string, string[]>();
    const nonEmptyQuestions: SplitInputQuestion[] = [];

    for (const q of questions) {
      if (!q.rawSolution) {
        resultMap.set(q.id, []);
      } else {
        nonEmptyQuestions.push(q);
      }
    }

    for (let i = 0; i < nonEmptyQuestions.length; i += CHUNK_SIZE) {
      const chunk = nonEmptyQuestions.slice(i, i + CHUNK_SIZE);
      const formattedChunk = chunk
        .map((q, idx) =>
          [
            `--- Câu ${idx + 1} (id: ${q.id}) ---`,
            q.stem ? `Đề bài: ${q.stem}` : "",
            `Lời giải gốc:\n${q.rawSolution}`,
          ]
            .filter(Boolean)
            .join("\n"),
        )
        .join("\n\n");

      const { data } = await runStructuredInteraction<AiSplitPayload>({
        systemInstruction: SPLIT_SYSTEM_INSTRUCTION,
        input: `Hãy tách lời giải thành từng bước cho ${chunk.length} câu hỏi sau:\n\n${formattedChunk}`,
        schema: SPLIT_RESPONSE_SCHEMA,
      });

      const returnedItems = Array.isArray(data?.results) ? data.results : [];
      const returnedById = new Map<string, string[]>();
      for (const item of returnedItems) {
        if (item && typeof item.id === "string") {
          returnedById.set(item.id.trim(), cleanSteps(item.steps));
        }
      }

      for (const q of chunk) {
        resultMap.set(q.id, returnedById.get(q.id) ?? []);
      }
    }

    const results = questions.map((q) => ({
      id: q.id,
      steps: resultMap.get(q.id) ?? [],
    }));

    if (isSingleShorthand) {
      return NextResponse.json({
        results,
        steps: results[0]?.steps ?? [],
      });
    }

    return NextResponse.json({ results });
  } catch (err) {
    const { status, message } = toVietnameseAiError(err);
    return NextResponse.json({ error: message }, { status });
  }
}
