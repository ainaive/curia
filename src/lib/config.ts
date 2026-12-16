/** Trailing slashes stripped so URL joins stay predictable. */
function url(value: string | undefined, fallback: string): string {
  return (value?.trim() || fallback).replace(/\/+$/, "");
}

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * AtomGit (= GitCode) endpoints and credentials. Every URL is configurable so
 * the same code talks to gitcode.com, an atomgit.com host, or the local fake
 * server used in development and e2e tests.
 */
export const atomgitConfig = {
  get webUrl() {
    return url(process.env.ATOMGIT_WEB_URL, "https://gitcode.com");
  },
  get apiUrl() {
    return url(process.env.ATOMGIT_API_URL, "https://api.gitcode.com/api/v5");
  },
  get clientId() {
    return process.env.ATOMGIT_CLIENT_ID?.trim() ?? "";
  },
  get clientSecret() {
    return process.env.ATOMGIT_CLIENT_SECRET?.trim() ?? "";
  },
  /** Only members of this org may sign in; empty disables the check (dev only). */
  get org() {
    return process.env.ATOMGIT_ORG?.trim() ?? "";
  },
  get botToken() {
    return process.env.ATOMGIT_BOT_TOKEN?.trim() ?? "";
  },
  /** "owner/repo" holding one parent issue per scheduled requirement, or "". */
  get parentRepo() {
    return process.env.ATOMGIT_PARENT_REPO?.trim() ?? "";
  },
  get webhookSecret() {
    return process.env.ATOMGIT_WEBHOOK_SECRET?.trim() ?? "";
  },
};

/**
 * Production refuses sign-in when ATOMGIT_ORG is unset unless this explicit
 * opt-out is set (e.g. a deliberately public instance).
 */
export function allowAnyAtomgitUser(): boolean {
  return process.env.CURIA_ALLOW_ANY_ATOMGIT_USER === "1";
}

/** AtomGit logins (lower-cased) that are granted the admin role on every sign-in. */
export function bootstrapAdminLogins(): string[] {
  return list(process.env.CURIA_ADMIN_LOGINS);
}

/** Public origin of this deployment, used in links sent to AtomGit and email. */
export function siteUrl(): string {
  // Preview deployments live on their own URL; the production origin would
  // make better-auth reject their requests.
  if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  if (process.env.BETTER_AUTH_URL) return url(process.env.BETTER_AUTH_URL, "");
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:3000";
}
