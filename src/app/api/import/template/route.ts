import { auth } from "@/lib/auth/auth";
import { listCommunities } from "@/server/queries";
import { buildTemplate, xlsxResponse } from "@/server/excel";

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const communities = await listCommunities();
  return xlsxResponse(
    await buildTemplate(communities.map((c) => c.name)),
    "Curia 需求导入模板.xlsx",
  );
}
