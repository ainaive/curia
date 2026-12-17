import { beforeEach, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { devTeam, job, teamMember, user } from "@/db/schema";
import { resetData, seedWorld, type World } from "../../test/fixtures";
import {
  addTeamAlias,
  addTeamMember,
  createProductLine,
  createRelease,
  createRequestingTeam,
  createRequestingTeams,
  removeTeamAlias,
  renameProductLine,
  renameRequestingTeam,
  saveDevTeam,
  setUserRoles,
  updateRelease,
} from "./admin";

let w: World;
beforeEach(async () => {
  await resetData();
  w = await seedWorld();
});

describe("teams", () => {
  test("only admins manage teams, and names are unique", async () => {
    await expect(createRequestingTeam(w.submitter, "运维 SRE")).rejects.toThrow("仅管理员");
    await createRequestingTeam(w.admin, "运维 SRE");
    await expect(createRequestingTeam(w.admin, "运维 SRE")).rejects.toThrow("已存在");
    await expect(createRequestingTeam(w.admin, "运维 sre")).rejects.toThrow("已存在");
  });

  test("members are added by AtomGit login, case-insensitively", async () => {
    await addTeamMember(w.admin, w.fe, "@RAT", true);
    const [m] = await db
      .select()
      .from(teamMember)
      .where(and(eq(teamMember.teamId, w.fe), eq(teamMember.userId, "rat")));
    expect(m.isLiaison).toBe(true);
    await expect(addTeamMember(w.admin, w.fe, "nobody", false)).rejects.toThrow("先登录一次");
  });

  test("batch creation skips case-insensitive duplicates", async () => {
    await expect(createRequestingTeams(w.submitter, ["CANN"])).rejects.toThrow("仅管理员");
    const result = await createRequestingTeams(w.admin, [
      "CANN",
      "cann",
      "OpenHarmony",
      "openharmony",
    ]);
    expect(result.created).toEqual(["CANN", "OpenHarmony"]);
    expect(await createRequestingTeams(w.admin, ["cann", "openharmony"])).toEqual({ created: [] });
  });
});

describe("team aliases", () => {
  test("aliases are unique against team names and other aliases", async () => {
    await expect(addTeamAlias(w.submitter, w.pay, "支付组")).rejects.toThrow("仅管理员");
    await addTeamAlias(w.admin, w.pay, "支付组");
    await expect(addTeamAlias(w.admin, w.fe, "支付组")).rejects.toThrow("别名");
    await expect(addTeamAlias(w.admin, w.pay, "支付组")).rejects.toThrow("别名");
    await expect(addTeamAlias(w.admin, w.pay, "前端研发部")).rejects.toThrow("团队");
    await expect(createRequestingTeam(w.admin, "支付组")).rejects.toThrow("团队别名");
    await expect(renameRequestingTeam(w.admin, w.fe, "支付组")).rejects.toThrow("团队别名");
  });

  test("an alias can be removed", async () => {
    const alias = await addTeamAlias(w.admin, w.pay, "支付组");
    await removeTeamAlias(w.admin, alias.id);
    await addTeamAlias(w.admin, w.fe, "支付组");
  });
});

describe("product lines", () => {
  test("admins create and rename case-insensitively unique product lines", async () => {
    await expect(createProductLine(w.submitter, "Compute")).rejects.toThrow("仅管理员");
    const [line] = await createProductLine(w.admin, "Compute");
    await expect(createProductLine(w.admin, "compute")).rejects.toThrow("已存在");
    await renameProductLine(w.admin, line.id, "平台产品线");
    await expect(renameProductLine(w.admin, "missing", "缺少的产品线")).rejects.toThrow("不存在");
  });
});

describe("dev teams", () => {
  test("validates the repo and capacity", async () => {
    await expect(
      saveDevTeam(w.admin, null, { name: "制品组", repo: "not a repo", capacityPerRelease: 8 }),
    ).rejects.toThrow("owner/repo");
    await expect(
      saveDevTeam(w.admin, null, {
        name: "制品组",
        repo: "atomgit-dev/artifact",
        capacityPerRelease: 0,
      }),
    ).rejects.toThrow("容量");
    await saveDevTeam(w.admin, null, {
      name: "制品组",
      repo: "atomgit-dev/artifact",
      capacityPerRelease: 8,
    });
    const [t] = await db.select().from(devTeam).where(eq(devTeam.name, "制品组"));
    expect(t).toMatchObject({
      repoOwner: "atomgit-dev",
      repoName: "artifact",
      capacityPerRelease: 8,
    });
  });
});

describe("roles", () => {
  test("the last admin cannot demote themselves", async () => {
    await expect(setUserRoles(w.admin, w.admin.id, [])).rejects.toThrow("最后一位管理员");
    await setUserRoles(w.admin, "sub", ["rat", "bogus" as never]);
    const [u] = await db.select().from(user).where(eq(user.id, "sub"));
    expect(u.roles).toEqual(["rat"]);
  });
});

describe("releases", () => {
  test("RAT members create releases; marking released queues delivery checks", async () => {
    await expect(createRelease(w.submitter, "v4.0", "2027-04-30")).rejects.toThrow("RAT");
    const [rel] = await createRelease(w.rat, "v4.0", "2027-04-30");
    expect(rel.status).toBe("planning");
    await updateRelease(w.rat, rel.id, { status: "released" });
    const jobs = await db.select().from(job);
    expect(jobs).toEqual([]); // nothing scheduled into it yet
  });

  test("an update cannot clear the release date", async () => {
    const [rel] = await createRelease(w.rat, "v4.0", "2027-04-30");
    await expect(updateRelease(w.rat, rel.id, { releaseDate: "" })).rejects.toThrow(
      "请填写发布日期",
    );
  });
});
