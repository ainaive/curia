"use client";

import {
  Bell,
  CalendarRange,
  FileSpreadsheet,
  Gavel,
  Landmark,
  List,
  type LucideIcon,
  SlidersHorizontal,
  SquarePlus,
  Users,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const ICONS = {
  bell: Bell,
  list: List,
  new: SquarePlus,
  import: FileSpreadsheet,
  review: Gavel,
  releases: CalendarRange,
  teams: Landmark,
  devTeams: Wrench,
  users: Users,
  settings: SlidersHorizontal,
} satisfies Record<string, LucideIcon>;

export interface NavItem {
  href: string;
  label: string;
  icon: keyof typeof ICONS;
  badge?: string | number;
}
export interface NavSection {
  title: string;
  items: NavItem[];
}

function isActive(pathname: string, href: string): boolean {
  if (href === "/requirements") {
    return (
      pathname === href ||
      (pathname.startsWith("/requirements/") && pathname !== "/requirements/new")
    );
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SidebarNav({ sections }: { sections: NavSection[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="主导航" className="flex flex-col gap-0.5">
      {sections.map((section, i) => (
        <div key={section.title} className="flex flex-col gap-0.5">
          <div className={cn("px-3 pb-1.5 text-xs text-nav-muted", i > 0 && "pt-4")}>
            {section.title}
          </div>
          {section.items.map((item) => {
            const Icon = ICONS[item.icon];
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-10 items-center gap-2.5 rounded-lg px-3 text-sm text-nav-text no-underline transition-colors hover:bg-nav-hover hover:text-white",
                  active && "bg-nav-active font-medium text-white",
                )}
              >
                <Icon className="size-[18px]" strokeWidth={1.8} aria-hidden />
                {item.label}
                {item.badge !== undefined && (
                  <span className="num ml-auto text-xs text-nav-muted">{item.badge}</span>
                )}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
