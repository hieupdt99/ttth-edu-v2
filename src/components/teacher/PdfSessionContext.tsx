"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { RenderedPdfPage } from "@/lib/pdf/client";

const MAX_CACHED_SESSIONS = 3;

export interface PdfSessionData {
  filename: string;
  pages: RenderedPdfPage[];
  createdAt: number;
}

interface PdfSessionContextValue {
  setPdfSession: (
    examId: string,
    data: { filename: string; pages: RenderedPdfPage[] },
  ) => void;
  getPdfSession: (examId: string) => PdfSessionData | null;
  clearPdfSession: (examId: string) => void;
}

const PdfSessionContext = createContext<PdfSessionContextValue | null>(null);

function revokeSessionPages(session: PdfSessionData | undefined) {
  if (!session) return;
  for (const page of session.pages) {
    try {
      URL.revokeObjectURL(page.objectUrl);
    } catch {
      // Ignore revoke errors
    }
  }
}

/**
 * Lưu ảnh các trang PDF đã render hoàn toàn trong RAM của phiên hiện tại.
 * KHÔNG lưu base64 vào localStorage hay sessionStorage để tránh đầy quota.
 */
export function PdfSessionProvider({ children }: { children: ReactNode }) {
  const [sessions, setSessions] = useState<Map<string, PdfSessionData>>(
    () => new Map(),
  );
  const sessionsRef = useRef<Map<string, PdfSessionData>>(sessions);

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  useEffect(() => {
    return () => {
      sessionsRef.current.forEach((session) => revokeSessionPages(session));
    };
  }, []);

  const setPdfSession = useCallback(
    (examId: string, data: { filename: string; pages: RenderedPdfPage[] }) => {
      setSessions((prev) => {
        const next = new Map(prev);
        const existing = next.get(examId);
        if (existing) {
          const newUrls = new Set(data.pages.map((p) => p.objectUrl));
          for (const oldPage of existing.pages) {
            if (!newUrls.has(oldPage.objectUrl)) {
              try {
                URL.revokeObjectURL(oldPage.objectUrl);
              } catch {
                // Ignore revoke errors
              }
            }
          }
        }
        next.set(examId, {
          filename: data.filename,
          pages: data.pages,
          createdAt: Date.now(),
        });

        // Evict oldest sessions when exceeding MAX_CACHED_SESSIONS
        if (next.size > MAX_CACHED_SESSIONS) {
          const entries = Array.from(next.entries()).sort(
            (a, b) => a[1].createdAt - b[1].createdAt,
          );
          while (next.size > MAX_CACHED_SESSIONS && entries.length > 0) {
            const oldest = entries.shift();
            if (!oldest) break;
            if (oldest[0] === examId) continue;
            revokeSessionPages(oldest[1]);
            next.delete(oldest[0]);
          }
        }
        return next;
      });
    },
    [],
  );

  const getPdfSession = useCallback(
    (examId: string): PdfSessionData | null => {
      return sessions.get(examId) ?? null;
    },
    [sessions],
  );

  const clearPdfSession = useCallback((examId: string) => {
    setSessions((prev) => {
      const existing = prev.get(examId);
      if (!existing) return prev;
      revokeSessionPages(existing);
      const next = new Map(prev);
      next.delete(examId);
      return next;
    });
  }, []);

  const value = useMemo<PdfSessionContextValue>(
    () => ({ setPdfSession, getPdfSession, clearPdfSession }),
    [setPdfSession, getPdfSession, clearPdfSession],
  );

  return (
    <PdfSessionContext.Provider value={value}>
      {children}
    </PdfSessionContext.Provider>
  );
}

export function usePdfSession(): PdfSessionContextValue {
  const ctx = useContext(PdfSessionContext);
  if (!ctx) {
    return {
      setPdfSession: () => {},
      getPdfSession: () => null,
      clearPdfSession: () => {},
    };
  }
  return ctx;
}
