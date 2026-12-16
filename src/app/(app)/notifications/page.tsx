import { desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { Button } from "@/components/ui/button";
import { db } from "@/db";
import { notification, requirement } from "@/db/schema";
import { requirementCode } from "@/domain/model";
import { formatDateTime } from "@/lib/format";
import { requireUser } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { markAllReadAction } from "./actions";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "通知" };

export default async function NotificationsPage() {
  const user = await requireUser();
  const rows = await db
    .select({ n: notification, seq: requirement.seq })
    .from(notification)
    .leftJoin(requirement, eq(requirement.id, notification.requirementId))
    .where(eq(notification.userId, user.id))
    .orderBy(desc(notification.createdAt))
    .limit(100);
  const unread = rows.filter((r) => !r.n.readAt).length;
  return (
    <>
      <PageHeader help="notifications" crumbs={[{ label: "工作台" }, { label: "通知" }]} />
      <PageBody>
        <PageTitle
          title="通知"
          description={`未读 ${unread} 条 · 显示最近 100 条`}
          actions={
            unread > 0 && (
              <form action={markAllReadAction}>
                <Button type="submit" variant="outline" className="h-10">
                  全部标为已读
                </Button>
              </form>
            )
          }
        />
        {rows.length === 0 ? (
          <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            暂无通知。
          </p>
        ) : (
          <ul className="flex flex-col divide-y rounded-xl border bg-card">
            {rows.map(({ n, seq }) => {
              const body = (
                <>
                  <div className="flex items-start gap-3">
                    <span
                      aria-label={n.readAt ? "已读" : "未读"}
                      className={cn(
                        "mt-1.5 size-2 flex-none rounded-full",
                        n.readAt ? "bg-transparent" : "bg-primary",
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <p className={cn("text-sm", !n.readAt && "font-medium")}>{n.title}</p>
                      {n.body && (
                        <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-muted-foreground">
                          {n.body}
                        </p>
                      )}
                    </div>
                    <span className="num flex-none text-xs text-muted-foreground">
                      {formatDateTime(n.createdAt)}
                    </span>
                  </div>
                </>
              );
              return (
                <li key={n.id}>
                  {seq ? (
                    <Link
                      href={`/requirements/${requirementCode(seq)}`}
                      className="block px-5 py-3 text-foreground no-underline hover:bg-subtle"
                    >
                      {body}
                    </Link>
                  ) : (
                    <div className="px-5 py-3">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </PageBody>
    </>
  );
}
