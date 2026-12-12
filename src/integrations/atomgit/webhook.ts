/**
 * GitCode documents neither the webhook payload nor its signature, so this
 * parser is deliberately liberal (GitCode/Gitee/GitLab-style shapes) and the
 * payload is only used to decide which issue to re-read through the API.
 */
import { timingSafeEqual } from "node:crypto";

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * The shared secret may arrive as `?secret=` on the hook URL, as a token
 * header, or as `password` in the body (GitCode's documented hook "password").
 */
export function webhookAuthorized(
  secret: string,
  { url, headers, body }: { url: URL; headers: Headers; body: Record<string, unknown> | null },
): boolean {
  if (!secret) return false;
  const candidates = [
    url.searchParams.get("secret"),
    headers.get("x-gitcode-token"),
    headers.get("x-gitee-token"),
    headers.get("x-gitlab-token"),
    typeof body?.password === "string" ? body.password : null,
  ];
  return candidates.some((c) => typeof c === "string" && c.length > 0 && safeEqual(c, secret));
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function parseIssueEvent(body: any): { repo: string; number: number; event: string } | null {
  if (!body || typeof body !== "object") return null;
  const repo =
    body.repository?.full_name ??
    body.repository?.path_with_namespace ??
    body.project?.path_with_namespace ??
    (body.repository?.namespace?.path && body.repository?.path
      ? `${body.repository.namespace.path}/${body.repository.path}`
      : null);
  const number = Number(
    body.issue?.number ?? body.issue?.iid ?? body.object_attributes?.iid ?? Number.NaN,
  );
  if (typeof repo !== "string" || !repo.includes("/") || !Number.isFinite(number)) return null;
  const event = String(body.action ?? body.object_attributes?.action ?? body.hook_name ?? "issue");
  return { repo, number, event };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
