import type { Metadata } from "next";
import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { requireUser } from "@/lib/auth/session";
import { liaisonNamesByTeam, listRequestingTeams, listUsersBrief } from "@/server/queries";
import { RequirementForm } from "../requirement-form";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "提交需求" };

export default async function NewRequirementPage() {
  const user = await requireUser();
  const isAdmin = user.roles.includes("admin");
  const [allTeams, users] = await Promise.all([listRequestingTeams(), listUsersBrief()]);
  const teams = isAdmin ? allTeams : user.teams.map((t) => ({ id: t.id, name: t.name }));
  const liaisonNames = await liaisonNamesByTeam(teams.map((t) => t.id));

  return (
    <>
      <PageHeader
        crumbs={[{ label: "需求列表", href: "/requirements" }, { label: "提交需求" }]}
        actions={<span />}
      />
      <PageBody>
        <PageTitle
          title="提交需求"
          description="描述你对 AtomGit 平台的诉求，提交后由团队接口人确认，再进入 RAT 待评审池。"
        />
        {teams.length === 0 ? (
          <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
            你还不属于任何团队，请联系管理员把你加入所在团队后再提交需求。
          </p>
        ) : (
          <RequirementForm
            teams={teams}
            users={users.filter((u) => u.id !== user.id)}
            liaisonNames={liaisonNames}
            initial={{
              title: "",
              teamId: teams.length === 1 ? teams[0].id : "",
              type: "",
              modules: [],
              expectedDate: "",
              descriptionMd: "",
              value: null,
              impact: "",
              urgency: "",
              urgencyReason: "",
              watcherIds: [],
            }}
          />
        )}
      </PageBody>
    </>
  );
}
