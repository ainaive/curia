import { and, eq, isNotNull, lte } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { requirement } from "@/db/schema";
import { reconcile, requirementsMissingIssues } from "@/integrations/atomgit/sync";
import { atomgitConfig } from "@/lib/config";
import { enqueueJob, drainJobs } from "@/server/jobs";
import "@/server/job-handlers";
import { today } from "@/server/queries";
import { transitionRequirement } from "@/server/requirements";

export const maxDuration = 300;
/** Stop starting repos this long after the tick began, so reconcile can't eat the drain's time. */
const RECONCILE_UNTIL_MS = 120_000;
/** Stop starting jobs this long after the tick began, leaving room to finish the last one. */
const DRAIN_UNTIL_MS = 240_000;

/**
 * Periodic housekeeping, called by Vercel Cron (or any external scheduler)
 * with `Authorization: Bearer $CRON_SECRET`:
 *  1. 暂缓 requirements whose review date has come return to 待评审;
 *  2. AtomGit: re-queue requirements with missing issues, then reconcile
 *     issue states that webhooks missed, within a time budget;
 *  3. drain the job outbox, retrying anything that failed earlier.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const startedAt = Date.now();

  const due = await db
    .select({ id: requirement.id })
    .from(requirement)
    .where(
      and(
        eq(requirement.status, "deferred"),
        isNotNull(requirement.deferredUntil),
        lte(requirement.deferredUntil, today()),
      ),
    );
  let resumed = 0;
  for (const r of due) {
    try {
      await transitionRequirement({ kind: "system" }, r.id, { type: "resume" });
      resumed++;
    } catch (error) {
      console.error(`[cron] resume ${r.id} failed`, error);
    }
  }

  let reconciled: Awaited<ReturnType<typeof reconcile>> | { error: string } = {
    repos: 0,
    reconciled: 0,
    deferred: 0,
    updated: 0,
    errors: [],
  };
  let requeueError: string | null = null;
  if (atomgitConfig.botToken) {
    // Before reconcile, so that nothing unbounded sits between reconcile's
    // cutoff and the drain. Its own boundary: a failure must not cost the
    // tick its reconcile or drain.
    try {
      for (const id of await requirementsMissingIssues()) {
        await enqueueJob(db, "atomgit.sync", { requirementId: id }, `atomgit.sync:${id}`);
      }
    } catch (error) {
      requeueError = error instanceof Error ? error.message : String(error);
      console.error("[cron] re-queue of missing issues failed", error);
    }
    try {
      reconciled = await reconcile({
        budgetMs: Math.max(0, RECONCILE_UNTIL_MS - (Date.now() - startedAt)),
      });
    } catch (error) {
      reconciled = { error: error instanceof Error ? error.message : String(error) };
    }
  }

  const jobs = await drainJobs(50, {
    budgetMs: Math.max(0, DRAIN_UNTIL_MS - (Date.now() - startedAt)),
  });
  return NextResponse.json({ resumed, reconciled, requeueError, jobs });
}
