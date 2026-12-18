import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/session";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

/** Communities replaced requesting teams; keep old links and bookmarks working. */
export default async function TeamsRedirect() {
  await requireAdmin();
  redirect("/admin/communities");
}
