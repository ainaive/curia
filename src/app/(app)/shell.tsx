import { and, eq, isNull, sql } from "drizzle-orm";
import { LogOut } from "lucide-react";
import { SidebarNav, type NavSection } from "@/components/curia/sidebar-nav";
import { db } from "@/db";
import { notification } from "@/db/schema";
import { UserAvatar } from "@/components/curia/user-avatar";
import {
  getCurrentUser,
  isLiaisonUser,
  isRatUser,
  roleSummary,
  type CurrentUser,
} from "@/lib/auth/session";
import { signOut } from "./actions";

function sectionsFor(user: CurrentUser, unread: number): NavSection[] {
  const isAdmin = user.roles.includes("admin");
  const work: NavSection = {
    title: "工作台",
    items: [
      { href: "/requirements", label: "需求列表", icon: "list" },
      { href: "/requirements/new", label: "提交需求", icon: "new" },
      {
        href: "/notifications",
        label: "通知",
        icon: "bell",
        ...(unread > 0 ? { badge: unread > 99 ? "99+" : unread } : {}),
      },
      ...(isAdmin || isLiaisonUser(user)
        ? [{ href: "/import", label: "Excel 导入", icon: "import" as const }]
        : []),
      { href: "/help", label: "帮助", icon: "help" },
    ],
  };
  const review: NavSection = {
    title: "评审与排期",
    items: [
      ...(isRatUser(user) ? [{ href: "/review", label: "RAT 评审", icon: "review" as const }] : []),
      { href: "/releases", label: "版本排期", icon: "releases" },
    ],
  };
  const admin: NavSection = {
    title: "管理",
    items: [
      { href: "/admin/communities", label: "社区与接口人", icon: "teams" },
      { href: "/admin/product-lines", label: "产品线", icon: "productLines" },
      { href: "/admin/dev-teams", label: "开发团队", icon: "devTeams" },
      { href: "/admin/users", label: "用户与角色", icon: "users" },
      { href: "/admin/settings", label: "系统设置", icon: "settings" },
    ],
  };
  return isAdmin ? [work, review, admin] : [work, review];
}

/** Navigation and the user panel both depend on the session, so they stream together. */
export async function SidebarContent() {
  const user = await getCurrentUser();
  if (!user) return null;
  const [{ unread }] = await db
    .select({ unread: sql<number>`count(*)::int` })
    .from(notification)
    .where(and(eq(notification.userId, user.id), isNull(notification.readAt)));
  return (
    <>
      <SidebarNav sections={sectionsFor(user, unread)} />
      <div className="mt-auto flex items-center gap-2.5 rounded-[10px] bg-nav-panel p-3 max-lg:order-2 max-lg:mt-0 max-lg:ml-auto max-lg:bg-transparent max-lg:p-0">
        <UserAvatar name={user.name} size={34} />
        <div className="min-w-0 flex-1 max-lg:hidden">
          <div className="truncate text-sm font-medium text-white">{user.name}</div>
          <div className="truncate text-xs text-nav-muted">{roleSummary(user)}</div>
        </div>
        <form action={signOut}>
          <button
            type="submit"
            aria-label="退出登录"
            className="flex size-8 items-center justify-center rounded-lg text-nav-text hover:bg-nav-hover hover:text-white"
          >
            <LogOut className="size-4" aria-hidden />
          </button>
        </form>
      </div>
    </>
  );
}

export function SidebarSkeleton() {
  return (
    <div className="flex flex-col gap-2 px-3" aria-hidden>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="h-8 rounded-lg bg-nav-hover/60" />
      ))}
    </div>
  );
}
