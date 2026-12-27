import type {
  DifficultyLevel,
  EssayGradeDraft,
  EssayGradeItem,
  ExamStatus,
  FocusLogItem,
  Json,
  McqOptions,
  QuestionPartType,
  ScoringConfig,
  SubmissionStatus,
  TrueFalseOption,
} from "@/types/database";

export interface ClassWithCount {
  id: string;
  name: string;
  grade: number;
  created_at: string;
  student_count: number;
}

export interface StudentWithClass {
  id: string;
  full_name: string;
  username: string | null;
  role: string;
  class_id: string | null;
  is_locked: boolean;
  created_at: string;
  class: { id: string; name: string; grade: number } | null;
}

export interface ExamSummary {
  id: string;
  title: string;
  source_filename: string | null;
  grade: number;
  duration_minutes: number;
  status: ExamStatus;
  max_attempts: number | null;
  open_at: string | null;
  close_at: string | null;
  enable_proctoring: boolean;
  scoring_config: ScoringConfig;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  question_counts: {
    total: number;
    mcq: number;
    true_false: number;
    short_answer: number;
    essay: number;
    totalPoints: number;
  };
  submission_counts: {
    total: number;
    pending_essay: number;
    graded: number;
    avg_score: number | null;
    warning_count: number;
  };
}

export interface QuestionEditable {
  id?: string;
  localId: string;
  order_index: number;
  part_type: QuestionPartType;
  max_points: number;
  topic_code: string | null;
  difficulty: DifficultyLevel | null;
  id6_code: string | null;
  stem: string;
  image_url: string | null;
  options: McqOptions | TrueFalseOption[] | null;
  correct_answer: string | null;
  raw_solution: string | null;
  solution_steps: string[];
}

export interface SubmissionListItem {
  id: string;
  exam_id: string;
  exam_title: string;
  exam_grade: number | null;
  student_id: string;
  student_name: string;
  username: string;
  class_id: string | null;
  class_name: string;
  attempt_number: number;
  status: SubmissionStatus;
  auto_score: number;
  essay_score: number;
  total_score: number;
  tab_switch_count: number;
  total_away_seconds: number;
  essay_images_cleaned: boolean;
  essay_image_count: number;
  started_at: string;
  submitted_at: string;
  graded_at: string | null;
}

export interface SignedEssayImage {
  id: string;
  submission_id: string;
  question_id: string;
  storage_path: string;
  file_size_bytes: number;
  order_index: number;
  created_at: string;
  signed_url: string | null;
}

export interface SubmissionDetailPayload {
  submission: {
    id: string;
    exam_id: string;
    student_id: string;
    attempt_number: number;
    status: SubmissionStatus;
    answers: Record<string, unknown>;
    auto_score: number;
    essay_score: number;
    total_score: number;
    essay_grades: Record<string, EssayGradeItem>;
    tab_switch_count: number;
    total_away_seconds: number;
    focus_logs: FocusLogItem[];
    essay_images_cleaned: boolean;
    started_at: string;
    submitted_at: string;
    graded_at: string | null;
    student: {
      id: string;
      full_name: string;
      username: string;
      class_name: string;
    };
    exam: {
      id: string;
      title: string;
      grade: number;
      duration_minutes: number;
      enable_proctoring: boolean;
    } | null;
  };
  questions: Array<{
    id: string;
    exam_id: string;
    order_index: number;
    part_type: QuestionPartType;
    max_points: number;
    topic_code: string | null;
    difficulty: DifficultyLevel | null;
    id6_code: string | null;
    stem: string;
    image_url: string | null;
    options: Json | null;
    correct_answer: string | null;
    raw_solution: string | null;
    solution_steps: Json;
  }>;
  essayImages: SignedEssayImage[];
  nextPendingSubmissionId: string | null;
}

export interface ExamStatsPayload {
  exam: {
    id: string;
    title: string;
    grade: number;
    duration_minutes: number;
    status: ExamStatus;
    enable_proctoring: boolean;
  };
  summary: {
    totalSubmissions: number;
    uniqueStudents: number;
    gradedCount: number;
    pendingCount: number;
    avgScore: number | null;
    minScore: number | null;
    maxScore: number | null;
    medianScore: number | null;
    proctoringWarningCount: number;
  };
  buckets: Array<{ label: string; min: number; max: number; count: number }>;
  topics: Array<{
    topicCode: string;
    lessonTitle: string;
    chapterTitle: string;
    grade: number | null;
    questionCount: number;
    earnedSum: number;
    maxSum: number;
    attempts: number;
    accuracyPct: number;
  }>;
  difficulties: Array<{
    difficulty: DifficultyLevel;
    label: string;
    questionCount: number;
    earnedSum: number;
    maxSum: number;
    attempts: number;
    accuracyPct: number;
  }>;
  proctoringWarnings: Array<{
    id: string;
    student_name: string;
    username: string;
    class_name: string;
    attempt_number: number;
    tab_switch_count: number;
    total_away_seconds: number;
    total_score: number;
    status: SubmissionStatus;
  }>;
  submissions: Array<{
    id: string;
    student_id: string;
    student_name: string;
    username: string;
    class_name: string;
    attempt_number: number;
    status: SubmissionStatus;
    auto_score: number;
    essay_score: number;
    total_score: number;
    tab_switch_count: number;
    total_away_seconds: number;
    submitted_at: string;
    graded_at: string | null;
  }>;
}

export type { EssayGradeDraft, EssayGradeItem };
