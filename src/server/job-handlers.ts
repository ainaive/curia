/**
 * Registers every job handler. Import this module (directly or via
 * run-jobs.ts / the cron route) before draining the queue.
 */
import { registerJobHandler } from "./jobs";
import { sendNotificationEmail } from "./email";

registerJobHandler("email.notification", async (payload) => {
  await sendNotificationEmail(payload as Parameters<typeof sendNotificationEmail>[0]);
});
