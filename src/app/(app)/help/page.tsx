import type { Metadata } from "next";
import { findChapter } from "@/lib/manual/chapters";
import { requireUser } from "@/lib/auth/session";
import { ChapterView } from "./chapter-view";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "帮助" };

export default async function HelpIndexPage() {
  await requireUser();
  return <ChapterView chapter={findChapter("")!} />;
}
