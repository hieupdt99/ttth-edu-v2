import type {
  McqOptions,
  StudentSafeTrueFalseOption,
  TrueFalseOption,
} from "@/types/database";

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

/**
 * Chuẩn hóa số thập phân kiểu Việt Nam (dấu phẩy `,` === dấu chấm `.`).
 * Trả về số thực nếu chuỗi là một số hợp lệ, ngược lại trả về null.
 */
export function parseNumericAnswer(value: string): number | null {
  const cleaned = value
    .trim()
    .replace(/\s+/g, "")
    .replace(/\u2212/g, "-") // minus sign unicode
    .replace(/,/g, ".");

  if (!cleaned) return null;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(cleaned)) {
    return null;
  }

  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

export function toMcqOptions(raw: unknown): McqOptions | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  return {
    A: typeof obj.A === "string" ? obj.A : "",
    B: typeof obj.B === "string" ? obj.B : "",
    C: typeof obj.C === "string" ? obj.C : "",
    D: typeof obj.D === "string" ? obj.D : "",
  };
}

export function toFullTrueFalseOptions(raw: unknown): TrueFalseOption[] {
  if (!Array.isArray(raw)) return [];
  const validIds = new Set(["a", "b", "c", "d"]);
  const result: TrueFalseOption[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.toLowerCase() : "";
    if (!validIds.has(id)) continue;
    result.push({
      id: id as TrueFalseOption["id"],
      text: typeof obj.text === "string" ? obj.text : "",
      answer: Boolean(obj.answer),
    });
  }

  return result;
}

export function toStudentSafeTrueFalseOptions(
  raw: unknown,
): StudentSafeTrueFalseOption[] {
  if (!Array.isArray(raw)) return [];
  const validIds = new Set(["a", "b", "c", "d"]);
  const result: StudentSafeTrueFalseOption[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.toLowerCase() : "";
    if (!validIds.has(id)) continue;
    result.push({
      id: id as StudentSafeTrueFalseOption["id"],
      text: typeof obj.text === "string" ? obj.text : "",
    });
  }

  return result;
}

export function gradeMcq(
  studentAnswer: unknown,
  correctAnswer: string | null,
  maxPoints: number,
): {
  normalizedStudent: string | null;
  normalizedCorrect: string | null;
  isCorrect: boolean;
  score: number;
} {
  const normalizedStudent =
    typeof studentAnswer === "string"
      ? studentAnswer.trim().toUpperCase()
      : null;
  const cleanStudent =
    normalizedStudent && /^[ABCD]$/.test(normalizedStudent)
      ? normalizedStudent
      : null;
  const normalizedCorrect =
    typeof correctAnswer === "string" && correctAnswer.trim()
      ? correctAnswer.trim().toUpperCase()
      : null;

  const isCorrect =
    cleanStudent !== null &&
    normalizedCorrect !== null &&
    cleanStudent === normalizedCorrect;

  return {
    normalizedStudent: cleanStudent,
    normalizedCorrect,
    isCorrect,
    score: isCorrect ? round2(maxPoints) : 0,
  };
}

/**
 * Thang điểm Đúng/Sai THPT GDPT 2018 (4 ý) quy đổi theo max_points:
 * - 1 ý đúng = 10%
 * - 2 ý đúng = 25%
 * - 3 ý đúng = 50%
 * - 4 ý đúng = 100%
 */
export function trueFalseRatio(correctCount: number, totalCount: number): number {
  if (totalCount <= 0 || correctCount <= 0) return 0;
  if (totalCount === 4) {
    switch (correctCount) {
      case 1:
        return 0.1;
      case 2:
        return 0.25;
      case 3:
        return 0.5;
      case 4:
        return 1;
      default:
        return 0;
    }
  }
  return Math.min(1, correctCount / totalCount);
}

export interface TrueFalseItemGrade {
  id: "a" | "b" | "c" | "d";
  studentAnswer: boolean | null;
  correctAnswer: boolean;
  isCorrect: boolean;
}

export function gradeTrueFalse(
  studentAnswer: unknown,
  options: TrueFalseOption[],
  maxPoints: number,
): {
  correctCount: number;
  totalCount: number;
  isFullyCorrect: boolean;
  score: number;
  items: TrueFalseItemGrade[];
  sanitizedAnswer: Partial<Record<"a" | "b" | "c" | "d", boolean>>;
} {
  const answerMap =
    studentAnswer && typeof studentAnswer === "object" && !Array.isArray(studentAnswer)
      ? (studentAnswer as Record<string, unknown>)
      : {};

  const sanitizedAnswer: Partial<Record<"a" | "b" | "c" | "d", boolean>> = {};
  let correctCount = 0;

  const items: TrueFalseItemGrade[] = options.map((opt) => {
    const rawVal = answerMap[opt.id];
    const parsed: boolean | null = typeof rawVal === "boolean" ? rawVal : null;
    if (parsed !== null) {
      sanitizedAnswer[opt.id] = parsed;
    }
    const isCorrect = parsed !== null && parsed === opt.answer;
    if (isCorrect) correctCount += 1;
    return {
      id: opt.id,
      studentAnswer: parsed,
      correctAnswer: opt.answer,
      isCorrect,
    };
  });

  const ratio = trueFalseRatio(correctCount, options.length);
  return {
    correctCount,
    totalCount: options.length,
    isFullyCorrect: options.length > 0 && correctCount === options.length,
    score: round2(maxPoints * ratio),
    items,
    sanitizedAnswer,
  };
}

export function gradeShortAnswer(
  studentAnswer: unknown,
  correctAnswer: string | null,
  maxPoints: number,
): {
  normalizedStudent: string;
  normalizedCorrect: string | null;
  isCorrect: boolean;
  score: number;
} {
  const rawStudent =
    typeof studentAnswer === "string" || typeof studentAnswer === "number"
      ? String(studentAnswer)
      : "";
  const normalizedStudent = normalizeText(rawStudent);
  const normalizedCorrect =
    typeof correctAnswer === "string" && correctAnswer.trim()
      ? normalizeText(correctAnswer)
      : null;

  let isCorrect = false;
  if (normalizedStudent && normalizedCorrect) {
    const numStudent = parseNumericAnswer(normalizedStudent);
    const numCorrect = parseNumericAnswer(normalizedCorrect);
    if (numStudent !== null && numCorrect !== null) {
      isCorrect = Math.abs(numStudent - numCorrect) < 1e-6;
    } else {
      isCorrect =
        normalizedStudent.toLowerCase() === normalizedCorrect.toLowerCase();
    }
  }

  return {
    normalizedStudent,
    normalizedCorrect,
    isCorrect,
    score: isCorrect ? round2(maxPoints) : 0,
  };
}
