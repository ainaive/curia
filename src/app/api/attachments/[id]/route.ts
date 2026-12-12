import { eq } from "drizzle-orm";
import { db } from "@/db";
import { attachment } from "@/db/schema";
import { auth } from "@/lib/auth/auth";
import { openPrivateBlob } from "@/storage/blob";

/** Streams a private attachment to any signed-in user (all requirements are visible internally). */
export async function GET(request: Request, ctx: RouteContext<"/api/attachments/[id]">) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const { id } = await ctx.params;
  const [row] = await db.select().from(attachment).where(eq(attachment.id, id));
  if (!row) return new Response("Not found", { status: 404 });
  const blob = await openPrivateBlob(row.url);
  if (!blob) return new Response("Not found", { status: 404 });
  return new Response(blob.stream, {
    headers: {
      "content-type": row.contentType ?? blob.blob.contentType ?? "application/octet-stream",
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(row.name)}`,
      "cache-control": "private, max-age=300",
      "x-content-type-options": "nosniff",
    },
  });
}
