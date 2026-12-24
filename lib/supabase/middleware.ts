import { isDevAuthBypassActive } from "@/lib/auth/bypass";
import { isLegalPath } from "@/lib/legal/paths";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/** Called by machines with no login. Each checks its own secret or signature. */
const MACHINE_ROUTES = new Set([
  "/api/cron/video-jobs",
  "/api/cron/film",
  "/api/webhooks/fal",
  "/api/webhooks/stripe",
]);

export async function updateSession(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (MACHINE_ROUTES.has(pathname) || isLegalPath(pathname)) return NextResponse.next({ request });

  const isAuthRoute =
    pathname.startsWith("/login") || pathname.startsWith("/auth");
  const isPendingRoute = pathname.startsWith("/pending");

  if (isDevAuthBypassActive()) {
    if (pathname === "/login") {
      const url = request.nextUrl.clone();
      url.pathname = "/";
      return NextResponse.redirect(url);
    }
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => {
            supabaseResponse.cookies.set(name, value, options);
          });
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && !isAuthRoute && !isPendingRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  if (!user && isPendingRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  if (user && pathname === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}
