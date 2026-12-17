import { auth } from "@/lib/auth/auth";
import { listProductLines, listRequestingTeams } from "@/server/queries";
import { buildTemplate, xlsxResponse } from "@/server/excel";

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const [teams, productLines] = await Promise.all([listRequestingTeams(), listProductLines()]);
  return xlsxResponse(
    await buildTemplate(
      teams.map((t) => t.name),
      productLines.map((p) => p.name),
    ),
    "Curia 需求导入模板.xlsx",
  );
}
