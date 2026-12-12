/**
 * Registers every job handler. Import this module (directly or via
 * run-jobs.ts / the cron route) before draining the queue.
 */
import {
  checkDelivery,
  refreshIssue,
  syncRelease,
  syncRequirement,
} from "@/integrations/atomgit/sync";
import { sendNotificationEmail } from "./email";
import { registerJobHandler } from "./jobs";

registerJobHandler("email.notification", async (payload) => {
  await sendNotificationEmail(payload as Parameters<typeof sendNotificationEmail>[0]);
});

registerJobHandler("atomgit.sync", async (payload) => {
  await syncRequirement(String(payload.requirementId));
});

registerJobHandler("atomgit.refresh_issue", async (payload) => {
  await refreshIssue(String(payload.repo), Number(payload.number));
});

registerJobHandler("atomgit.release", async (payload) => {
  await syncRelease(String(payload.releaseId));
});

registerJobHandler("delivery.check", async (payload) => {
  await checkDelivery(String(payload.requirementId));
});
