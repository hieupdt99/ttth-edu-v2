import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/types/database";

const CACHE_HEADERS = ["cache-control", "expires", "pragma"] as const;

function copyResponseState(source: NextResponse, target: NextResponse) {
  source.cookies.getAll().forEach((cookie) => {
    target.cookies.set(cookie);
  });
  for (const header of CACHE_HEADERS) {
    const value = source.headers.get(header);
    if (value) target.headers.set(header, value);
  }
  return target;
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
          if (headers) {
            Object.entries(headers).forEach(([key, value]) =>
              supabaseResponse.headers.set(key, value),
            );
          }
        },
      },
    },
  );

  // Do not run logic between createServerClient and getUser().
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;

  const isTeacherRoute = pathname === "/teacher" || pathname.startsWith("/teacher/");
  const isStudentRoute = pathname === "/student" || pathname.startsWith("/student/");
  const isApiRoute = pathname.startsWith("/api/");
  const isLoginRoute = pathname === "/login";
  const isRootRoute = pathname === "/";

  // Unauthenticated visitor
  if (!user) {
    if (isTeacherRoute || isStudentRoute || isRootRoute) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = "";
      return copyResponseState(supabaseResponse, NextResponse.redirect(url));
    }
    return supabaseResponse;
  }

  // Authenticated user: fetch role & lock state
  const { data: profile } = await supabase
    .from("profiles")
    .select("role, is_locked")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || profile.is_locked) {
    await supabase.auth.signOut();
    if (isApiRoute) {
      return copyResponseState(
        supabaseResponse,
        NextResponse.json(
          {
            error: profile?.is_locked
              ? "Tài khoản đã bị khóa."
              : "Tài khoản chưa được cấp hồ sơ trên hệ thống.",
          },
          { status: 403 },
        ),
      );
    }
    if (!isLoginRoute) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = profile?.is_locked ? "?error=locked" : "?error=no_profile";
      return copyResponseState(supabaseResponse, NextResponse.redirect(url));
    }
    return supabaseResponse;
  }

  const homePath = profile.role === "teacher" ? "/teacher" : "/student";

  if (isRootRoute || isLoginRoute) {
    const url = request.nextUrl.clone();
    url.pathname = homePath;
    url.search = "";
    return copyResponseState(supabaseResponse, NextResponse.redirect(url));
  }

  if (isTeacherRoute && profile.role !== "teacher") {
    const url = request.nextUrl.clone();
    url.pathname = "/student";
    url.search = "";
    return copyResponseState(supabaseResponse, NextResponse.redirect(url));
  }

  if (isStudentRoute && profile.role !== "student") {
    const url = request.nextUrl.clone();
    url.pathname = "/teacher";
    url.search = "";
    return copyResponseState(supabaseResponse, NextResponse.redirect(url));
  }

  return supabaseResponse;
}
