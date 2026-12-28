import Image from "next/image";
import { BookOpenCheck, ShieldCheck, Timer } from "lucide-react";
import { LoginForm } from "@/components/auth/LoginForm";

interface LoginPageProps {
  searchParams: Promise<{ error?: string }>;
}

const ERROR_MESSAGES: Record<string, string> = {
  locked: "Tài khoản đã bị khóa. Vui lòng liên hệ giáo viên.",
  no_profile: "Tài khoản chưa được cấp hồ sơ trên hệ thống.",
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const initialError = params.error ? (ERROR_MESSAGES[params.error] ?? null) : null;

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-8 sm:px-6">
      <div className="grid w-full max-w-4xl grid-cols-1 overflow-hidden rounded-2xl border border-border bg-card md:grid-cols-12">
        {/* Left: Brand Identity on crisp white surface */}
        <section className="flex flex-col justify-between border-b border-border bg-card p-5 md:col-span-5 md:border-b-0 md:border-r md:p-10">
          <div className="space-y-4 md:space-y-5">
            <div className="flex items-center gap-3">
              <Image
                src="/logo.png"
                alt="Logo TTTH Education"
                width={56}
                height={56}
                priority
                className="h-11 w-11 rounded-xl bg-white object-contain md:h-14 md:w-14"
              />
              <div>
                <p className="text-base font-bold tracking-tight text-primary md:text-lg">
                  TTTH Education
                </p>
                <p className="text-xs font-medium text-muted-foreground">
                  Cổng Thi thử Toán THPT
                </p>
              </div>
            </div>

            <div className="hidden space-y-2 pt-2 md:block">
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                Thi thử trực tuyến
              </h1>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Luyện đề Toán THPT, làm bài trực tuyến, chấm điểm nhanh và xem
                lời giải chi tiết.
              </p>
            </div>
          </div>

          <ul className="mt-8 hidden space-y-3 border-t border-border/80 pt-6 text-sm text-muted-foreground md:block">
            <li className="flex items-center gap-2.5">
              <BookOpenCheck
                className="h-4 w-4 shrink-0 text-secondary"
                aria-hidden="true"
              />
              <span>
                Đề thi chuẩn 4 phần: Trắc nghiệm, Đúng/Sai, Trả lời ngắn &amp;
                Tự luận
              </span>
            </li>
            <li className="flex items-center gap-2.5">
              <Timer
                className="h-4 w-4 shrink-0 text-secondary"
                aria-hidden="true"
              />
              <span>Nộp ảnh tự luận ngay trên điện thoại</span>
            </li>
            <li className="flex items-center gap-2.5">
              <ShieldCheck
                className="h-4 w-4 shrink-0 text-secondary"
                aria-hidden="true"
              />
              <span>
                Chấm điểm tức thì, xem lời giải từng bước &amp; theo dõi tiến bộ
              </span>
            </li>
          </ul>
        </section>

        {/* Right: Shared Login Form */}
        <section className="flex flex-col justify-center bg-background/40 p-6 md:col-span-7 md:p-10">
          <div className="mx-auto w-full max-w-sm space-y-6">
            <div className="space-y-1.5">
              <h2 className="text-xl font-bold tracking-tight text-foreground">
                Đăng nhập hệ thống
              </h2>
              <p className="text-sm text-muted-foreground">
                Sử dụng mã học sinh hoặc email được cấp để tiếp tục.
              </p>
            </div>

            <LoginForm initialError={initialError} />

            <p className="text-center text-xs text-muted-foreground">
              Quên mật khẩu hoặc tài khoản bị khóa? Liên hệ GV Phạm Đoàn Trung
              Hiếu để được hỗ trợ đặt lại.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
