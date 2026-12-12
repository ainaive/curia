"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { notification } from "@/db/schema";
import { requireUser } from "@/lib/auth/session";

export async function markAllReadAction() {
  const user = await requireUser();
  await db
    .update(notification)
    .set({ readAt: new Date() })
    .where(and(eq(notification.userId, user.id), isNull(notification.readAt)));
  revalidatePath("/", "layout");
}
