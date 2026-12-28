import type {
  AnswerVisibilityMode,
  AutoSubmitReason,
  FocusLogItem,
  GradeLevel,
  McqOptions,
  SolutionStep,
  StudentSafeQuestion,
  StudentSafeTrueFalseOption,
  TrueFalseOption,
} from "@/types/database";

export type StudentAnswerValue =
  | string
  | Partial<Record<"a" | "b" | "c" | "d", boolean>>;

export type StudentAnswersMap = Record<string, StudentAnswerValue>;

export interface DraftEssayImageMeta {
  localId: string;
  questionId: string;
  storagePath: string;
  fileSizeBytes: number;
  orderIndex: number;
}

export interface ExamDraftPayload {
  attemptNumber?: number;
  idempotencyKey?: string;
  startedAt: string;
  answers: StudentAnswersMap;
  flaggedQuestionIds?: string[];
  essayImages?: Record<string, DraftEssayImageMeta[]>;
  tabSwitchCount: number;
  totalAwaySeconds: number;
  focusLogs: FocusLogItem[];
  updatedAt: string;
}

export interface StudentExamMeta {
  id: string;
  title: string;
  grade: number;
  duration_minutes: number;
  status: string;
  max_attempts: number | null;
  open_at: string | null;
  close_at: string | null;
  enable_proctoring: boolean;
  max_tab_switches: number | null;
  answer_visibility_mode?: AnswerVisibilityMode;
  answer_visibility_after_attempts?: number | null;
  scoring_config: Record<string, unknown>;
  published_at: string | null;
}

export interface StudentInfo {
  id: string;
  fullName: string;
  username: string | null;
  className: string;
  grade: GradeLevel;
}

export interface ExamLoadResponse {
  exam: StudentExamMeta;
  questions: StudentSafeQuestion[];
  usedAttempts: number;
  attemptNumber: number;
  attemptStartedAt: string;
  student: StudentInfo;
  serverNow: string;
}

export interface UploadedEssayImage {
  localId: string;
  questionId: string;
  storagePath: string | null;
  fileSizeBytes: number;
  previewUrl: string | null;
  blob: Blob | null;
  status: "compressing" | "uploading" | "uploaded" | "error";
  errorMessage?: string;
}

export interface SubmissionDetailTrueFalseItem {
  id: "a" | "b" | "c" | "d";
  studentAnswer: boolean | null;
  correctAnswer: boolean;
  isCorrect: boolean;
}

export interface SubmissionDetailEssayImage {
  id: string;
  question_id: string;
  file_size_bytes: number;
  order_index: number;
  signed_url: string | null;
}

export interface SubmissionDetailQuestion {
  id: string;
  order_index: number;
  part_type: "mcq" | "true_false" | "short_answer" | "essay";
  max_points: number;
  topic_code: string | null;
  difficulty: string | null;
  id6_code: string | null;
  stem: string;
  image_url: string | null;
  options: McqOptions | TrueFalseOption[] | StudentSafeTrueFalseOption[] | null;
  correct_answer: string | null;
  student_answer: StudentAnswerValue | null;
  earned_score: number | null;
  is_correct: boolean | null;
  is_answered: boolean;
  true_false_correct_count?: number;
  true_false_total_count?: number;
  true_false_details?: SubmissionDetailTrueFalseItem[];
  teacher_feedback?: string | null;
  essay_images?: SubmissionDetailEssayImage[];
  raw_solution: string | null;
  solution_steps: SolutionStep[];
}

export interface SubmissionDetailResponse {
  answers_revealed?: boolean;
  answers_hidden_reason?: string | null;
  submission: {
    id: string;
    exam_id: string;
    attempt_number: number;
    status: "pending_essay" | "graded";
    auto_score: number;
    essay_score: number;
    total_score: number;
    tab_switch_count: number;
    total_away_seconds: number;
    auto_submit_reason?: AutoSubmitReason | null;
    essay_images_cleaned: boolean;
    started_at: string;
    submitted_at: string;
    graded_at: string | null;
  };
  exam: {
    id: string;
    title: string;
    grade: number;
    duration_minutes: number;
    max_attempts: number | null;
    scoring_config: Record<string, unknown>;
    enable_proctoring: boolean;
  };
  questions: SubmissionDetailQuestion[];
  student: StudentInfo;
}

export const PART_TYPE_LABELS: Record<string, string> = {
  mcq: "Phần I. Trắc nghiệm nhiều lựa chọn",
  true_false: "Phần II. Trắc nghiệm Đúng / Sai",
  short_answer: "Phần III. Trả lời ngắn",
  essay: "Phần IV. Tự luận nộp ảnh",
};

export const PART_TYPE_SHORT_LABELS: Record<string, string> = {
  mcq: "Trắc nghiệm",
  true_false: "Đúng / Sai",
  short_answer: "Trả lời ngắn",
  essay: "Tự luận",
};

export function getDraftStorageKey(examId: string, userId: string): string {
  return `ttth_v2_draft_${examId}_${userId}`;
}
