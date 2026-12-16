import { auth } from "@/lib/auth/auth";
import { getAttachment } from "@/server/queries";
import { openPrivateBlob } from "@/storage/blob";

/**
 * Streams a private attachment to a signed-in user who can see its
 * requirement: anyone, except for another user's requirement that was never
 * submitted (a draft, or a draft they withdrew).
 */
export async function GET(request: Request, ctx: RouteContext<"/api/attachments/[id]">) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const { id } = await ctx.params;
  const row = await getAttachment(id, session.user.id);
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
