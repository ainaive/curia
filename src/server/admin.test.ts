import { beforeEach, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { community, devTeam, job, communityMember, productLine, user } from "@/db/schema";
import { resetData, seedWorld, type World } from "../../test/fixtures";
import {
  addCommunityAlias,
  addCommunityMember,
  createProductLine,
  createRelease,
  createCommunity,
  createCommunities,
  removeCommunityAlias,
  renameProductLine,
  renameCommunity,
  saveDevTeam,
  setCommunityProductLine,
  setUserRoles,
  updateRelease,
} from "./admin";

let w: World;
beforeEach(async () => {
  await resetData();
  w = await seedWorld();
});

describe("communities", () => {
  test("only admins manage communities, and names are unique", async () => {
    await expect(createCommunity(w.submitter, "运维 SRE", w.line)).rejects.toThrow("仅管理员");
    await createCommunity(w.admin, "运维 SRE", w.line);
    await expect(createCommunity(w.admin, "运维 SRE", w.line)).rejects.toThrow("已存在");
    await expect(createCommunity(w.admin, "运维 sre", w.line)).rejects.toThrow("已存在");
  });

  test("members are added by AtomGit login, case-insensitively", async () => {
    await addCommunityMember(w.admin, w.fe, "@RAT", true);
    const [m] = await db
      .select()
      .from(communityMember)
      .where(and(eq(communityMember.communityId, w.fe), eq(communityMember.userId, "rat")));
    expect(m.isLiaison).toBe(true);
    await expect(addCommunityMember(w.admin, w.fe, "nobody", false)).rejects.toThrow("先登录一次");
  });

  test("batch creation skips case-insensitive duplicates", async () => {
    await expect(createCommunities(w.submitter, ["CANN"])).rejects.toThrow("仅管理员");
    const result = await createCommunities(w.admin, ["CANN", "cann", "OpenHarmony", "openharmony"]);
    expect(result.created).toEqual(["CANN", "OpenHarmony"]);
    expect(await createCommunities(w.admin, ["cann", "openharmony"])).toEqual({ created: [] });
  });

  test("batch creation skips an existing community whose key matches its own alias", async () => {
    // A community comes to share a key with its own alias by being renamed
    // to a case variant of it. Re-submitting it from the import wizard must
    // then skip it, not fail the batch over an alias that belongs to it, and
    // the genuinely new communities must still be created.
    const [existing] = await createCommunity(w.admin, "Hi-Spark", w.line);
    await addCommunityAlias(w.admin, existing.id, "HiSpark");
    await renameCommunity(w.admin, existing.id, "HISPARK");
    const result = await createCommunities(w.admin, ["hispark", "CANN"]);
    expect(result.created).toEqual(["CANN"]);
  });
});

describe("team aliases", () => {
  test("aliases are unique against team names and other aliases", async () => {
    await expect(addCommunityAlias(w.submitter, w.pay, "支付组")).rejects.toThrow("仅管理员");
    await addCommunityAlias(w.admin, w.pay, "支付组");
    await expect(addCommunityAlias(w.admin, w.fe, "支付组")).rejects.toThrow("别名");
    await expect(addCommunityAlias(w.admin, w.pay, "支付组")).rejects.toThrow("别名");
    await expect(addCommunityAlias(w.admin, w.pay, "前端研发部")).rejects.toThrow("社区");
    await expect(createCommunity(w.admin, "支付组", w.line)).rejects.toThrow("社区别名");
    await expect(renameCommunity(w.admin, w.fe, "支付组")).rejects.toThrow("社区别名");
  });

  test("an alias can be removed", async () => {
    const alias = await addCommunityAlias(w.admin, w.pay, "支付组");
    await removeCommunityAlias(w.admin, alias.id);
    await addCommunityAlias(w.admin, w.fe, "支付组");
  });

  test("a community may take a name that differs only in case from its own alias", async () => {
    // Seeded communities carry case-variant aliases (Hispark for HiSpark), so
    // renaming to that spelling must not be refused as a conflict.
    await addCommunityAlias(w.admin, w.pay, "Hispark");
    await renameCommunity(w.admin, w.pay, "HiSPARK");
    const [row] = await db.select().from(community).where(eq(community.id, w.pay));
    expect(row.name).toBe("HiSPARK");
    // Another community's alias is still a conflict.
    await addCommunityAlias(w.admin, w.fe, "OtherAlias");
    await expect(renameCommunity(w.admin, w.pay, "OTHERALIAS")).rejects.toThrow("社区别名");
  });
});

describe("community product lines", () => {
  test("an admin moves a community to another product line", async () => {
    const [other] = await db.insert(productLine).values({ name: "计算" }).returning();
    await setCommunityProductLine(w.admin, w.pay, other.id);
    const [row] = await db.select().from(community).where(eq(community.id, w.pay));
    expect(row.productLineId).toBe(other.id);
    await expect(setCommunityProductLine(w.admin, w.pay, "missing")).rejects.toThrow(
      "产品线不存在",
    );
    await expect(setCommunityProductLine(w.submitter, w.pay, other.id)).rejects.toThrow("仅管理员");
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
    await expect(
      saveDevTeam(w.admin, null, { name: "", repo: "atomgit-dev/artifact", capacityPerRelease: 8 }),
    ).rejects.toThrow("请填写团队名称");
    await expect(
      saveDevTeam(w.admin, null, {
        name: "制品组",
        repo: "atomgit-dev/artifact",
        capacityPerRelease: 8,
      }),
    ).rejects.toThrow("开发团队「制品组」已存在");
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
