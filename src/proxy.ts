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
  // The home page is the requirement list. Handled here rather than in
  // next.config redirects, which run before the proxy and would add a hop.
  const target = pathname === "/" ? "/requirements" : `${pathname}${search}`;

  const canonical = canonicalRedirect(request.headers.get("host"), target, {
    VERCEL_ENV: process.env.VERCEL_ENV,
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
  });
  if (canonical) return NextResponse.redirect(canonical, 308);
  if (pathname === "/") return NextResponse.redirect(new URL(target, request.url));

  if (pathname === "/login") return NextResponse.next();
  if (!getSessionCookie(request)) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", target);
    return NextResponse.redirect(login);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon\\.ico|.*\\..*).*)"],
};
