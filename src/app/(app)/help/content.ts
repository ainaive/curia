/**
 * The manual's Markdown, bundled into the server build as strings by the
 * `*.md` Turbopack rule in next.config.ts, so nothing reads the filesystem at
 * runtime. This is the only module that imports Markdown: keep it out of
 * anything `bun test` loads.
 */
import type { ManualSlug } from "@/lib/manual/chapters";
import admin from "../../../../docs/manual/admin.md";
import faq from "../../../../docs/manual/faq.md";
import gettingStarted from "../../../../docs/manual/getting-started.md";
import importChapter from "../../../../docs/manual/import.md";
import liaison from "../../../../docs/manual/liaison.md";
import notifications from "../../../../docs/manual/notifications.md";
import index from "../../../../docs/manual/README.md";
import releases from "../../../../docs/manual/releases.md";
import review from "../../../../docs/manual/review.md";
import statuses from "../../../../docs/manual/statuses.md";
import submit from "../../../../docs/manual/submit.md";

export const MANUAL_SOURCE: Record<ManualSlug, string> = {
  "": index,
  "getting-started": gettingStarted,
  submit,
  statuses,
  notifications,
  faq,
  liaison,
  import: importChapter,
  review,
  releases,
  admin,
};
