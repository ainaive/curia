import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { db } from "@/db";
import { watcher } from "@/db/schema";
import { canEditContent } from "@/domain/workflow";
import { requireUser, toActor } from "@/lib/auth/session";
import { userCanFileForAnyTeam } from "@/server/actor";
import {
  getRequirementByCode,
  liaisonNamesByTeam,
  listProductLines,
  listRequestingTeams,
  listUsersBrief,
} from "@/server/queries";
import { RequirementForm } from "../../requirement-form";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "编辑需求" };

export default async function EditRequirementPage(props: PageProps<"/requirements/[code]/edit">) {
  const [{ code }, user] = await Promise.all([props.params, requireUser()]);
  const r = await getRequirementByCode(code, user);
  if (!r || !canEditContent(r, toActor(user))) notFound();

  const privileged = userCanFileForAnyTeam(user);
  const [allTeams, productLines, users, watchers] = await Promise.all([
    listRequestingTeams(),
    listProductLines(),
    listUsersBrief(),
    db.select({ userId: watcher.userId }).from(watcher).where(eq(watcher.requirementId, r.id)),
  ]);
  const teams = privileged
    ? allTeams
    : allTeams.filter((t) => t.id === r.teamId || user.teams.some((m) => m.id === t.id));

  return (
    <>
      <PageHeader
        help="submit#谁可以编辑"
        crumbs={[
          { label: "需求列表", href: "/requirements" },
          { label: r.code, href: `/requirements/${r.code}` },
          { label: "编辑" },
        ]}
        actions={<span />}
      />
      <PageBody>
        <PageTitle title={`编辑 ${r.code}`} />
        <RequirementForm
          teams={teams}
          productLines={productLines}
          users={users.filter((u) => u.id !== r.submitterId)}
          liaisonNames={await liaisonNamesByTeam(teams.map((t) => t.id))}
          privileged={privileged}
          liaisonTeamIds={user.teams.filter((t) => t.isLiaison).map((t) => t.id)}
          initial={{
            id: r.id,
            code: r.code,
            status: r.status,
            title: r.title,
            teamId: r.teamId,
            productLineId: r.productLineId ?? "",
            type: r.type,
            modules: r.modules,
            expectedDate: r.expectedDate ?? "",
            descriptionMd: r.descriptionMd,
            value: r.value,
            impact: r.impact,
            urgency: r.urgency,
            urgencyReason: r.urgencyReason ?? "",
            watcherIds: watchers.map((w) => w.userId).filter((id) => id !== r.submitterId),
          }}
        />
      </PageBody>
    </>
  );
}
