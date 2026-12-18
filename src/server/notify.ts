/**
 * In-app notifications, plus an email job per recipient when email is
 * configured (RESEND_API_KEY). Written inside the caller's transaction so a
 * rolled-back change never notifies anyone.
 */
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { Executor } from "@/db";
import { notification, communityMember, user, watcher } from "@/db/schema";
import { enqueueJob } from "./jobs";

export interface NotificationInput {
  kind: string;
  title: string;
  body?: string | null;
  requirementId?: string | null;
}

export function emailEnabled(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
}

export async function notify(
  tx: Executor,
  userIds: Iterable<string | null | undefined>,
  input: NotificationInput,
  { exclude }: { exclude?: string | null } = {},
) {
  const recipients = [...new Set([...userIds].filter((id): id is string => Boolean(id)))].filter(
    (id) => id !== exclude,
  );
  if (recipients.length === 0) return;
  await tx.insert(notification).values(
    recipients.map((userId) => ({
      userId,
      requirementId: input.requirementId ?? null,
      kind: input.kind,
      title: input.title,
      body: input.body ?? null,
    })),
  );
  if (emailEnabled()) {
    for (const userId of recipients) {
      await enqueueJob(tx, "email.notification", { userId, ...input });
    }
  }
}

export async function liaisonIds(tx: Executor, communityId: string): Promise<string[]> {
  const rows = await tx
    .select({ userId: communityMember.userId })
    .from(communityMember)
    .where(and(eq(communityMember.communityId, communityId), eq(communityMember.isLiaison, true)));
  return rows.map((r) => r.userId);
}

export async function watcherIds(tx: Executor, requirementId: string): Promise<string[]> {
  const rows = await tx
    .select({ userId: watcher.userId })
    .from(watcher)
    .where(eq(watcher.requirementId, requirementId));
  return rows.map((r) => r.userId);
}

export async function usersWithRole(tx: Executor, roles: string[]): Promise<string[]> {
  const rows = await tx
    .select({ id: user.id, roles: user.roles })
    .from(user)
    .where(isNotNull(user.roles));
  return rows.filter((r) => r.roles.some((role) => roles.includes(role))).map((r) => r.id);
}

export async function emailsFor(tx: Executor, userIds: string[]) {
  if (userIds.length === 0) return [];
  return tx
    .select({ id: user.id, email: user.email, name: user.name })
    .from(user)
    .where(inArray(user.id, userIds));
}
