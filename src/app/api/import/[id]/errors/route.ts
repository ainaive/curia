import { getCurrentUser } from "@/lib/auth/session";
import { ServiceError } from "@/server/actor";
import { buildErrorReport, xlsxResponse } from "@/server/excel";
import { getImportReview } from "@/server/import";

export async function GET(_request: Request, ctx: RouteContext<"/api/import/[id]/errors">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { id } = await ctx.params;
  try {
    const { job, validated } = await getImportReview(user, id);
    const name = job.fileName.replace(/\.xlsx?$/i, "");
    return xlsxResponse(
      await buildErrorReport(job.header, job.rows, validated),
      `${name}_错误报告.xlsx`,
    );
  } catch (error) {
    if (error instanceof ServiceError) return new Response(error.message, { status: 404 });
    throw error;
  }
}
