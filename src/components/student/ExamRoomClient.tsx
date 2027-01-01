"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Flag,
  Grid2x2,
  Loader2,
  Send,
  ShieldAlert,
  X,
} from "lucide-react";
import { MathRenderer } from "@/components/math/MathRenderer";
import { useModalBehavior } from "@/components/ui/useModalBehavior";
import { createClient } from "@/lib/supabase/client";
import type {
  FocusLogItem,
  McqOptions,
  StudentSafeQuestion,
  StudentSafeTrueFalseOption,
} from "@/types/database";
import { EssayImageUploader } from "./EssayImageUploader";
import { formatCountdown } from "./imageUtils";
import {
  getDraftStorageKey,
  PART_TYPE_LABELS,
  type DraftEssayImageMeta,
  type ExamDraftPayload,
  type ExamLoadResponse,
  type StudentAnswersMap,
  type UploadedEssayImage,
} from "./types";

const MAX_FILE_PICKER_PAUSE_MS = 120_000;
const AUTO_SUBMIT_UPLOAD_WAIT_MS = 45_000;
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9_-]{8,128}$/;

function generateIdempotencyKey(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

interface ExamRoomClientProps {
  examId: string;
}

const PART_ORDER: Array<"mcq" | "true_false" | "short_answer" | "essay"> = [
  "mcq",
  "true_false",
  "short_answer",
  "essay",
];

function isQuestionAnswered(
  q: StudentSafeQuestion,
  answers: StudentAnswersMap,
  essayImages: Record<string, UploadedEssayImage[]>,
): boolean {
  if (q.part_type === "mcq") {
    const val = answers[q.id];
    return typeof val === "string" && /^[ABCD]$/.test(val);
  }
  if (q.part_type === "true_false") {
    const val = answers[q.id];
    if (!val || typeof val !== "object") return false;
    const tfOptions = Array.isArray(q.options) ? q.options : [];
    return (
      tfOptions.length > 0 &&
      tfOptions.every((opt) => typeof val[opt.id] === "boolean")
    );
  }
  if (q.part_type === "short_answer") {
    const val = answers[q.id];
    return typeof val === "string" && val.trim().length > 0;
  }
  if (q.part_type === "essay") {
    const list = essayImages[q.id] ?? [];
    return list.some((img) => img.status === "uploaded" && img.storagePath);
  }
  return false;
}

function isQuestionPartiallyAnswered(
  q: StudentSafeQuestion,
  answers: StudentAnswersMap,
): boolean {
  if (q.part_type !== "true_false") return false;
  const val = answers[q.id];
  if (!val || typeof val !== "object") return false;
  const count = Object.values(val).filter((v) => typeof v === "boolean").length;
  const tfOptions = Array.isArray(q.options) ? q.options : [];
  return count > 0 && count < tfOptions.length;
}

export function ExamRoomClient({ examId }: ExamRoomClientProps) {
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [examData, setExamData] = useState<ExamLoadResponse | null>(null);

  const [startedAt, setStartedAt] = useState<string>("");
  const [answers, setAnswers] = useState<StudentAnswersMap>({});
  const [flaggedIds, setFlaggedIds] = useState<string[]>([]);
  const [lastDraftSavedAt, setLastDraftSavedAt] = useState<string | null>(null);
  const [essayImages, setEssayImages] = useState<
    Record<string, UploadedEssayImage[]>
  >({});

  // Proctoring state
  const [tabSwitchCount, setTabSwitchCount] = useState(0);
  const [totalAwaySeconds, setTotalAwaySeconds] = useState(0);
  const [focusLogs, setFocusLogs] = useState<FocusLogItem[]>([]);
  const [awayNotice, setAwayNotice] = useState<string | null>(null);

  // Timer & UI state
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);
  const [showMobilePalette, setShowMobilePalette] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [autoSubmitting, setAutoSubmitting] = useState(false);
  const [autoSubmitReasonState, setAutoSubmitReasonState] = useState<
    "time_up" | "tab_switch_limit" | null
  >(null);
  const [waitingUploadsOnAutoSubmit, setWaitingUploadsOnAutoSubmit] =
    useState(false);

  useModalBehavior(showMobilePalette, () => setShowMobilePalette(false));
  useModalBehavior(
    showConfirmModal,
    () => setShowConfirmModal(false),
    submitting,
  );

  // Refs for stable event listeners & proctoring file-picker pause
  const draftLoadedRef = useRef(false);
  const idempotencyKeyRef = useRef<string>("");
  const isFilePickerOpenRef = useRef(false);
  const filePickerOpenedAtRef = useRef<number | null>(null);
  const filePickerGraceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const filePickerMaxTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const awayStartRef = useRef<number | null>(null);
  const hasSubmittedRef = useRef(false);
  const hasAutoSubmittedRef = useRef(false);

  const answersRef = useRef(answers);
  const essayImagesRef = useRef(essayImages);
  const startedAtRef = useRef(startedAt);
  const tabSwitchCountRef = useRef(tabSwitchCount);
  const totalAwaySecondsRef = useRef(totalAwaySeconds);
  const focusLogsRef = useRef(focusLogs);

  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);
  useEffect(() => {
    essayImagesRef.current = essayImages;
  }, [essayImages]);
  useEffect(() => {
    startedAtRef.current = startedAt;
  }, [startedAt]);
  useEffect(() => {
    tabSwitchCountRef.current = tabSwitchCount;
  }, [tabSwitchCount]);
  useEffect(() => {
    totalAwaySecondsRef.current = totalAwaySeconds;
  }, [totalAwaySeconds]);
  useEffect(() => {
    focusLogsRef.current = focusLogs;
  }, [focusLogs]);

  // Clear file picker timers on unmount
  useEffect(() => {
    return () => {
      if (filePickerGraceTimeoutRef.current) {
        clearTimeout(filePickerGraceTimeoutRef.current);
      }
      if (filePickerMaxTimeoutRef.current) {
        clearTimeout(filePickerMaxTimeoutRef.current);
      }
    };
  }, []);

  // Load exam & restore localStorage draft
  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setLoadError(null);
      try {
        const res = await fetch(`/api/student/exams/${examId}`, {
          cache: "no-store",
        });
        const payload = (await res.json()) as ExamLoadResponse & {
          error?: string;
        };

        if (!res.ok) {
          if (!cancelled) {
            setLoadError(payload.error ?? "Không thể tải đề thi.");
          }
          return;
        }

        if (cancelled) return;

        const offset = Date.parse(payload.serverNow) - Date.now();
        setClockOffsetMs(Number.isFinite(offset) ? offset : 0);

        // Always use server-authoritative startedAt for this attempt
        const authoritativeStartedAt =
          payload.attemptStartedAt || payload.serverNow;
        let restoredAnswers: StudentAnswersMap = {};
        let restoredFlaggedIds: string[] = [];
        let restoredEssayImages: Record<string, UploadedEssayImage[]> = {};
        let restoredSwitches = 0;
        let restoredAway = 0;
        let restoredLogs: FocusLogItem[] = [];
        let restoredIdempotencyKey = generateIdempotencyKey();
        const requiredPrefix = `${examId}/${payload.student.id}/`;
        const pathsToSign: string[] = [];

        const draftKey = getDraftStorageKey(examId, payload.student.id);
        try {
          const rawDraft = window.localStorage.getItem(draftKey);
          if (rawDraft) {
            const parsed = JSON.parse(rawDraft) as Partial<ExamDraftPayload>;
            const attemptMatches =
              !parsed.attemptNumber ||
              parsed.attemptNumber === payload.attemptNumber;

            if (attemptMatches) {
              if (
                typeof parsed.idempotencyKey === "string" &&
                IDEMPOTENCY_KEY_REGEX.test(parsed.idempotencyKey.trim())
              ) {
                restoredIdempotencyKey = parsed.idempotencyKey.trim();
              }
              if (parsed.answers && typeof parsed.answers === "object") {
                restoredAnswers = parsed.answers;
              }
              if (Array.isArray(parsed.flaggedQuestionIds)) {
                restoredFlaggedIds = parsed.flaggedQuestionIds.filter(
                  (id): id is string => typeof id === "string" && id.length > 0,
                );
              }
              if (
                parsed.essayImages &&
                typeof parsed.essayImages === "object"
              ) {
                const nextEssayMap: Record<string, UploadedEssayImage[]> = {};
                for (const [qId, list] of Object.entries(parsed.essayImages)) {
                  if (!Array.isArray(list)) continue;
                  const validItems: UploadedEssayImage[] = [];
                  for (const meta of list) {
                    if (
                      meta &&
                      typeof meta.storagePath === "string" &&
                      meta.storagePath.startsWith(requiredPrefix) &&
                      !meta.storagePath.includes("..")
                    ) {
                      pathsToSign.push(meta.storagePath);
                      validItems.push({
                        localId:
                          typeof meta.localId === "string" && meta.localId
                            ? meta.localId
                            : crypto.randomUUID(),
                        questionId: qId,
                        storagePath: meta.storagePath,
                        fileSizeBytes:
                          typeof meta.fileSizeBytes === "number" &&
                          Number.isFinite(meta.fileSizeBytes)
                            ? meta.fileSizeBytes
                            : 0,
                        previewUrl: null,
                        blob: null,
                        status: "uploaded",
                      });
                    }
                  }
                  if (validItems.length > 0) {
                    nextEssayMap[qId] = validItems;
                  }
                }
                restoredEssayImages = nextEssayMap;
              }
              if (
                typeof parsed.tabSwitchCount === "number" &&
                Number.isFinite(parsed.tabSwitchCount)
              ) {
                restoredSwitches = Math.max(0, Math.round(parsed.tabSwitchCount));
              }
              if (
                typeof parsed.totalAwaySeconds === "number" &&
                Number.isFinite(parsed.totalAwaySeconds)
              ) {
                restoredAway = Math.max(0, Math.round(parsed.totalAwaySeconds));
              }
              if (Array.isArray(parsed.focusLogs)) {
                restoredLogs = parsed.focusLogs;
              }
            }
          }
        } catch {
          // Bỏ qua lỗi đọc localStorage nếu bị khóa
        }

        idempotencyKeyRef.current = restoredIdempotencyKey;
        setExamData(payload);
        setStartedAt(authoritativeStartedAt);
        setAnswers(restoredAnswers);
        setFlaggedIds(restoredFlaggedIds);
        setEssayImages(restoredEssayImages);
        setTabSwitchCount(restoredSwitches);
        setTotalAwaySeconds(restoredAway);
        setFocusLogs(restoredLogs);
        if (payload.questions.length > 0) {
          setActiveQuestionId(payload.questions[0].id);
        }
        draftLoadedRef.current = true;

        // Best-effort hydrate signed preview URLs for restored essay images after F5
        if (pathsToSign.length > 0) {
          void (async () => {
            try {
              const supabase = createClient();
              const { data: signedList } = await supabase.storage
                .from("essay-submissions")
                .createSignedUrls(pathsToSign, 3600);
              if (!signedList || cancelled) return;
              const signedMap = new Map<string, string>();
              for (const item of signedList) {
                if (item.path && item.signedUrl) {
                  signedMap.set(item.path, item.signedUrl);
                }
              }
              if (signedMap.size === 0) return;
              setEssayImages((prev) => {
                const updated: Record<string, UploadedEssayImage[]> = {};
                for (const [qId, items] of Object.entries(prev)) {
                  updated[qId] = items.map((img) =>
                    !img.previewUrl &&
                    img.storagePath &&
                    signedMap.has(img.storagePath)
                      ? { ...img, previewUrl: signedMap.get(img.storagePath)! }
                      : img,
                  );
                }
                return updated;
              });
            } catch {
              // Keep placeholder cards if signed URL fetch fails
            }
          })();
        }
      } catch {
        if (!cancelled) {
          setLoadError("Lỗi kết nối mạng khi tải đề thi. Vui lòng thử lại.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [examId]);

  // Save draft to localStorage (NO base64 images — only uploaded metadata)
  useEffect(() => {
    if (!examData || !draftLoadedRef.current || hasSubmittedRef.current) return;
    const draftKey = getDraftStorageKey(examId, examData.student.id);
    const essayMetaMap: Record<string, DraftEssayImageMeta[]> = {};
    for (const [qId, list] of Object.entries(essayImages)) {
      const uploadedMeta: DraftEssayImageMeta[] = [];
      list.forEach((img, idx) => {
        if (img.status === "uploaded" && img.storagePath) {
          uploadedMeta.push({
            localId: img.localId,
            questionId: qId,
            storagePath: img.storagePath,
            fileSizeBytes: img.fileSizeBytes,
            orderIndex: idx,
          });
        }
      });
      if (uploadedMeta.length > 0) {
        essayMetaMap[qId] = uploadedMeta;
      }
    }

    const payload: ExamDraftPayload = {
      attemptNumber: examData.attemptNumber,
      idempotencyKey: idempotencyKeyRef.current,
      startedAt,
      answers,
      flaggedQuestionIds: flaggedIds,
      essayImages: essayMetaMap,
      tabSwitchCount,
      totalAwaySeconds,
      focusLogs,
      updatedAt: new Date().toISOString(),
    };
    try {
      window.localStorage.setItem(draftKey, JSON.stringify(payload));
      const savedTime = new Intl.DateTimeFormat("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(new Date());
      setLastDraftSavedAt(savedTime);
    } catch {
      // Ignore quota errors
    }
  }, [
    examId,
    examData,
    startedAt,
    answers,
    flaggedIds,
    essayImages,
    tabSwitchCount,
    totalAwaySeconds,
    focusLogs,
  ]);

  // File picker pause helpers (CRITICAL for mobile essay photo upload)
  const resetFilePickerFlag = useCallback(() => {
    if (filePickerGraceTimeoutRef.current) {
      clearTimeout(filePickerGraceTimeoutRef.current);
      filePickerGraceTimeoutRef.current = null;
    }
    if (filePickerMaxTimeoutRef.current) {
      clearTimeout(filePickerMaxTimeoutRef.current);
      filePickerMaxTimeoutRef.current = null;
    }
    isFilePickerOpenRef.current = false;
    filePickerOpenedAtRef.current = null;
  }, []);

  const scheduleFilePickerReset = useCallback(
    (delayMs = 800) => {
      if (filePickerGraceTimeoutRef.current) {
        clearTimeout(filePickerGraceTimeoutRef.current);
      }
      filePickerGraceTimeoutRef.current = setTimeout(() => {
        resetFilePickerFlag();
      }, delayMs);
    },
    [resetFilePickerFlag],
  );

  const handleFilePickerOpen = useCallback(() => {
    if (filePickerGraceTimeoutRef.current) {
      clearTimeout(filePickerGraceTimeoutRef.current);
      filePickerGraceTimeoutRef.current = null;
    }
    if (filePickerMaxTimeoutRef.current) {
      clearTimeout(filePickerMaxTimeoutRef.current);
      filePickerMaxTimeoutRef.current = null;
    }
    isFilePickerOpenRef.current = true;
    filePickerOpenedAtRef.current = Date.now();
    awayStartRef.current = null;

    // Hard safety cap so proctoring can never stay permanently paused on iOS/WebView Cancel
    filePickerMaxTimeoutRef.current = setTimeout(() => {
      resetFilePickerFlag();
      if (document.visibilityState === "hidden" && awayStartRef.current === null) {
        awayStartRef.current = Date.now();
      }
    }, MAX_FILE_PICKER_PAUSE_MS);
  }, [resetFilePickerFlag]);

  const handleFilePickerClose = useCallback(() => {
    scheduleFilePickerReset(800);
  }, [scheduleFilePickerReset]);

  const maxTabSwitches = useMemo(() => {
    if (!examData?.exam.enable_proctoring) return null;
    const raw = examData.exam.max_tab_switches;
    return typeof raw === "number" && Number.isInteger(raw) && raw > 0
      ? raw
      : null;
  }, [examData?.exam.enable_proctoring, examData?.exam.max_tab_switches]);

  // Submit handler
  const performSubmit = useCallback(
    async (reason: "manual" | "time_up" | "tab_switch_limit") => {
      if (!examData || hasSubmittedRef.current) return;
      const isAuto = reason !== "manual";
      hasSubmittedRef.current = true;
      setSubmitting(true);
      setSubmitError(null);
      if (isAuto) {
        setAutoSubmitting(true);
        setAutoSubmitReasonState(reason);
      }

      // If auto-submitting while essay images are still compressing/uploading,
      // wait briefly inside the server grace window before sending the final payload.
      if (isAuto) {
        const waitStart = Date.now();
        const hasPendingUploads = () =>
          Object.values(essayImagesRef.current)
            .flat()
            .some(
              (img) =>
                img.status === "compressing" || img.status === "uploading",
            );

        if (hasPendingUploads()) {
          setWaitingUploadsOnAutoSubmit(true);
          while (
            hasPendingUploads() &&
            Date.now() - waitStart < AUTO_SUBMIT_UPLOAD_WAIT_MS
          ) {
            await new Promise((resolve) => setTimeout(resolve, 300));
          }
          setWaitingUploadsOnAutoSubmit(false);
        }
      }

      const uploadedImagesPayload: Array<{
        questionId: string;
        storagePath: string;
        fileSizeBytes: number;
        orderIndex: number;
      }> = [];

      for (const q of examData.questions) {
        if (q.part_type !== "essay") continue;
        const list = essayImagesRef.current[q.id] ?? [];
        list.forEach((img, idx) => {
          if (img.status === "uploaded" && img.storagePath) {
            uploadedImagesPayload.push({
              questionId: q.id,
              storagePath: img.storagePath,
              fileSizeBytes: img.fileSizeBytes,
              orderIndex: idx,
            });
          }
        });
      }

      if (!IDEMPOTENCY_KEY_REGEX.test(idempotencyKeyRef.current)) {
        idempotencyKeyRef.current = generateIdempotencyKey();
      }

      try {
        const res = await fetch(`/api/student/exams/${examId}/submit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            answers: answersRef.current,
            essayImages: uploadedImagesPayload,
            startedAt: startedAtRef.current,
            idempotencyKey: idempotencyKeyRef.current,
            tabSwitchCount: tabSwitchCountRef.current,
            totalAwaySeconds: totalAwaySecondsRef.current,
            focusLogs: focusLogsRef.current,
            ...(isAuto ? { autoSubmitReason: reason } : {}),
          }),
        });

        const data = (await res.json()) as {
          submissionId?: string;
          error?: string;
        };

        if (!res.ok || !data.submissionId) {
          hasSubmittedRef.current = false;
          setSubmitting(false);
          setAutoSubmitting(false);
          setAutoSubmitReasonState(null);
          setSubmitError(data.error ?? "Nộp bài thất bại. Vui lòng thử lại.");
          return;
        }

        // Xóa nháp localStorage ngay khi nộp thành công
        try {
          window.localStorage.removeItem(
            getDraftStorageKey(examId, examData.student.id),
          );
        } catch {
          // Ignore storage error
        }

        router.replace(`/student/submissions/${data.submissionId}`);
      } catch {
        hasSubmittedRef.current = false;
        setSubmitting(false);
        setAutoSubmitting(false);
        setAutoSubmitReasonState(null);
        setSubmitError(
          "Lỗi mạng khi nộp bài. Đáp án đã được lưu nháp, vui lòng thử lại.",
        );
      }
    },
    [examData, examId, router],
  );

  // If a restored draft already reached max_tab_switches, auto-submit immediately
  useEffect(() => {
    if (
      !examData ||
      !draftLoadedRef.current ||
      maxTabSwitches === null ||
      hasAutoSubmittedRef.current ||
      hasSubmittedRef.current
    ) {
      return;
    }
    if (tabSwitchCountRef.current >= maxTabSwitches) {
      hasAutoSubmittedRef.current = true;
      setAwayNotice(
        `Bạn đã rời màn hình ${tabSwitchCountRef.current} / ${maxTabSwitches} lần — đã chạm giới hạn cho phép. Hệ thống đang tự động nộp bài...`,
      );
      void performSubmit("tab_switch_limit");
    }
  }, [examData, maxTabSwitches, performSubmit]);

  // Countdown timer: min(startedAt + duration_minutes, close_at)
  useEffect(() => {
    if (!examData || !startedAt) return;

    const durationDeadline =
      Date.parse(startedAt) + examData.exam.duration_minutes * 60_000;
    const closeDeadline = examData.exam.close_at
      ? Date.parse(examData.exam.close_at)
      : Infinity;
    const deadlineMs = Math.min(durationDeadline, closeDeadline);

    const tick = () => {
      const nowServerMs = Date.now() + clockOffsetMs;
      const diffSec = Math.max(0, Math.ceil((deadlineMs - nowServerMs) / 1000));
      setRemainingSeconds(diffSec);

      if (diffSec === 0 && !hasAutoSubmittedRef.current && !hasSubmittedRef.current) {
        hasAutoSubmittedRef.current = true;
        void performSubmit("time_up");
      }
    };

    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [examData, startedAt, clockOffsetMs, performSubmit]);

  // Anti-cheat proctoring (only when enable_proctoring === true)
  useEffect(() => {
    if (!examData?.exam.enable_proctoring) return;

    const recordLeave = () => {
      if (hasSubmittedRef.current) return;
      if (isFilePickerOpenRef.current) return;
      if (awayStartRef.current === null) {
        awayStartRef.current = Date.now();
      }
    };

    const recordReturn = () => {
      if (hasSubmittedRef.current) return;

      if (isFilePickerOpenRef.current) {
        awayStartRef.current = null;
        scheduleFilePickerReset(800);
        return;
      }

      if (awayStartRef.current === null) return;

      const leftMs = awayStartRef.current;
      const returnedMs = Date.now();
      awayStartRef.current = null;

      const awaySeconds = Math.round((returnedMs - leftMs) / 1000);
      if (awaySeconds < 3) return;

      const logItem: FocusLogItem = {
        leftAt: new Date(leftMs).toISOString(),
        returnedAt: new Date(returnedMs).toISOString(),
        awaySeconds,
      };

      // Update refs synchronously BEFORE calling performSubmit so the final leave is never dropped
      const nextCount = tabSwitchCountRef.current + 1;
      const nextAway = totalAwaySecondsRef.current + awaySeconds;
      const nextLogs = [...focusLogsRef.current, logItem];
      tabSwitchCountRef.current = nextCount;
      totalAwaySecondsRef.current = nextAway;
      focusLogsRef.current = nextLogs;

      setTabSwitchCount(nextCount);
      setTotalAwaySeconds(nextAway);
      setFocusLogs(nextLogs);

      if (maxTabSwitches !== null) {
        if (nextCount >= maxTabSwitches) {
          setAwayNotice(
            `Bạn đã rời màn hình ${nextCount} / ${maxTabSwitches} lần — đã chạm giới hạn cho phép. Hệ thống đang tự động nộp bài...`,
          );
          if (!hasAutoSubmittedRef.current && !hasSubmittedRef.current) {
            hasAutoSubmittedRef.current = true;
            void performSubmit("tab_switch_limit");
          }
          return;
        }
        setAwayNotice(
          `Bạn đã rời màn hình ${nextCount} / ${maxTabSwitches} lần (vừa rời ${awaySeconds} giây). Đạt ${maxTabSwitches} lần hệ thống sẽ tự động nộp bài.`,
        );
      } else {
        setAwayNotice(
          `Đã ghi nhận rời màn hình ${awaySeconds} giây. Vui lòng giữ nguyên cửa sổ làm bài.`,
        );
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        recordLeave();
      } else if (document.visibilityState === "visible") {
        recordReturn();
      }
    };

    const handleBlur = () => {
      recordLeave();
    };

    const handleFocus = () => {
      if (document.visibilityState === "visible") {
        recordReturn();
      }
    };

    const handleUserReturnInteraction = () => {
      if (
        isFilePickerOpenRef.current &&
        document.visibilityState === "visible" &&
        Date.now() - (filePickerOpenedAtRef.current ?? 0) >= 500
      ) {
        scheduleFilePickerReset(250);
      }
    };

    const handlePageShow = () => {
      if (isFilePickerOpenRef.current) {
        scheduleFilePickerReset(400);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("pageshow", handlePageShow);
    window.addEventListener("pointerdown", handleUserReturnInteraction, {
      passive: true,
    });
    window.addEventListener("touchstart", handleUserReturnInteraction, {
      passive: true,
    });
    window.addEventListener("keydown", handleUserReturnInteraction);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("pageshow", handlePageShow);
      window.removeEventListener("pointerdown", handleUserReturnInteraction);
      window.removeEventListener("touchstart", handleUserReturnInteraction);
      window.removeEventListener("keydown", handleUserReturnInteraction);
    };
  }, [
    examData?.exam.enable_proctoring,
    maxTabSwitches,
    performSubmit,
    scheduleFilePickerReset,
  ]);

  // Warn before accidental tab close while doing exam
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasSubmittedRef.current || !examData) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [examData]);

  // Answer updaters
  const handleSelectMcq = useCallback((questionId: string, option: string) => {
    setAnswers((prev) => ({ ...prev, [questionId]: option }));
    setActiveQuestionId(questionId);
  }, []);

  const handleSelectTrueFalse = useCallback(
    (questionId: string, itemId: "a" | "b" | "c" | "d", value: boolean) => {
      setAnswers((prev) => {
        const current = prev[questionId];
        const map =
          current && typeof current === "object" ? { ...current } : {};
        map[itemId] = value;
        return { ...prev, [questionId]: map };
      });
      setActiveQuestionId(questionId);
    },
    [],
  );

  const handleShortAnswerChange = useCallback(
    (questionId: string, value: string) => {
      setAnswers((prev) => ({ ...prev, [questionId]: value }));
      setActiveQuestionId(questionId);
    },
    [],
  );

  const handleToggleFlag = useCallback((questionId: string) => {
    setFlaggedIds((prev) =>
      prev.includes(questionId)
        ? prev.filter((id) => id !== questionId)
        : [...prev, questionId],
    );
  }, []);

  const handleEssayImagesChange = useCallback(
    (
      questionId: string,
      updater: (prev: UploadedEssayImage[]) => UploadedEssayImage[],
    ) => {
      setEssayImages((prev) => ({
        ...prev,
        [questionId]: updater(prev[questionId] ?? []),
      }));
      setActiveQuestionId(questionId);
    },
    [],
  );

  const groupedQuestions = useMemo(() => {
    if (!examData) return [];
    const groups: Array<{
      partType: (typeof PART_ORDER)[number];
      label: string;
      items: Array<{ question: StudentSafeQuestion; displayNumber: number }>;
    }> = [];

    for (const partType of PART_ORDER) {
      const partQuestions = examData.questions.filter(
        (q) => q.part_type === partType,
      );
      if (partQuestions.length === 0) continue;
      groups.push({
        partType,
        label: PART_TYPE_LABELS[partType],
        items: partQuestions.map((q, idx) => ({
          question: q,
          displayNumber: idx + 1,
        })),
      });
    }
    return groups;
  }, [examData]);

  const flaggedSet = useMemo(() => new Set(flaggedIds), [flaggedIds]);

  const stats = useMemo(() => {
    if (!examData) {
      return {
        total: 0,
        answered: 0,
        unansweredItems: [] as Array<{ id: string; label: string }>,
        flaggedItems: [] as Array<{ id: string; label: string }>,
        uploadedEssayCount: 0,
        uploadingImageCount: 0,
        isUploadingImages: false,
        hasFailedImages: false,
      };
    }

    let answered = 0;
    const unansweredItems: Array<{ id: string; label: string }> = [];
    const flaggedItems: Array<{ id: string; label: string }> = [];

    for (const group of groupedQuestions) {
      const prefix =
        group.partType === "mcq"
          ? "I"
          : group.partType === "true_false"
            ? "II"
            : group.partType === "short_answer"
              ? "III"
              : "IV";
      for (const item of group.items) {
        const label = `${prefix}.${item.displayNumber}`;
        if (isQuestionAnswered(item.question, answers, essayImages)) {
          answered += 1;
        } else {
          unansweredItems.push({ id: item.question.id, label });
        }
        if (flaggedSet.has(item.question.id)) {
          flaggedItems.push({ id: item.question.id, label });
        }
      }
    }

    const allImages = Object.values(essayImages).flat();
    const uploadedEssayCount = allImages.filter(
      (img) => img.status === "uploaded" && img.storagePath,
    ).length;
    const uploadingImageCount = allImages.filter(
      (img) => img.status === "compressing" || img.status === "uploading",
    ).length;
    const isUploadingImages = uploadingImageCount > 0;
    const hasFailedImages = allImages.some((img) => img.status === "error");

    return {
      total: examData.questions.length,
      answered,
      unansweredItems,
      flaggedItems,
      uploadedEssayCount,
      uploadingImageCount,
      isUploadingImages,
      hasFailedImages,
    };
  }, [examData, groupedQuestions, answers, essayImages, flaggedSet]);

  function scrollToQuestion(questionId: string) {
    setActiveQuestionId(questionId);
    setShowMobilePalette(false);
    const el = document.getElementById(`question-${questionId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-center">
        <Loader2
          className="h-8 w-8 animate-spin text-secondary"
          aria-hidden="true"
        />
        <p className="text-sm font-medium text-muted-foreground">
          Đang tải đề thi thử...
        </p>
      </div>
    );
  }

  if (loadError || !examData) {
    return (
      <div className="mx-auto max-w-lg rounded-xl border border-border bg-card p-8 text-center">
        <AlertTriangle
          className="mx-auto mb-3 h-8 w-8 text-warning"
          aria-hidden="true"
        />
        <h1 className="text-lg font-bold text-foreground">
          Không thể mở phòng thi
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {loadError ?? "Đề thi không tồn tại hoặc đã đóng."}
        </p>
        <Link
          href="/student"
          className="mt-5 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary hover:bg-primary-hover"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Quay lại danh sách đề
        </Link>
      </div>
    );
  }

  const timerUrgent = remainingSeconds !== null && remainingSeconds <= 60;
  const timerWarning =
    remainingSeconds !== null && remainingSeconds > 60 && remainingSeconds <= 300;

  return (
    <div className="space-y-4 pb-20 lg:pb-8">
      {/* Compact exam header bar */}
      <div className="sticky top-0 z-30 -mx-4 border-b border-border bg-card/95 px-4 py-2.5 backdrop-blur sm:-mx-6 sm:px-6 sm:py-3 lg:mx-0 lg:rounded-xl lg:border">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-bold text-foreground sm:text-lg">
              {examData.exam.title}
            </h1>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground sm:gap-x-3 sm:text-xs">
              <span>
                Đã làm{" "}
                <strong className="font-mono tabular-nums text-foreground">
                  {stats.answered}/{stats.total}
                </strong>{" "}
                câu
              </span>
              {stats.flaggedItems.length > 0 && (
                <span className="inline-flex items-center gap-1 font-medium text-warning">
                  <Flag className="h-3 w-3 fill-warning/30" aria-hidden="true" />
                  <span className="font-mono tabular-nums">
                    {stats.flaggedItems.length}
                  </span>
                </span>
              )}
              <span>Lần thi #{examData.attemptNumber}</span>
              {stats.isUploadingImages ? (
                <span className="inline-flex items-center gap-1 font-medium text-secondary">
                  <Loader2
                    className="h-3 w-3 animate-spin"
                    aria-hidden="true"
                  />
                  Đang tải {stats.uploadingImageCount} ảnh...
                </span>
              ) : lastDraftSavedAt ? (
                <span className="inline-flex items-center gap-1 text-success">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  <span>
                    Đã lưu nháp{" "}
                    <span className="font-mono tabular-nums">
                      {lastDraftSavedAt}
                    </span>
                  </span>
                </span>
              ) : null}
              {examData.exam.enable_proctoring && (
                <span
                  className={`inline-flex items-center gap-1 font-medium ${
                    tabSwitchCount > 0 ? "text-warning" : "text-muted-foreground"
                  }`}
                >
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  {maxTabSwitches !== null
                    ? `Rời màn hình: ${tabSwitchCount} / ${maxTabSwitches} lần`
                    : tabSwitchCount > 0
                      ? `Rời màn hình: ${tabSwitchCount} lần (${totalAwaySeconds}s)`
                      : "Đang giám sát"}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 sm:justify-end">
            <div
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-sm font-semibold tabular-nums sm:px-3 sm:text-base ${
                timerUrgent
                  ? "border-destructive bg-destructive-soft text-destructive"
                  : timerWarning
                    ? "border-warning bg-warning-soft text-warning"
                    : "border-border bg-background text-primary"
              }`}
              aria-live="polite"
            >
              <Clock className="h-4 w-4" aria-hidden="true" />
              {remainingSeconds !== null
                ? formatCountdown(remainingSeconds)
                : "--:--"}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowMobilePalette(true)}
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-border bg-card px-2.5 text-foreground hover:bg-muted lg:hidden"
                aria-label="Mở bảng chọn câu hỏi"
              >
                <Grid2x2 className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setSubmitError(null);
                  setShowConfirmModal(true);
                }}
                disabled={submitting}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-60 sm:px-4 sm:text-sm"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span>Nộp bài</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Away notice banner */}
      {awayNotice && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-warning/40 bg-warning-soft px-4 py-3 text-xs text-warning sm:text-sm"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0"
              aria-hidden="true"
            />
            <span>{awayNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setAwayNotice(null)}
            className="rounded p-0.5 hover:bg-warning/10"
            aria-label="Đóng thông báo"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {submitError && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive-soft px-4 py-3 text-sm text-destructive"
        >
          {submitError}
        </div>
      )}

      {/* Main layout: questions + navigator sidebar */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_260px]">
        <div className="space-y-6">
          {groupedQuestions.map((group) => (
            <section key={group.partType} className="space-y-4">
              <div className="border-b border-border pb-2">
                <h2 className="text-base font-bold text-primary">
                  {group.label}
                </h2>
              </div>

              {group.items.map(({ question: q, displayNumber }) => {
                const answered = isQuestionAnswered(q, answers, essayImages);
                const partial = isQuestionPartiallyAnswered(q, answers);
                const flagged = flaggedSet.has(q.id);
                const qMcqOptions =
                  q.part_type === "mcq" &&
                  q.options &&
                  !Array.isArray(q.options)
                    ? (q.options as McqOptions)
                    : null;
                const qTfOptions =
                  q.part_type === "true_false" && Array.isArray(q.options)
                    ? (q.options as StudentSafeTrueFalseOption[])
                    : [];
                const qAnswer = answers[q.id];

                return (
                  <article
                    key={q.id}
                    id={`question-${q.id}`}
                    className={`min-w-0 max-w-full scroll-mt-28 rounded-xl border bg-card p-4 transition-colors sm:p-5 lg:scroll-mt-24 ${
                      activeQuestionId === q.id
                        ? "border-secondary"
                        : flagged
                          ? "border-warning/60"
                          : "border-border"
                    }`}
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center rounded-md bg-primary px-2.5 py-0.5 text-xs font-semibold text-on-primary">
                          Câu {displayNumber}
                        </span>
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {Number(q.max_points).toFixed(2)} đ
                        </span>
                        {answered ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success">
                            <CheckCircle2
                              className="h-3 w-3"
                              aria-hidden="true"
                            />
                            Đã trả lời
                          </span>
                        ) : partial ? (
                          <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-medium text-warning">
                            Chưa chọn đủ 4 ý
                          </span>
                        ) : null}
                      </div>

                      <button
                        type="button"
                        aria-pressed={flagged}
                        onClick={() => handleToggleFlag(q.id)}
                        className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                          flagged
                            ? "border-warning bg-warning-soft text-warning"
                            : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                        }`}
                      >
                        <Flag
                          className={`h-3.5 w-3.5 ${flagged ? "fill-warning/30" : ""}`}
                          aria-hidden="true"
                        />
                        <span>{flagged ? "Đã đánh dấu" : "Đánh dấu"}</span>
                      </button>
                    </div>

                    <div className="min-w-0 max-w-full overflow-x-auto text-[15px] leading-relaxed text-foreground">
                      <MathRenderer content={q.stem} />
                    </div>

                    {q.image_url && (
                      <div className="my-3 overflow-hidden rounded-lg border border-border bg-white p-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={q.image_url}
                          alt={`Hình minh họa câu ${displayNumber}`}
                          className="mx-auto max-h-80 w-auto object-contain"
                        />
                      </div>
                    )}

                    {/* MCQ input */}
                    {q.part_type === "mcq" && qMcqOptions && (
                      <div
                        className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2"
                        role="radiogroup"
                        aria-label={`Đáp án câu ${displayNumber}`}
                      >
                        {(["A", "B", "C", "D"] as const).map((key) => {
                          const selected = qAnswer === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              onClick={() => handleSelectMcq(q.id, key)}
                              className={`flex min-h-[48px] items-start gap-3 rounded-lg border px-3.5 py-2.5 text-left text-[15px] transition-colors ${
                                selected
                                  ? "border-secondary bg-secondary/10 text-foreground"
                                  : "border-border bg-background/60 text-foreground hover:border-secondary/60 hover:bg-muted/50"
                              }`}
                            >
                              <span
                                className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${
                                  selected
                                    ? "bg-secondary text-on-secondary"
                                    : "border border-border bg-card text-muted-foreground"
                                }`}
                              >
                                {key}
                              </span>
                              <span className="min-w-0 max-w-full flex-1 pt-0.5">
                                <MathRenderer content={qMcqOptions[key]} />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* True / False input */}
                    {q.part_type === "true_false" && qTfOptions.length > 0 && (
                      <div className="mt-4 divide-y divide-border overflow-hidden rounded-lg border border-border">
                        {qTfOptions.map((opt) => {
                          const tfMap =
                            qAnswer && typeof qAnswer === "object"
                              ? qAnswer
                              : {};
                          const chosen = tfMap[opt.id];

                          return (
                            <div
                              key={opt.id}
                              className="flex flex-col gap-2.5 bg-background/40 p-3 sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="flex items-start gap-2.5 text-[15px] text-foreground">
                                <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded bg-muted font-mono text-xs font-semibold text-primary">
                                  {opt.id})
                                </span>
                                <div className="min-w-0 max-w-full flex-1">
                                  <MathRenderer content={opt.text} />
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-2.5 self-end sm:self-center">
                                <button
                                  type="button"
                                  aria-pressed={chosen === true}
                                  onClick={() =>
                                    handleSelectTrueFalse(q.id, opt.id, true)
                                  }
                                  className={`min-h-[44px] min-w-[76px] rounded-lg border px-3 text-xs font-semibold transition-colors ${
                                    chosen === true
                                      ? "border-success bg-success text-white"
                                      : "border-border bg-card text-foreground hover:bg-muted"
                                  }`}
                                >
                                  Đúng
                                </button>
                                <button
                                  type="button"
                                  aria-pressed={chosen === false}
                                  onClick={() =>
                                    handleSelectTrueFalse(q.id, opt.id, false)
                                  }
                                  className={`min-h-[44px] min-w-[76px] rounded-lg border px-3 text-xs font-semibold transition-colors ${
                                    chosen === false
                                      ? "border-destructive bg-destructive text-white"
                                      : "border-border bg-card text-foreground hover:bg-muted"
                                  }`}
                                >
                                  Sai
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Short answer input */}
                    {q.part_type === "short_answer" && (
                      <div className="mt-4 max-w-sm space-y-1.5">
                        <label
                          htmlFor={`short-${q.id}`}
                          className="block text-xs font-medium text-muted-foreground"
                        >
                          Đáp số ngắn (chấp nhận dấu phẩy hoặc dấu chấm, VD:
                          1,5 hoặc -3)
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            id={`short-${q.id}`}
                            type="text"
                            inputMode="text"
                            maxLength={200}
                            value={typeof qAnswer === "string" ? qAnswer : ""}
                            onChange={(e) =>
                              handleShortAnswerChange(q.id, e.target.value)
                            }
                            placeholder="Nhập đáp số..."
                            className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-border bg-card px-3.5 py-2 font-mono text-base tabular-nums text-foreground placeholder:font-sans placeholder:text-sm placeholder:text-muted-foreground focus:border-secondary focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const cur = typeof qAnswer === "string" ? qAnswer : "";
                              const next = cur.startsWith("-")
                                ? cur.slice(1)
                                : `-${cur}`;
                              handleShortAnswerChange(q.id, next);
                            }}
                            aria-label="Đổi dấu âm / dương"
                            title="Thêm hoặc bỏ dấu trừ"
                            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-border bg-background font-mono text-lg font-bold text-foreground transition-colors hover:bg-muted"
                          >
                            −
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const cur = typeof qAnswer === "string" ? qAnswer : "";
                              if (cur.includes(",") || cur.includes(".")) return;
                              handleShortAnswerChange(q.id, cur ? `${cur},` : "0,");
                            }}
                            aria-label="Chèn dấu phẩy thập phân"
                            title="Chèn dấu phẩy"
                            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-border bg-background font-mono text-lg font-bold text-foreground transition-colors hover:bg-muted"
                          >
                            ,
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Essay image uploader */}
                    {q.part_type === "essay" && (
                      <div className="mt-4">
                        <EssayImageUploader
                          examId={examId}
                          userId={examData.student.id}
                          questionId={q.id}
                          images={essayImages[q.id] ?? []}
                          onImagesChange={handleEssayImagesChange}
                          onFilePickerOpen={handleFilePickerOpen}
                          onFilePickerClose={handleFilePickerClose}
                          disabled={submitting}
                        />
                      </div>
                    )}
                  </article>
                );
              })}
            </section>
          ))}
        </div>

        {/* Desktop Question Navigator Palette */}
        <aside className="hidden lg:block">
          <div className="sticky top-24 space-y-4 rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-foreground">
                Bảng câu hỏi
              </h2>
              <span className="font-mono text-xs font-semibold tabular-nums text-secondary">
                {stats.answered}/{stats.total}
              </span>
            </div>

            <div className="space-y-3">
              {groupedQuestions.map((group) => (
                <div key={group.partType} className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {group.partType === "mcq"
                      ? "Phần I · Trắc nghiệm"
                      : group.partType === "true_false"
                        ? "Phần II · Đúng/Sai"
                        : group.partType === "short_answer"
                          ? "Phần III · TLN"
                          : "Phần IV · Tự luận"}
                  </p>
                  <div className="grid grid-cols-5 gap-1.5">
                    {group.items.map(({ question: q, displayNumber }) => {
                      const answered = isQuestionAnswered(
                        q,
                        answers,
                        essayImages,
                      );
                      const partial = isQuestionPartiallyAnswered(q, answers);
                      const active = activeQuestionId === q.id;
                      const flagged = flaggedSet.has(q.id);
                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => scrollToQuestion(q.id)}
                          aria-label={`Câu ${displayNumber}${flagged ? " (đang đánh dấu)" : ""}${answered ? " (đã làm)" : ""}`}
                          className={`relative flex h-9 items-center justify-center rounded-lg border font-mono text-xs font-semibold tabular-nums transition-colors ${
                            active
                              ? "border-secondary bg-secondary text-on-secondary"
                              : answered
                                ? "border-success/40 bg-success-soft text-success hover:bg-success/15"
                                : partial
                                  ? "border-warning/50 bg-warning-soft text-warning"
                                  : "border-border bg-background text-muted-foreground hover:bg-muted"
                          } ${flagged && !active ? "ring-1 ring-warning" : ""}`}
                        >
                          {displayNumber}
                          {flagged && (
                            <span
                              className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-warning ring-2 ring-card"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-3 border-t border-border pt-3 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-success-soft ring-1 ring-success/50" />
                Đã làm
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-background ring-1 ring-border" />
                Chưa làm
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-warning" />
                Phân vân ({stats.flaggedItems.length})
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-secondary" />
                Đang xem
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                setSubmitError(null);
                setShowConfirmModal(true);
              }}
              disabled={submitting}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-60"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              Nộp bài thi
            </button>
          </div>
        </aside>
      </div>

      {/* Mobile palette drawer */}
      {showMobilePalette && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-foreground/60 lg:hidden"
          onClick={() => setShowMobilePalette(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Bảng chọn câu hỏi"
        >
          <div
            className="max-h-[80vh] w-full overflow-y-auto rounded-t-2xl bg-card p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-foreground">
                Bảng câu hỏi ({stats.answered}/{stats.total})
              </h2>
              <button
                type="button"
                onClick={() => setShowMobilePalette(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-border text-foreground hover:bg-muted"
                aria-label="Đóng bảng câu hỏi"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-4">
              {groupedQuestions.map((group) => (
                <div key={group.partType} className="space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground">
                    {group.label}
                  </p>
                  <div className="grid grid-cols-5 gap-2">
                    {group.items.map(({ question: q, displayNumber }) => {
                      const answered = isQuestionAnswered(
                        q,
                        answers,
                        essayImages,
                      );
                      const partial = isQuestionPartiallyAnswered(q, answers);
                      const active = activeQuestionId === q.id;
                      const flagged = flaggedSet.has(q.id);
                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => scrollToQuestion(q.id)}
                          aria-label={`Câu ${displayNumber}${flagged ? " (đang đánh dấu)" : ""}`}
                          className={`relative flex h-11 items-center justify-center rounded-lg border font-mono text-xs font-semibold tabular-nums ${
                            active
                              ? "border-secondary bg-secondary text-on-secondary"
                              : answered
                                ? "border-success/40 bg-success-soft text-success"
                                : partial
                                  ? "border-warning/50 bg-warning-soft text-warning"
                                  : "border-border bg-background text-muted-foreground"
                          } ${flagged && !active ? "ring-1 ring-warning" : ""}`}
                        >
                          {displayNumber}
                          {flagged && (
                            <span
                              className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-warning ring-2 ring-card"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 flex flex-wrap gap-3 border-t border-border pt-3 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-success-soft ring-1 ring-success/50" />
                Đã làm
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-background ring-1 ring-border" />
                Chưa làm
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-warning" />
                Phân vân ({stats.flaggedItems.length})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-secondary" />
                Đang xem
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                setShowMobilePalette(false);
                setSubmitError(null);
                setShowConfirmModal(true);
              }}
              disabled={submitting}
              className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-60"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              Nộp bài thi
            </button>
          </div>
        </div>
      )}

      {/* Submit confirmation modal */}
      {showConfirmModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận nộp bài"
          onClick={() => !submitting && setShowConfirmModal(false)}
        >
          <div
            className="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-lg font-bold text-foreground">
                Xác nhận nộp bài
              </h2>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowConfirmModal(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
                aria-label="Đóng"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg border border-success/30 bg-success-soft p-2.5">
                <p className="text-[11px] font-medium text-success">Đã làm</p>
                <p className="mt-0.5 font-mono text-xl font-bold tabular-nums text-success">
                  {stats.answered}
                </p>
              </div>
              <div className="rounded-lg border border-border bg-background p-2.5">
                <p className="text-[11px] font-medium text-muted-foreground">
                  Bỏ trống
                </p>
                <p className="mt-0.5 font-mono text-xl font-bold tabular-nums text-foreground">
                  {stats.unansweredItems.length}
                </p>
              </div>
              <div className="rounded-lg border border-warning/30 bg-warning-soft p-2.5">
                <p className="text-[11px] font-medium text-warning">Phân vân</p>
                <p className="mt-0.5 font-mono text-xl font-bold tabular-nums text-warning">
                  {stats.flaggedItems.length}
                </p>
              </div>
            </div>

            <div className="space-y-2 rounded-lg bg-background p-3 text-sm">
              {groupedQuestions.some((g) => g.partType === "essay") && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Ảnh tự luận đã tải:</span>
                  <span className="font-mono font-semibold tabular-nums text-foreground">
                    {stats.uploadedEssayCount} ảnh
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">Thời gian còn lại:</span>
                <span className="font-mono font-semibold tabular-nums text-primary">
                  {remainingSeconds !== null
                    ? formatCountdown(remainingSeconds)
                    : "--:--"}
                </span>
              </div>
            </div>

            {stats.isUploadingImages && (
              <div className="flex items-center gap-2 rounded-lg bg-secondary/10 px-3 py-2 text-xs font-medium text-secondary">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Vui lòng chờ ảnh tự luận tải lên hoàn tất trước khi nộp bài.
              </div>
            )}

            {stats.hasFailedImages && (
              <div className="flex items-start gap-2 rounded-lg bg-destructive-soft px-3 py-2 text-xs text-destructive">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <span>
                  Có ảnh tự luận tải lên bị lỗi. Bạn nên bấm{" "}
                  <strong>Thử lại</strong> hoặc xóa ảnh lỗi trước khi nộp.
                </span>
              </div>
            )}

            {stats.unansweredItems.length > 0 && (
              <div className="space-y-2 rounded-lg bg-warning-soft px-3 py-2.5 text-xs text-warning">
                <p className="font-semibold">
                  Còn {stats.unansweredItems.length} câu chưa hoàn thành (bấm để
                  xem lại):
                </p>
                <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                  {stats.unansweredItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={submitting}
                      onClick={() => {
                        setShowConfirmModal(false);
                        scrollToQuestion(item.id);
                      }}
                      className="inline-flex min-h-[32px] items-center rounded-md border border-warning/40 bg-card px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-warning transition-colors hover:bg-warning/15"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {stats.flaggedItems.length > 0 && (
              <div className="space-y-2 rounded-lg border border-warning/30 bg-background px-3 py-2.5 text-xs">
                <p className="inline-flex items-center gap-1.5 font-semibold text-warning">
                  <Flag className="h-3.5 w-3.5 fill-warning/30" aria-hidden="true" />
                  Câu đang đánh dấu phân vân ({stats.flaggedItems.length}):
                </p>
                <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
                  {stats.flaggedItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={submitting}
                      onClick={() => {
                        setShowConfirmModal(false);
                        scrollToQuestion(item.id);
                      }}
                      className="inline-flex min-h-[32px] items-center rounded-md border border-warning/40 bg-warning-soft px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-warning transition-colors hover:bg-warning/20"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {submitError && (
              <p className="text-xs font-medium text-destructive">
                {submitError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowConfirmModal(false)}
                className="min-h-[40px] rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-60"
              >
                Làm tiếp
              </button>
              <button
                type="button"
                disabled={submitting || stats.isUploadingImages}
                onClick={() => void performSubmit("manual")}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-60"
              >
                {submitting && (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                )}
                {submitting ? "Đang nộp bài..." : "Xác nhận nộp"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Auto-submitting overlay */}
      {autoSubmitting && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-foreground/75 p-4 text-center text-white"
          role="alert"
        >
          <Loader2 className="h-10 w-10 animate-spin" aria-hidden="true" />
          <p className="text-lg font-bold">
            {autoSubmitReasonState === "tab_switch_limit"
              ? "Đã vượt giới hạn rời màn hình"
              : "Đã hết giờ làm bài"}
          </p>
          <p className="text-sm text-white/85">
            {waitingUploadsOnAutoSubmit
              ? "Đang chờ ảnh tự luận tải lên hoàn tất trước khi thu bài..."
              : autoSubmitReasonState === "tab_switch_limit"
                ? `Bạn đã rời màn hình ${tabSwitchCount} / ${maxTabSwitches ?? tabSwitchCount} lần. Hệ thống đang tự động thu bài...`
                : "Hệ thống đang tự động thu bài và chấm điểm..."}
          </p>
        </div>
      )}
    </div>
  );
}
