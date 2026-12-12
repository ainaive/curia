import { after } from "next/server";
import { drainJobs } from "./jobs";
import "./job-handlers";

/**
 * Runs queued side effects (AtomGit sync, email) right after the response is
 * sent, so the user doesn't wait on AtomGit. Anything that fails is retried
 * by the cron tick.
 */
export function kickJobs() {
  after(async () => {
    try {
      await drainJobs(10);
    } catch (error) {
      console.error("[jobs] post-response drain failed", error);
    }
  });
}
