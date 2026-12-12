import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { canonicalRedirect } from "@/lib/canonical-host";

/**
 * 1. Production *.vercel.app visits go to the canonical domain (see
 *    canonical-host.ts). API routes are excluded by the matcher, so cron,
 *    webhooks and OAuth callbacks are never redirected.
 * 2. Optimistic gate (no DB): visitors without a session cookie go to /login.
 *    The authoritative check is requireUser() in every page and server action.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const canonical = canonicalRedirect(request.headers.get("host"), `${pathname}${search}`, {
    VERCEL_ENV: process.env.VERCEL_ENV,
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
  });
  if (canonical) return NextResponse.redirect(canonical, 308);
  if (pathname === "/login") return NextResponse.next();
  if (!getSessionCookie(request)) {
    const login = new URL("/login", request.url);
    if (pathname !== "/") login.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(login);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon\\.ico|.*\\..*).*)"],
};
