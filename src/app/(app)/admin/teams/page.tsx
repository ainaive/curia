import { redirect } from "next/navigation";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

/** Communities replaced requesting teams; keep old links and bookmarks working. */
export default function TeamsRedirect() {
  redirect("/admin/communities");
}
