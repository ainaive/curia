import Link from "next/link";
import { Suspense } from "react";
import { CuriaMark } from "@/components/curia/logo";
import { SidebarContent, SidebarSkeleton } from "./shell";

// Every page under (app) is per-user and reads the session, so navigations
// can't be served from a prerendered shell; let them block on the server
// (the documented opt-out for authenticated routes under Cache Components).
export const instant = false;

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-screen flex-wrap bg-background">
      {/* The coloured column stretches with the page; the content inside sticks. */}
      <div className="flex max-w-full flex-[1_1_232px] bg-nav lg:max-w-[232px]">
        {/* Below lg: a compact top bar (logo + avatar, then a scrolling nav row). */}
        <aside className="flex w-full flex-col gap-[22px] px-3 py-5 max-lg:flex-row max-lg:flex-wrap max-lg:items-center max-lg:gap-x-3 max-lg:gap-y-2 max-lg:py-3 lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto">
          <Link
            href="/requirements"
            className="flex items-center gap-2.5 px-2 py-1 no-underline max-lg:order-1"
          >
            <CuriaMark />
            <div>
              <div className="text-lg leading-[22px] font-bold tracking-wide text-white">Curia</div>
              <div className="text-xs leading-4 text-[#9AA3B8] max-lg:hidden">AtomGit 需求评审</div>
            </div>
          </Link>
          <Suspense fallback={<SidebarSkeleton />}>
            <SidebarContent />
          </Suspense>
        </aside>
      </div>
      <main className="flex min-w-0 flex-[999_1_560px] flex-col">{children}</main>
    </div>
  );
}
