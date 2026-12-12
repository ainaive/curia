import { getCurrentUser } from "@/lib/auth/session";
import { formatDate } from "@/lib/format";
import { buildListExport, xlsxResponse } from "@/server/excel";
import { listAllRequirements, parseListFilters } from "@/server/queries";

/** Exports the current list view (same filters as /requirements, all pages). */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const url = new URL(request.url);
  const params: Record<string, string> = Object.fromEntries(url.searchParams);
  const rows = await listAllRequirements(user, parseListFilters(params));
  return xlsxResponse(await buildListExport(rows), `Curia 需求列表_${formatDate(new Date())}.xlsx`);
}
