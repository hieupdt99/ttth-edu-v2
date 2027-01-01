import type {
  AnswerVisibilityMode,
  AutoSubmitReason,
  DifficultyLevel,
  EssayGradeDraft,
  EssayGradeItem,
  ExamStatus,
  FocusLogItem,
  Json,
  McqOptions,
  QuestionPartType,
  ScoringConfig,
  SolutionStep,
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

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface ExamStatusCounts {
  draft: number;
  published: number;
  closed: number;
  published_or_closed: number;
  all: number;
}

export interface ExamOptionItem {
  id: string;
  title: string;
  grade: number;
  status: ExamStatus;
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
  max_tab_switches: number | null;
  answer_visibility_mode: AnswerVisibilityMode;
  answer_visibility_after_attempts: number | null;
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
  solution_steps: SolutionStep[];
  ai_warning?: string | null;
  pdf_page_hint?: number | null;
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
  has_essay: boolean;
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
    auto_submit_reason?: AutoSubmitReason | null;
    focus_logs: FocusLogItem[];
    essay_images_cleaned: boolean;
    started_at: string;
    submitted_at: string;
    graded_at: string | null;
    updated_at: string;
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
      max_tab_switches?: number | null;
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
  pendingRemainingCount?: number;
  prevSubmissionId?: string | null;
  nextSubmissionId?: string | null;
  examMaxPoints?: number;
  score10?: number;
  durationSeconds?: number;
  submissionIndex?: number;
  totalExamSubmissions?: number;
}

export interface WeakTopicItem {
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

export interface ScoreBucketItem {
  key: string;
  label: string;
  min: number;
  max: number;
  count: number;
  pct: number;
  isPass: boolean;
}

export interface ActiveExamSessionItem {
  id: string;
  student_id: string;
  student_name: string;
  username: string;
  class_name: string;
  attempt_number: number;
  started_at: string;
  elapsed_seconds: number;
  remaining_seconds: number;
  tab_switch_count: number;
}

export interface StudentProgressPoint {
  submissionId: string;
  examId: string;
  examTitle: string;
  submittedAt: string;
  dateLabel: string;
  score10: number;
  rawScore: number;
  maxScore: number;
  status: SubmissionStatus;
}

export interface StudentSubmissionHistoryItem {
  id: string;
  exam_id: string;
  exam_title: string;
  exam_grade: number | null;
  attempt_number: number;
  status: SubmissionStatus;
  has_essay: boolean;
  auto_score: number;
  essay_score: number;
  total_score: number;
  max_score: number;
  score10: number;
  duration_seconds: number;
  tab_switch_count: number;
  total_away_seconds: number;
  started_at: string;
  submitted_at: string;
  graded_at: string | null;
}

export interface StudentAnalyticsPayload {
  student: {
    id: string;
    full_name: string;
    username: string | null;
    class_id: string | null;
    is_locked: boolean;
    created_at: string;
    class: { id: string; name: string; grade: number } | null;
  };
  range: "7d" | "30d" | "all";
  kpi: {
    totalAttempts: number;
    avgScore10: number | null;
    maxScore10: number | null;
    minScore10: number | null;
    passCount: number;
    passRatePct: number | null;
  };
  progressPoints: StudentProgressPoint[];
  topWeakTopics: WeakTopicItem[];
  submissions: StudentSubmissionHistoryItem[];
}

export interface ExamStatsPayload {
  exam: {
    id: string;
    title: string;
    grade: number;
    duration_minutes: number;
    status: ExamStatus;
    enable_proctoring: boolean;
    max_tab_switches: number | null;
    answer_visibility_mode: AnswerVisibilityMode;
    answer_visibility_after_attempts: number | null;
    max_attempts: number | null;
    open_at: string | null;
    close_at: string | null;
    question_counts: {
      total: number;
      mcq: number;
      true_false: number;
      short_answer: number;
      essay: number;
      totalPoints: number;
    };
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
    passCount: number;
    passRatePct: number;
    goodCount: number;
    goodRatePct: number;
    proctoringWarningCount: number;
  };
  buckets: ScoreBucketItem[];
  topWeakTopics: WeakTopicItem[];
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
  activeSessions: ActiveExamSessionItem[];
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
    class_id: string | null;
    class_name: string;
    attempt_number: number;
    status: SubmissionStatus;
    auto_score: number;
    essay_score: number;
    total_score: number;
    score10: number;
    duration_seconds: number;
    tab_switch_count: number;
    total_away_seconds: number;
    started_at: string;
    submitted_at: string;
    graded_at: string | null;
  }>;
  serverNow: string;
}

export type { EssayGradeDraft, EssayGradeItem };
