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
  normalizeSolutionSteps,
  repairUnbalancedSteps,
  splitSolutionQuick,
} from "@/lib/latex/steps";
import type { QuestionPartType, SolutionStep } from "@/types/database";

export const runtime = "nodejs";
export const maxDuration = 60;

const CHUNK_SIZE = 6;
const MAX_QUESTIONS = 20;
const MAX_BODY_BYTES = 512 * 1024; // 512 KB
const MAX_ID_LENGTH = 100;
const MAX_SOLUTION_LENGTH = 20_000;

interface SplitInputQuestion {
  id: string;
  type?: QuestionPartType;
  raw_solution: string;
}

interface AiSplitStep {
  title?: unknown;
  content?: unknown;
}

interface AiSplitItem {
  id: string;
  steps: AiSplitStep[];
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
            items: {
              type: "object",
              properties: {
                title: { type: "string" },
                content: { type: "string" },
              },
              required: ["title", "content"],
            },
          },
        },
        required: ["id", "steps"],
      },
    },
  },
  required: ["results"],
};

const SPLIT_SYSTEM_INSTRUCTION = [
  "Tách lời giải Toán THPT có sẵn thành JSON `{title, content}`. Không giải lại, không bịa thêm.",
  "- 2–5 bước có nghĩa sư phạm (nếu lời giải chỉ 1 câu ngắn thì giữ 1–2 bước).",
  '- `title` ngắn gọn tiếng Việt (vd "Bước 1: Tìm nghiệm đạo hàm", "Bước cuối: Kết luận"). `content` không lặp lại `title`.',
  '- Câu `true_false`: tách rõ từng mệnh đề `a)`, `b)`, `c)`, `d)` (vd `title`: "Mệnh đề a)".. "Mệnh đề d)", thêm "Phân tích đề bài" nếu có đoạn chung trước `a)`).',
  "- CẤM cắt ngang `$...$`, `$$...$$`, `\\(...\\)`, `\\[...\\]`, `\\left...\\right`, `\\begin{aligned}...\\end{aligned}`, `\\begin{tabular}...\\end{tabular}`, `<table>...</table>`.",
  "- Giữ nguyên 100% biểu thức Toán từ `raw_solution`, giữ `<table>...</table>` trên 1 dòng trong bước chứa nó.",
  `- ${LATEX_JSON_ESCAPE_RULE}`,
  "- Giữ đúng `id` ngắn (`Q1`, `Q2`, ...).",
].join("\n");

function parsePartType(raw: unknown): QuestionPartType | undefined {
  if (
    raw === "mcq" ||
    raw === "true_false" ||
    raw === "short_answer" ||
    raw === "essay"
  ) {
    return raw;
  }
  return undefined;
}

function parseSplitQuestion(
  raw: unknown,
): { ok: true; value: SplitInputQuestion } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Mỗi câu hỏi cần có `id` hợp lệ." };
  }
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  if (!id) {
    return { ok: false, error: "Mỗi câu hỏi cần có `id` hợp lệ." };
  }
  if (id.length > MAX_ID_LENGTH) {
    return {
      ok: false,
      error: `Mã câu hỏi \`id\` vượt quá giới hạn ${MAX_ID_LENGTH} ký tự.`,
    };
  }

  const rawSol =
    typeof obj.raw_solution === "string"
      ? obj.raw_solution.trim()
      : typeof obj.rawSolution === "string"
        ? obj.rawSolution.trim()
        : "";

  if (rawSol.length > MAX_SOLUTION_LENGTH) {
    return {
      ok: false,
      error: `Nội dung lời giải vượt quá giới hạn ${MAX_SOLUTION_LENGTH} ký tự mỗi câu.`,
    };
  }

  return {
    ok: true,
    value: {
      id,
      type: parsePartType(obj.type ?? obj.partType),
      raw_solution: rawSol,
    },
  };
}

function countUnescapedSingleDollars(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "$") continue;
    let bs = 0;
    for (let j = i - 1; j >= 0 && text[j] === "\\"; j--) bs++;
    if (bs % 2 === 1) continue;
    if (text[i + 1] === "$") {
      i += 1;
      continue;
    }
    count += 1;
  }
  return count;
}

function repairAndNormalizeAiSteps(rawSteps: unknown): SolutionStep[] {
  return normalizeSolutionSteps(rawSteps).map((step) => ({
    title: repairLatexJsonEscapes(step.title),
    content: repairLatexJsonEscapes(step.content),
  }));
}

