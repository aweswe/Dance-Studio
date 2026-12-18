import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase/server";
import type { User } from "@supabase/supabase-js";

function last10(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  return digits.slice(-10) || null;
}

/** True when the signed-in user has an onboarded student roster row WITH phone (same rules as StudentLayout). */
async function hasStudentProfile(user: User): Promise<boolean> {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return false;
  }
  const admin = createAdminSupabase();
  const phone = last10(user.phone || user.user_metadata?.phone);
  const orConditions = [
    `auth_id.eq.${user.id}`,
    user.email ? `email.ilike.${user.email}` : null,
    phone ? `phone.eq.${phone}` : null,
  ]
    .filter(Boolean)
    .join(",");

  const { data: rows } = await admin
    .from("students")
    .select("id, phone, status")
    .or(orConditions)
    .limit(10);

  return (rows ?? []).some((r: any) => Boolean(r.phone) && r.status !== "left");
}

async function resolveRoleForProxy(supabase: any, user: User): Promise<string | null> {
  const { data: profile } = await supabase
    .from("users")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();

  if (profile?.role) return profile.role;

  if (process.env.SUPABASE_SERVICE_ROLE_KEY && user.email) {
    const admin = createAdminSupabase();
    const { data: inst } = await (admin as any)
      .from("instructors")
      .select("id")
      .ilike("email", user.email)
      .maybeSingle();
    if (inst) return "instructor";
  }
  return null;
}

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({
    request: { headers: request.headers },
  });

  // Without Supabase env (local dev) there is no session to check — the
  // dashboard layouts perform their own auth redirects. Constructing a
  // client with placeholder values here would only stall every request.
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return response;
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://placeholder-project.supabase.co",
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "placeholder-anon-key-for-build-prerendering",
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          response = NextResponse.next({
            request: { headers: request.headers },
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Refresh session token.
  // With no Supabase env configured (local dev), getUser() rejects — treat
  // that as "no user" so protected routes still redirect instead of 500ing.
  let user = null;
  try {
    const { data } = await supabase.auth.getUser();
    user = data.user;
  } catch {}

  const { pathname } = request.nextUrl;

  // ── Protected routes ──
  // Student dashboard — must be logged in (or preview bypass active in dev only)
  if (pathname.startsWith("/student")) {
    const isDev = process.env.NODE_ENV !== "production";
    const bypassStudentCookie = request.cookies.get("bypass_student")?.value;
    const isStudentBypass = isDev && (bypassStudentCookie === "true" || request.nextUrl.searchParams.get("bypass") === "aarav");

    if (isStudentBypass) {
      if (request.nextUrl.searchParams.has("bypass")) {
        const cleanUrl = new URL(request.url);
        cleanUrl.searchParams.delete("bypass");
        const res = NextResponse.redirect(cleanUrl);
        res.cookies.set("bypass_student", "true", { path: "/" });
        return res;
      }
      return response;
    }

    if (!user) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      return NextResponse.redirect(url);
    }
    // Check role
    const { data: profile } = await supabase
      .from("users")
      .select("role")
      .eq("id", user.id)
      .maybeSingle();

    // If a role is explicitly defined as instructor or something else, prevent student portal access
    if (profile && profile.role !== "student" && profile.role !== "admin") {
      const url = request.nextUrl.clone();
      url.pathname = "/";
      return NextResponse.redirect(url);
    }
  }

  // Instructor dashboard
  if (pathname.startsWith("/instructor")) {
    if (!user) {
      const url = request.nextUrl.clone();
      url.pathname = "/admin-login";
      return NextResponse.redirect(url);
    }
    const role = await resolveRoleForProxy(supabase, user);

    if (role !== "instructor" && role !== "admin") {
      const url = request.nextUrl.clone();
      url.pathname = "/";
      return NextResponse.redirect(url);
    }
  }

  // Admin dashboard (exclude the login page itself — it shares the prefix)
  if (pathname.startsWith("/admin") && pathname !== "/admin-login") {
    if (!user) {
      const url = request.nextUrl.clone();
      url.pathname = "/admin-login";
      return NextResponse.redirect(url);
    }
    const { data: profile } = await supabase
      .from("users")
      .select("role")
      .eq("id", user.id)
      .maybeSingle();

    if (profile?.role !== "admin") {
      const url = request.nextUrl.clone();
      url.pathname = "/";
      return NextResponse.redirect(url);
    }
  }

  // Redirect logged-in users away from login pages (ONLY on page navigation, never blocking Server Actions / POST)
  if (pathname === "/login" || pathname === "/admin-login") {
    if (request.method !== "GET" || request.headers.has("next-action")) {
      return response;
    }

    const sp = request.nextUrl.searchParams;

    // Forward token_hash / code callbacks server-side before browser client JS races on PKCE code exchange
    if (sp.has("token_hash")) {
      const confirmUrl = request.nextUrl.clone();
      confirmUrl.pathname = "/auth/confirm";
      if (!confirmUrl.searchParams.has("next") && pathname === "/admin-login" && sp.get("type") === "recovery") {
        confirmUrl.searchParams.set("next", "/admin-login?mode=reset-password");
      }
      return NextResponse.redirect(confirmUrl);
    }

    if (sp.has("code")) {
      const cbUrl = request.nextUrl.clone();
      cbUrl.pathname = "/api/auth/callback";
      if (!cbUrl.searchParams.has("next") && pathname === "/admin-login" && sp.get("type") === "recovery") {
        cbUrl.searchParams.set("next", "/admin-login?mode=reset-password");
      }
      return NextResponse.redirect(cbUrl);
    }

    if (user) {
      const mode = sp.get("mode");
      const onboardingStep = sp.get("step");
      const isAuthFlowInProgress =
        mode === "reset-password" ||
        mode === "set-password" ||
        mode === "complete-signup" ||
        mode === "forgot-password" ||
        onboardingStep === "phone" ||
        onboardingStep === "terms" ||
        sp.has("code") ||
        sp.has("token_hash");

      if (isAuthFlowInProgress) {
        return response;
      }

      const role = await resolveRoleForProxy(supabase, user);

      const url = request.nextUrl.clone();
      url.search = "";

      if (role === "admin") {
        url.pathname = "/admin";
        return NextResponse.redirect(url);
      }
      if (role === "instructor") {
        url.pathname = "/instructor";
        return NextResponse.redirect(url);
      }

      // Students without a phone roster row must finish /login onboarding — do not bounce to /student.
      if (!(await hasStudentProfile(user))) {
        return response;
      }

      url.pathname = "/student";
      return NextResponse.redirect(url);
    }
  }

  return response;
}

export const config = {
  matcher: [
    "/student/:path*",
    "/instructor/:path*",
    "/admin/:path*",
    "/login",
    "/admin-login",
  ],
};
