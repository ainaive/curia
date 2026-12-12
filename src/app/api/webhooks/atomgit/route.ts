import { NextResponse } from "next/server";
import { db } from "@/db";
import { webhookDelivery } from "@/db/schema";
import { parseIssueEvent, webhookAuthorized } from "@/integrations/atomgit/webhook";
import { atomgitConfig } from "@/lib/config";
import { enqueueJob } from "@/server/jobs";
import { kickJobs } from "@/server/run-jobs";

/**
 * AtomGit issue webhooks. Treated as a hint only: we record the delivery and
 * queue a re-read of the issue through the API, which is the source of truth.
 */
export async function POST(request: Request) {
  const url = new URL(request.url);
  let body: Record<string, unknown> | null = null;
  const raw = await request.text();
  try {
    body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  } catch {
    body = Object.fromEntries(new URLSearchParams(raw));
  }
  if (!webhookAuthorized(atomgitConfig.webhookSecret, { url, headers: request.headers, body })) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const event = parseIssueEvent(body);
  // Never persist the shared secret.
  const stored = { ...body };
  delete stored.password;
  await db.transaction(async (tx) => {
    await tx.insert(webhookDelivery).values({
      repo: event?.repo ?? null,
      event: event?.event ?? null,
      issueNumber: event?.number ?? null,
      payload: stored,
    });
    if (event) {
      await enqueueJob(
        tx,
        "atomgit.refresh_issue",
        { repo: event.repo, number: event.number },
        `atomgit.refresh_issue:${event.repo}#${event.number}`,
      );
    }
  });
  if (event) kickJobs();
  return NextResponse.json({ ok: true });
}
