import type { Metadata } from "next";
import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { requireUser } from "@/lib/auth/session";
import { userCanFileForAnyCommunity } from "@/server/actor";
import { liaisonNamesByCommunity, listCommunities, listUsersBrief } from "@/server/queries";
import { RequirementForm } from "../requirement-form";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "提交需求" };

export default async function NewRequirementPage() {
  const user = await requireUser();
  const privileged = userCanFileForAnyCommunity(user);
  const [allTeams, users] = await Promise.all([listCommunities(), listUsersBrief()]);
  // Filter the full list so each community keeps the product line the form shows.
  const teams = privileged
    ? allTeams
    : allTeams.filter((t) => user.teams.some((m) => m.id === t.id));
  const liaisonNames = await liaisonNamesByCommunity(teams.map((t) => t.id));
  // Preselect the user's own team when there's exactly one to choose from.
  const ownTeams = user.teams.filter((t) => teams.some((x) => x.id === t.id));
  const defaultCommunityId =
    teams.length === 1 ? teams[0].id : ownTeams.length === 1 ? ownTeams[0].id : "";

  return (
    <>
      <PageHeader
        help="submit#填写需求"
        crumbs={[{ label: "需求列表", href: "/requirements" }, { label: "提交需求" }]}
        actions={<span />}
      />
      <PageBody>
        <PageTitle
          title="提交需求"
          description={
            privileged
              ? "描述对 AtomGit 平台的诉求，可为任意社区提交；你提交的需求无需接口人确认，直接进入 RAT 待评审池。"
              : "描述你对 AtomGit 平台的诉求，提交后由社区接口人确认，再进入 RAT 待评审池。"
          }
        />
        {teams.length === 0 ? (
          <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
            {privileged
              ? "系统中还没有社区，请先在「管理 › 社区」中创建社区。"
              : "你还不属于任何社区，请联系管理员把你加入所在社区后再提交需求。"}
          </p>
        ) : (
          <RequirementForm
            teams={teams}
            users={users.filter((u) => u.id !== user.id)}
            liaisonNames={liaisonNames}
            privileged={privileged}
            liaisonCommunityIds={user.teams.filter((t) => t.isLiaison).map((t) => t.id)}
            initial={{
              title: "",
              communityId: defaultCommunityId,
              type: "",
              modules: [],
              expectedDate: "",
              descriptionMd: "",
              value: null,
              impact: "",
              urgency: "",
              urgencyReason: "",
              watcherIds: [],
              onBehalfOf: "",
            }}
          />
        )}
      </PageBody>
    </>
  );
}
