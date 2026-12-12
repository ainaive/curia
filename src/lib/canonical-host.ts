/**
 * Production serves Curia from one canonical origin (BETTER_AUTH_URL, e.g.
 * https://atomgit.ainaive.com). Visits to the project's *.vercel.app
 * aliases are sent there, so sign-in always happens on the origin that
 * better-auth trusts and the AtomGit OAuth app redirects back to.
 *
 * Returns the URL to redirect to, or null to serve the request as is.
 */
export function canonicalRedirect(
  host: string | null,
  pathAndQuery: string,
  env: { VERCEL_ENV?: string; BETTER_AUTH_URL?: string },
): string | null {
  if (env.VERCEL_ENV !== "production" || !env.BETTER_AUTH_URL || !host) return null;
  let canonical: URL;
  try {
    canonical = new URL(env.BETTER_AUTH_URL);
  } catch {
    return null;
  }
  const requestHost = host.toLowerCase();
  if (requestHost === canonical.host.toLowerCase() || !requestHost.endsWith(".vercel.app")) {
    return null;
  }
  return new URL(pathAndQuery, canonical.origin).toString();
}
