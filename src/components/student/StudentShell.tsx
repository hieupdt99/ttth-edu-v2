"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { LogOut } from "lucide-react";

interface StudentShellProps {
  fullName: string;
  username: string | null;
  classNameLabel: string | null;
  children: ReactNode;
}

export function StudentShell({
  fullName,
  username,
  classNameLabel,
  children,
}: StudentShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);
  const isExamRoom = pathname?.startsWith("/student/exams/") ?? false;

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.replace("/login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header
        className={
          isExamRoom
            ? "hidden border-b border-border bg-card lg:block"
            : "border-b border-border bg-card"
        }
      >
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/student" className="flex items-center gap-2.5">
            <Image
              src="/logo.png"
              alt="Logo TTTH Education"
              width={36}
              height={36}
              className="h-9 w-9 rounded-lg bg-white object-contain"
            />
            <div className="leading-tight">
              <p className="text-sm font-bold text-primary">TTTH Education</p>
              <p className="text-[11px] font-medium text-muted-foreground">
                Thi thử Toán THPT
              </p>
            </div>
          </Link>

          <div className="flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-sm font-semibold text-foreground">{fullName}</p>
              <p className="flex items-center justify-end gap-1.5 text-xs text-muted-foreground">
                {username && <span className="font-mono">{username}</span>}
                {classNameLabel && (
                  <span className="rounded-md bg-muted px-1.5 py-0.5 font-medium text-primary">
                    {classNameLabel}
                  </span>
                )}
              </p>
            </div>

            {classNameLabel && (
              <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium text-primary sm:hidden">
                {classNameLabel}
              </span>
            )}

            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              aria-label="Đăng xuất"
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-60 sm:text-sm"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">
                {loggingOut ? "Đang thoát..." : "Đăng xuất"}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main
        className={
          isExamRoom
            ? "mx-auto w-full max-w-5xl flex-1 px-4 pt-2 pb-6 sm:px-6 lg:py-6"
            : "mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6"
        }
      >
        {children}
      </main>
    </div>
  );
}
