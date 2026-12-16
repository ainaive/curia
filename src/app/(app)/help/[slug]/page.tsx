import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { findChapter } from "@/lib/manual/chapters";
import { requireUser } from "@/lib/auth/session";
import { ChapterView } from "../chapter-view";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export async function generateMetadata(props: PageProps<"/help/[slug]">): Promise<Metadata> {
  const { slug } = await props.params;
  return { title: findChapter(slug)?.title ?? "帮助" };
}

export default async function HelpChapterPage(props: PageProps<"/help/[slug]">) {
  const [{ slug }] = await Promise.all([props.params, requireUser()]);
  // The index lives at /help, not /help/ with an empty slug.
  const chapter = slug ? findChapter(slug) : undefined;
  if (!chapter) notFound();
  return <ChapterView chapter={chapter} />;
}
