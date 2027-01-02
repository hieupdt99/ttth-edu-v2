import "server-only";
import { findLessonByCode } from "@/lib/curriculum/kntt";
import {
  gradeMcq,
  gradeShortAnswer,
  gradeTrueFalse,
  toFullTrueFalseOptions,
} from "@/app/api/student/_grading";
import type { EssayGradeItem, Json } from "@/types/database";

export interface AnalyticsQuestionInput {
  id: string;
  order_index: number;
  part_type: string;
  max_points: number;
  topic_code: string | null;
  id6_code: string | null;
  options: Json | null;
  correct_answer: string | null;
}

export interface EvaluatedQuestionAttempt {
  earned: number;
  maxPoints: number;
  isWrong: boolean;
}

export interface WeakTopicResult {
  rank: number;
  topicCode: string;
  lessonTitle: string;
  chapterTitle: string;
  grade: number | null;
  wrongCount: number;
  totalAttempts: number;
  wrongRatePct: number;
  questionNumbers: number[];
}

export interface ScoreBucket10 {
  key: string;
  label: string;
  min: number;
  max: number;
  count: number;
  pct: number;
  isPass: boolean;
}

export function computeExamMaxPoints(
  questions: Array<{ max_points: number }>,
  scoringConfig?: unknown,
): number {
  const sum = questions.reduce(
    (acc, q) => acc + Math.max(0, Number(q.max_points ?? 0)),
    0,
  );
  if (sum > 0) return Number(sum.toFixed(2));

  if (scoringConfig && typeof scoringConfig === "object" && !Array.isArray(scoringConfig)) {
    const rawTotal = Number((scoringConfig as Record<string, unknown>).total_points);
    if (Number.isFinite(rawTotal) && rawTotal > 0) {
      return Number(rawTotal.toFixed(2));
    }
  }
  return 10;
}

export function normalizeToTen(rawScore: number, examMaxPoints: number): number {
  const denom = examMaxPoints > 0 ? examMaxPoints : 10;
  const numeric = Number(rawScore);
  if (!Number.isFinite(numeric)) return 0;
  const scaled = (numeric / denom) * 10;
  return Number(Math.max(0, Math.min(10, scaled)).toFixed(2));
}

export function evaluateQuestionAttempt(
  question: AnalyticsQuestionInput,
  answers: Record<string, unknown>,
  essayGrades: Record<string, EssayGradeItem>,
): EvaluatedQuestionAttempt | null {
  const maxPoints = Number(question.max_points ?? 0);
  if (maxPoints < 0) return null;

  if (question.part_type === "mcq") {
    const graded = gradeMcq(
      answers[question.id],
      question.correct_answer,
      maxPoints,
    );
    return {
      earned: graded.score,
      maxPoints,
      isWrong: maxPoints > 0 && graded.score < maxPoints - 1e-6,
    };
  }

  if (question.part_type === "true_false") {
    const tfOptions = toFullTrueFalseOptions(question.options);
    if (tfOptions.length === 0) return null;
    const graded = gradeTrueFalse(answers[question.id], tfOptions, maxPoints);
    return {
      earned: graded.score,
      maxPoints,
      isWrong: maxPoints > 0 && graded.score < maxPoints - 1e-6,
    };
  }

  if (question.part_type === "short_answer") {
    const graded = gradeShortAnswer(
      answers[question.id],
      question.correct_answer,
      maxPoints,
    );
    return {
      earned: graded.score,
      maxPoints,
      isWrong: maxPoints > 0 && graded.score < maxPoints - 1e-6,
    };
  }

  // Essay: ignore ungraded essays so they aren't counted as wrong prematurely
  const gradeItem = essayGrades[question.id];
  if (!gradeItem || typeof gradeItem.score !== "number" || !Number.isFinite(gradeItem.score)) {
    return null;
  }
  const earned = Math.max(0, Math.min(maxPoints, gradeItem.score));
  return {
    earned,
    maxPoints,
    isWrong: maxPoints > 0 && earned < maxPoints - 1e-6,
  };
}

export function extractTopicCode5(question: {
  id6_code: string | null;
  topic_code: string | null;
}): string | null {
  const fromId6 = question.id6_code?.trim().toUpperCase();
  if (fromId6 && fromId6.length >= 5) {
    const code5 = fromId6.slice(0, 5);
    if (findLessonByCode(code5)) return code5;
  }
  const fromTopic = question.topic_code?.trim().toUpperCase();
  if (fromTopic && fromTopic.length === 5 && findLessonByCode(fromTopic)) {
    return fromTopic;
  }
  return null;
}

export interface WeakTopicEntry {
  topicCode: string;
  questionNumber: number;
  isWrong: boolean;
}

export interface WeakTopicAccumulator {
  add: (topicCode: string, questionNumber: number, isWrong: boolean) => void;
  toTopWeakTopics: (limit?: number) => WeakTopicResult[];
}

