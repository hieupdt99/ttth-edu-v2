export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "17.2";
  };
  public: {
    Tables: {
      bulk_import_requests: {
        Row: {
          created_at: string;
          request_key: string;
          response_summary: Json | null;
          status: string;
          teacher_id: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          request_key: string;
          response_summary?: Json | null;
          status?: string;
          teacher_id: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          request_key?: string;
          response_summary?: Json | null;
          status?: string;
          teacher_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "bulk_import_requests_teacher_id_fkey";
            columns: ["teacher_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      classes: {
        Row: {
          created_at: string;
          grade: number;
          id: string;
          name: string;
        };
        Insert: {
          created_at?: string;
          grade: number;
          id?: string;
          name: string;
        };
        Update: {
          created_at?: string;
          grade?: number;
          id?: string;
          name?: string;
        };
        Relationships: [];
      };
      essay_images: {
        Row: {
          created_at: string;
          file_size_bytes: number;
          id: string;
          order_index: number;
          question_id: string;
          storage_path: string;
          submission_id: string;
        };
        Insert: {
          created_at?: string;
          file_size_bytes?: number;
          id?: string;
          order_index?: number;
          question_id: string;
          storage_path: string;
          submission_id: string;
        };
        Update: {
          created_at?: string;
          file_size_bytes?: number;
          id?: string;
          order_index?: number;
          question_id?: string;
          storage_path?: string;
          submission_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "essay_images_question_id_fkey";
            columns: ["question_id"];
            isOneToOne: false;
            referencedRelation: "exam_questions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "essay_images_submission_id_fkey";
            columns: ["submission_id"];
            isOneToOne: false;
            referencedRelation: "exam_submissions";
            referencedColumns: ["id"];
          },
        ];
      };
      exam_questions: {
        Row: {
          correct_answer: string | null;
          created_at: string;
          difficulty: string | null;
          exam_id: string;
          id: string;
          id6_code: string | null;
          image_url: string | null;
          max_points: number;
          options: Json | null;
          order_index: number;
          part_type: string;
          raw_solution: string | null;
          solution_steps: NonNullable<Json>;
          stem: string;
          topic_code: string | null;
        };
        Insert: {
          correct_answer?: string | null;
          created_at?: string;
          difficulty?: string | null;
          exam_id: string;
          id?: string;
          id6_code?: string | null;
          image_url?: string | null;
          max_points?: number;
          options?: Json | null;
          order_index: number;
          part_type: string;
          raw_solution?: string | null;
          solution_steps?: NonNullable<Json>;
          stem: string;
          topic_code?: string | null;
        };
        Update: {
          correct_answer?: string | null;
          created_at?: string;
          difficulty?: string | null;
          exam_id?: string;
          id?: string;
          id6_code?: string | null;
          image_url?: string | null;
          max_points?: number;
          options?: Json | null;
          order_index?: number;
          part_type?: string;
          raw_solution?: string | null;
          solution_steps?: NonNullable<Json>;
          stem?: string;
          topic_code?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "exam_questions_exam_id_fkey";
            columns: ["exam_id"];
            isOneToOne: false;
            referencedRelation: "mock_exams";
            referencedColumns: ["id"];
          },
        ];
      };
      exam_attempt_sessions: {
        Row: {
          attempt_number: number;
          created_at: string;
          exam_id: string;
          id: string;
          started_at: string;
          student_id: string;
          submitted_at: string | null;
        };
        Insert: {
          attempt_number: number;
          created_at?: string;
          exam_id: string;
          id?: string;
          started_at?: string;
          student_id: string;
          submitted_at?: string | null;
        };
        Update: {
          attempt_number?: number;
          created_at?: string;
          exam_id?: string;
          id?: string;
          started_at?: string;
          student_id?: string;
          submitted_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "exam_attempt_sessions_exam_id_fkey";
            columns: ["exam_id"];
            isOneToOne: false;
            referencedRelation: "mock_exams";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "exam_attempt_sessions_student_id_fkey";
            columns: ["student_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      exam_submissions: {
        Row: {
          answers: NonNullable<Json>;
          attempt_number: number;
          auto_score: number;
          auto_submit_reason: string | null;
          client_submission_key: string | null;
          essay_grades: NonNullable<Json>;
          essay_images_cleaned: boolean;
          essay_score: number;
          exam_id: string;
          focus_logs: NonNullable<Json>;
          graded_at: string | null;
          id: string;
          started_at: string;
          status: string;
          student_id: string;
          submitted_at: string;
          tab_switch_count: number;
          total_away_seconds: number;
          total_score: number;
          updated_at: string;
        };
        Insert: {
          answers?: NonNullable<Json>;
          attempt_number?: number;
          auto_score?: number;
          auto_submit_reason?: string | null;
          client_submission_key?: string | null;
          essay_grades?: NonNullable<Json>;
          essay_images_cleaned?: boolean;
          essay_score?: number;
          exam_id: string;
          focus_logs?: NonNullable<Json>;
          graded_at?: string | null;
          id?: string;
          started_at: string;
          status?: string;
          student_id: string;
          submitted_at?: string;
          tab_switch_count?: number;
          total_away_seconds?: number;
          total_score?: number;
          updated_at?: string;
        };
        Update: {
          answers?: NonNullable<Json>;
          attempt_number?: number;
          auto_score?: number;
          auto_submit_reason?: string | null;
          client_submission_key?: string | null;
          essay_grades?: NonNullable<Json>;
          essay_images_cleaned?: boolean;
          essay_score?: number;
          exam_id?: string;
          focus_logs?: NonNullable<Json>;
          graded_at?: string | null;
          id?: string;
          started_at?: string;
          status?: string;
          student_id?: string;
          submitted_at?: string;
          tab_switch_count?: number;
          total_away_seconds?: number;
          total_score?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "exam_submissions_exam_id_fkey";
            columns: ["exam_id"];
            isOneToOne: false;
            referencedRelation: "mock_exams";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "exam_submissions_student_id_fkey";
            columns: ["student_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      mock_exams: {
        Row: {
          answer_visibility_after_attempts: number | null;
          answer_visibility_mode: string;
          client_request_key: string | null;
          close_at: string | null;
          created_at: string;
          created_by: string | null;
          duration_minutes: number;
          enable_proctoring: boolean;
          grade: number;
          id: string;
          max_attempts: number | null;
          max_tab_switches: number | null;
          open_at: string | null;
          published_at: string | null;
          scoring_config: NonNullable<Json>;
          source_filename: string | null;
          status: string;
          title: string;
          updated_at: string;
        };
        Insert: {
          answer_visibility_after_attempts?: number | null;
          answer_visibility_mode?: string;
          client_request_key?: string | null;
          close_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          duration_minutes?: number;
          enable_proctoring?: boolean;
          grade: number;
          id?: string;
          max_attempts?: number | null;
          max_tab_switches?: number | null;
          open_at?: string | null;
          published_at?: string | null;
          scoring_config?: NonNullable<Json>;
          source_filename?: string | null;
          status?: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          answer_visibility_after_attempts?: number | null;
          answer_visibility_mode?: string;
          client_request_key?: string | null;
          close_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          duration_minutes?: number;
          enable_proctoring?: boolean;
          grade?: number;
          id?: string;
          max_attempts?: number | null;
          max_tab_switches?: number | null;
          open_at?: string | null;
          published_at?: string | null;
          scoring_config?: NonNullable<Json>;
          source_filename?: string | null;
          status?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "mock_exams_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          class_id: string | null;
          created_at: string;
          full_name: string;
          id: string;
          is_locked: boolean;
          role: string;
          username: string | null;
        };
        Insert: {
          class_id?: string | null;
          created_at?: string;
          full_name: string;
          id: string;
          is_locked?: boolean;
          role: string;
          username?: string | null;
        };
        Update: {
          class_id?: string | null;
          created_at?: string;
          full_name?: string;
          id?: string;
          is_locked?: boolean;
          role?: string;
          username?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "profiles_class_id_fkey";
            columns: ["class_id"];
            isOneToOne: false;
            referencedRelation: "classes";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      claim_bulk_import_request: {
        Args: {
          p_request_key: string;
          p_stale_seconds?: number;
          p_teacher_id: string;
        };
        Returns: {
          action: string;
          response_summary: Json | null;
        }[];
      };
      cleanup_graded_essay_batch: {
        Args: {
          p_batch_limit?: number;
          p_mode?: string;
          p_older_than_days?: number;
        };
        Returns: {
          cleaned_submissions: number;
          deleted_images: number;
          freed_bytes: number;
          has_more: boolean;
          storage_paths: string[];
        }[];
      };
      create_exam_with_questions_atomic: {
        Args: {
          p_client_request_key?: string | null;
          p_exam: Json;
          p_questions?: Json;
        };
        Returns: {
          created_at: string;
          deduplicated: boolean;
          grade: number;
          id: string;
          status: string;
          title: string;
        }[];
      };
      delete_submission_atomic: {
        Args: {
          p_submission_id: string;
        };
        Returns: {
          attempt_number: number | null;
          deleted: boolean;
          exam_id: string | null;
          storage_paths: string[];
          student_id: string | null;
        }[];
      };
      find_existing_student_name_class_matches: {
        Args: {
          p_pairs: Json;
        };
        Returns: {
          class_id: string | null;
          existing_count: number;
          normalized_full_name: string;
        }[];
      };
      find_existing_usernames_by_prefixes: {
        Args: {
          p_exact_usernames?: string[];
          p_prefixes?: string[];
        };
        Returns: string[];
      };
      get_active_exam_sessions: {
        Args: {
          p_exam_id: string;
          p_grace_seconds?: number;
          p_now?: string;
        };
        Returns: {
          attempt_number: number;
          class_name: string;
          id: string;
          started_at: string;
          student_id: string;
          student_name: string;
          username: string;
        }[];
      };
      get_class_student_counts: {
        Args: Record<PropertyKey, never>;
        Returns: {
          class_id: string | null;
          locked_count: number;
          student_count: number;
        }[];
      };
      get_essay_db_storage_stats: {
        Args: Record<PropertyKey, never>;
        Returns: {
          db_used_bytes: number;
          graded_bytes: number;
          graded_image_count: number;
          graded_submissions_with_images_count: number;
          image_count: number;
        }[];
      };
      get_essay_storage_overview: {
        Args: {
          p_min_age_minutes?: number;
        };
        Returns: {
          active_draft_bytes: number;
          active_draft_count: number;
          orphan_bytes: number;
          orphan_count: number;
          total_storage_bytes: number;
          total_storage_objects: number;
        }[];
      };
      get_exam_full_stats_summary: {
        Args: {
          p_exam_id: string;
        };
        Returns: {
          avg_score: number | null;
          bucket_0_2: number;
          bucket_2_4: number;
          bucket_4_5: number;
          bucket_5_6_5: number;
          bucket_6_5_8: number;
          bucket_8_9: number;
          bucket_9_10: number;
          exam_max_points: number;
          good_count: number;
          good_rate_pct: number;
          graded_count: number;
          max_score: number | null;
          median_score: number | null;
          min_score: number | null;
          pass_count: number;
          pass_rate_pct: number;
          pending_count: number;
          proctoring_warning_count: number;
          total_submissions: number;
          unique_students: number;
        }[];
      };
      get_exam_list_aggregates: {
        Args: {
          p_exam_ids: string[];
        };
        Returns: {
          avg_score: number | null;
          exam_id: string;
          q_essay: number;
          q_mcq: number;
          q_short_answer: number;
          q_total: number;
          q_true_false: number;
          sub_graded: number;
          sub_pending_essay: number;
          sub_total: number;
          total_points: number;
          warning_count: number;
        }[];
      };
      get_exam_status_counts: {
        Args: Record<PropertyKey, never>;
        Returns: {
          closed_count: number;
          draft_count: number;
          published_count: number;
          total_count: number;
        }[];
      };
      get_exam_submission_class_counts: {
        Args: {
          p_exam_id: string;
        };
        Returns: {
          class_id: string | null;
          class_name: string;
          submission_count: number;
        }[];
      };
      get_exam_submissions_page: {
        Args: {
          p_class_filter?: string;
          p_exam_id: string;
          p_only_pending?: boolean;
          p_page?: number;
          p_page_size?: number;
          p_search?: string;
          p_sort?: string;
        };
        Returns: {
          items: Json;
          total_count: number;
        }[];
      };
      get_student_analytics_summary: {
        Args: {
          p_cutoff?: string | null;
          p_student_id: string;
        };
        Returns: {
          avg_score10: number | null;
          max_score10: number | null;
          min_score10: number | null;
          pass_count: number;
          pass_rate_pct: number | null;
          progress_points: Json;
          total_attempts: number;
        }[];
      };
      get_student_essay_storage_paths: {
        Args: {
          p_student_id: string;
        };
        Returns: string[];
      };
      get_student_submissions_page: {
        Args: {
          p_cutoff?: string | null;
          p_page?: number;
          p_page_size?: number;
          p_student_id: string;
        };
        Returns: {
          items: Json;
          total_count: number;
        }[];
      };
      get_submission_essay_meta: {
        Args: {
          p_exam_ids: string[];
          p_submission_ids: string[];
        };
        Returns: {
          essay_image_count: number;
          has_essay: boolean;
          submission_id: string;
        }[];
      };
      list_orphan_essay_objects: {
        Args: {
          p_limit?: number;
          p_min_age_minutes?: number;
        };
        Returns: {
          created_at: string;
          file_size_bytes: number;
          storage_path: string;
        }[];
      };
      submit_exam_attempt_atomic: {
        Args: {
          p_answers: Json;
          p_attempt_number: number;
          p_auto_score: number;
          p_auto_submit_reason: string | null;
          p_client_submission_key: string | null;
          p_close_grace_seconds?: number;
          p_duration_grace_seconds?: number;
          p_essay_images: Json;
          p_exam_id: string;
          p_focus_logs: Json;
          p_graded_at: string | null;
          p_has_essay_questions: boolean;
          p_session_id: string;
          p_status: string;
          p_student_id: string;
          p_submitted_at: string;
          p_tab_switch_count: number;
          p_total_away_seconds: number;
        };
        Returns: {
          auto_score: number;
          deduplicated: boolean;
          status: string;
          submission_id: string;
          total_score: number;
        }[];
      };
      sync_exam_with_questions_atomic: {
        Args: {
          p_exam_id: string;
          p_exam_patch?: Json;
          p_questions?: Json;
          p_sync_questions?: boolean;
        };
        Returns: {
          exam: Json;
          questions: Json | null;
        }[];
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

// =============================================================================
// Shared Domain Types (Locked contract for Milestones 2–4 /swarm lanes)
// =============================================================================

export type UserRole = "teacher" | "student";
export type GradeLevel = 10 | 11 | 12;
export type ExamStatus = "draft" | "published" | "closed";
export type AnswerVisibilityMode =
  | "after_close"
  | "after_submit"
  | "after_n_attempts";
export type AutoSubmitReason = "time_up" | "tab_switch_limit";
export type QuestionPartType = "mcq" | "true_false" | "short_answer" | "essay";
export type DifficultyLevel = "B" | "H" | "V";
export type SubmissionStatus = "pending_essay" | "graded";

export interface ScoringConfig {
  mcq_points_per_question?: number;
  true_false_points_per_question?: number;
  short_answer_points_per_question?: number;
  essay_total_points?: number;
  total_points?: number;
}

export interface McqOptions {
  A: string;
  B: string;
  C: string;
  D: string;
}

export interface TrueFalseOption {
  id: "a" | "b" | "c" | "d";
  text: string;
  answer: boolean;
}

export interface SolutionStep {
  title: string;
  content: string;
}

export type StudentSafeTrueFalseOption = Omit<TrueFalseOption, "answer">;

export interface EssayGradeDraft {
  suggestedScore: number;
  feedback: string;
  stepNotes?: string[];
  model?: string;
  generatedAt?: string;
}

export interface EssayGradeItem {
  score: number;
  feedback: string;
  aiDraft?: EssayGradeDraft;
}

export interface FocusLogItem {
  leftAt: string;
  returnedAt: string;
  awaySeconds: number;
}

export type ClassRow = Database["public"]["Tables"]["classes"]["Row"];
export type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];
export type MockExamRow = Database["public"]["Tables"]["mock_exams"]["Row"];
export type ExamQuestionRow = Database["public"]["Tables"]["exam_questions"]["Row"];
export type ExamSubmissionRow = Database["public"]["Tables"]["exam_submissions"]["Row"];
export type EssayImageRow = Database["public"]["Tables"]["essay_images"]["Row"];

/**
 * Payload câu hỏi an toàn trả cho học sinh đang làm bài.
 * Tuyệt đối KHÔNG chứa correct_answer, raw_solution, solution_steps, đáp án true/false,
 * hay metadata phân loại nội bộ (topic_code, difficulty, id6_code).
 */
export type StudentSafeQuestion = Omit<
  ExamQuestionRow,
  | "correct_answer"
  | "raw_solution"
  | "solution_steps"
  | "options"
  | "topic_code"
  | "difficulty"
  | "id6_code"
> & {
  options: McqOptions | StudentSafeTrueFalseOption[] | null;
};

export type Tables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Row"];
export type TablesInsert<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Insert"];
export type TablesUpdate<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Update"];