function matchReturnedByShortId(
  chunk: SplitInputQuestion[],
  shortIds: string[],
  returnedItems: AiSplitItem[],
): Map<string, SolutionStep[]> {
  const matched = new Map<string, SolutionStep[]>();
  const shortToOriginal = new Map<string, string>();
  shortIds.forEach((sid, idx) => {
    shortToOriginal.set(sid.toUpperCase(), chunk[idx].id);
    shortToOriginal.set(String(idx + 1), chunk[idx].id);
    shortToOriginal.set(`CÂU ${idx + 1}`, chunk[idx].id);
    shortToOriginal.set(chunk[idx].id.toUpperCase(), chunk[idx].id);
  });

  for (const item of returnedItems) {
    if (!item || typeof item !== "object") continue;
    const rawId = typeof item.id === "string" ? item.id.trim() : "";
    const mappedId = shortToOriginal.get(rawId.toUpperCase());
    if (mappedId && !matched.has(mappedId)) {
      matched.set(mappedId, repairAndNormalizeAiSteps(item.steps));
    }
  }

  if (matched.size < chunk.length && returnedItems.length === chunk.length) {
    chunk.forEach((q, idx) => {
      if (!matched.has(q.id) && returnedItems[idx]) {
        matched.set(q.id, repairAndNormalizeAiSteps(returnedItems[idx].steps));
      }
    });
  }

  return matched;
}

export async function POST(req: NextRequest) {
  const auth = await requireTeacher();
  if (!auth.ok) return auth.response;

  const bodyResult = await readJsonBodyWithLimit(
    req,
    MAX_BODY_BYTES,
    "Dung lượng dữ liệu tách bước vượt quá giới hạn 512 KB.",
  );
  if (!bodyResult.ok) return bodyResult.response;
  const body = bodyResult.data;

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
      if (!parsed.ok) {
        return NextResponse.json({ error: parsed.error }, { status: 400 });
      }
      questions.push(parsed.value);
    }
  } else if (
    typeof payload.raw_solution === "string" ||
    typeof payload.rawSolution === "string"
  ) {
    isSingleShorthand = true;
    const id =
      typeof payload.id === "string" && payload.id.trim()
        ? payload.id.trim()
        : "single";
    if (id.length > MAX_ID_LENGTH) {
      return NextResponse.json(
        { error: `Mã câu hỏi \`id\` vượt quá giới hạn ${MAX_ID_LENGTH} ký tự.` },
        { status: 400 },
      );
    }
    const rawSolution = (
      typeof payload.raw_solution === "string"
        ? payload.raw_solution
        : (payload.rawSolution as string)
    ).trim();
    if (!rawSolution) {
      return NextResponse.json(
        { error: "Nội dung lời giải `raw_solution` không được để trống." },
        { status: 400 },
      );
    }
    if (rawSolution.length > MAX_SOLUTION_LENGTH) {
      return NextResponse.json(
        {
          error: `Nội dung lời giải vượt quá giới hạn ${MAX_SOLUTION_LENGTH} ký tự.`,
        },
        { status: 400 },
      );
    }
    questions = [
      {
        id,
        type: parsePartType(payload.type ?? payload.partType),
        raw_solution: rawSolution,
      },
    ];
  } else {
    return NextResponse.json(
      {
        error:
          "Vui lòng gửi mảng `questions` hoặc cặp `{ id, type, raw_solution }`.",
      },
      { status: 400 },
    );
  }

  try {
    const resultMap = new Map<string, SolutionStep[]>();
    const nonEmptyQuestions: SplitInputQuestion[] = [];

    for (const q of questions) {
      if (!q.raw_solution) {
        resultMap.set(q.id, []);
      } else {
        nonEmptyQuestions.push(q);
      }
    }

    for (let i = 0; i < nonEmptyQuestions.length; i += CHUNK_SIZE) {
      const chunk = nonEmptyQuestions.slice(i, i + CHUNK_SIZE);
      const shortIds = chunk.map((_, idx) => `Q${idx + 1}`);
      const formattedChunk = chunk
        .map((q, idx) =>
          `[${shortIds[idx]} | ${q.type ?? "unknown"}]\n${q.raw_solution}`,
        )
        .join("\n\n");

      const maxOutputTokens = Math.min(4096, Math.max(1200, chunk.length * 650));

      const { data } = await runStructuredInteraction<AiSplitPayload>({
        systemInstruction: SPLIT_SYSTEM_INSTRUCTION,
        input: `Tách ${chunk.length} lời giải (${shortIds.join(", ")}):\n\n${formattedChunk}`,
        schema: SPLIT_RESPONSE_SCHEMA,
        preferFastModel: true,
        thinkingLevel: "minimal",
        maxOutputTokens,
      });

      const returnedItems = Array.isArray(data?.results) ? data.results : [];
      const matchedById = matchReturnedByShortId(chunk, shortIds, returnedItems);

      for (const q of chunk) {
        const aiSteps = matchedById.get(q.id) ?? [];
        const repaired =
          aiSteps.length > 0
            ? repairUnbalancedSteps(aiSteps, q.raw_solution, q.type)
            : splitSolutionQuick(q.raw_solution, q.type);
        const hasOddDollar = repaired.some(
          (step) => countUnescapedSingleDollars(step.content) % 2 === 1,
        );
        resultMap.set(
          q.id,
          hasOddDollar ? splitSolutionQuick(q.raw_solution, q.type) : repaired,
        );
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