export function createWeakTopicAccumulator(): WeakTopicAccumulator {
  const agg = new Map<
    string,
    {
      topicCode: string;
      wrongCount: number;
      totalAttempts: number;
      questionNumbers: Set<number>;
    }
  >();

  return {
    add(topicCode: string, questionNumber: number, isWrong: boolean) {
      const lesson = findLessonByCode(topicCode);
      if (!lesson) return;

      let item = agg.get(topicCode);
      if (!item) {
        item = {
          topicCode,
          wrongCount: 0,
          totalAttempts: 0,
          questionNumbers: new Set<number>(),
        };
        agg.set(topicCode, item);
      }

      item.totalAttempts += 1;
      if (isWrong) {
        item.wrongCount += 1;
        item.questionNumbers.add(questionNumber);
      }
    },
    toTopWeakTopics(limit = 5): WeakTopicResult[] {
      return [...agg.values()]
        .filter((item) => item.wrongCount > 0 && item.totalAttempts > 0)
        .map((item) => {
          const lesson = findLessonByCode(item.topicCode)!;
          return {
            rank: 0,
            topicCode: item.topicCode,
            lessonTitle: `Bài ${lesson.lessonNumber}: ${lesson.title}`,
            chapterTitle: `Chương ${lesson.chapterRoman}: ${lesson.chapterTitle}`,
            grade: lesson.grade,
            wrongCount: item.wrongCount,
            totalAttempts: item.totalAttempts,
            wrongRatePct: Number(
              ((item.wrongCount / item.totalAttempts) * 100).toFixed(1),
            ),
            questionNumbers: [...item.questionNumbers].sort((a, b) => a - b),
          };
        })
        .sort((a, b) => {
          if (b.wrongRatePct !== a.wrongRatePct) {
            return b.wrongRatePct - a.wrongRatePct;
          }
          if (b.wrongCount !== a.wrongCount) {
            return b.wrongCount - a.wrongCount;
          }
          return a.topicCode.localeCompare(b.topicCode);
        })
        .slice(0, limit)
        .map((item, idx) => ({ ...item, rank: idx + 1 }));
    },
  };
}

export function buildTopWeakTopics(
  entries: WeakTopicEntry[],
  limit = 5,
): WeakTopicResult[] {
  const acc = createWeakTopicAccumulator();
  for (const entry of entries) {
    acc.add(entry.topicCode, entry.questionNumber, entry.isWrong);
  }
  return acc.toTopWeakTopics(limit);
}

export function buildScoreBuckets10(scores10: number[]): ScoreBucket10[] {
  const defs: Array<{ key: string; label: string; min: number; max: number; isPass: boolean }> = [
    { key: "0-2", label: "0–2", min: 0, max: 2, isPass: false },
    { key: "2-4", label: "2–4", min: 2, max: 4, isPass: false },
    { key: "4-5", label: "4–5", min: 4, max: 5, isPass: false },
    { key: "5-6.5", label: "5–6.5", min: 5, max: 6.5, isPass: true },
    { key: "6.5-8", label: "6.5–8", min: 6.5, max: 8, isPass: true },
    { key: "8-9", label: "8–9", min: 8, max: 9, isPass: true },
    { key: "9-10", label: "9–10", min: 9, max: 10.0001, isPass: true },
  ];

  const counts = defs.map(() => 0);
  for (const raw of scores10) {
    const s = Math.max(0, Math.min(10, raw));
    const idx = defs.findIndex((b) => s >= b.min && s < b.max);
    if (idx >= 0) {
      counts[idx] += 1;
    } else if (s >= 10) {
      counts[counts.length - 1] += 1;
    }
  }

  const total = scores10.length;
  return defs.map((def, idx) => ({
    key: def.key,
    label: def.label,
    min: def.min,
    max: def.max > 10 ? 10 : def.max,
    count: counts[idx],
    pct: total > 0 ? Number(((counts[idx] / total) * 100).toFixed(1)) : 0,
    isPass: def.isPass,
  }));
}

export function computeMedian(sortedAsc: number[]): number | null {
  if (sortedAsc.length === 0) return null;
  const mid = Math.floor(sortedAsc.length / 2);
  if (sortedAsc.length % 2 === 1) {
    return Number(sortedAsc[mid].toFixed(2));
  }
  return Number(((sortedAsc[mid - 1] + sortedAsc[mid]) / 2).toFixed(2));
}

export function computeDurationSeconds(
  startedAt: string,
  submittedAt: string,
): number {
  const startMs = Date.parse(startedAt);
  const endMs = Date.parse(submittedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return 0;
  }
  return Math.round((endMs - startMs) / 1000);
}

export function formatDateShortVN(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--";
  const parts = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
  }).formatToParts(d);
  const day = parts.find((p) => p.type === "day")?.value ?? "--";
  const month = parts.find((p) => p.type === "month")?.value ?? "--";
  return `${day}-${month}`;
}
