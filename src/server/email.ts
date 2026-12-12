import { eq } from "drizzle-orm";
import { Resend } from "resend";
import { db } from "@/db";
import { requirement, user } from "@/db/schema";
import { requirementCode } from "@/domain/model";
import { siteUrl } from "@/lib/config";

/** Placeholder addresses minted for AtomGit users with hidden emails can't receive mail. */
function deliverable(email: string): boolean {
  return !email.endsWith("@users.noreply.curia");
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export async function sendNotificationEmail(payload: {
  userId: string;
  title: string;
  body?: string | null;
  requirementId?: string | null;
}) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return;
  const [recipient] = await db.select().from(user).where(eq(user.id, payload.userId));
  if (!recipient || !deliverable(recipient.email)) return;

  let link = siteUrl();
  if (payload.requirementId) {
    const [req] = await db
      .select({ seq: requirement.seq })
      .from(requirement)
      .where(eq(requirement.id, payload.requirementId));
    if (req) link = `${siteUrl()}/requirements/${requirementCode(req.seq)}`;
  }

  const resend = new Resend(key);
  const { error } = await resend.emails.send({
    from: process.env.CURIA_EMAIL_FROM || "Curia <noreply@example.com>",
    to: recipient.email,
    subject: `[Curia] ${payload.title}`,
    text: `${payload.title}\n\n${payload.body ?? ""}\n\n查看详情：${link}`,
    html: `<p>${escapeHtml(payload.title)}</p>${
      payload.body ? `<p style="white-space:pre-wrap">${escapeHtml(payload.body)}</p>` : ""
    }<p><a href="${link}">在 Curia 中查看</a></p>`,
  });
  if (error) throw new Error(`Resend: ${error.message}`);
}
