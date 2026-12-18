import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { allocation, release, requirement, requirementEvent, syncState } from "@/db/schema";
import { actorFor } from "@/server/actor";
import { updateRelease } from "@/server/admin";
import { createRequirement, transitionRequirement } from "@/server/requirements";
import { FAKE_BOT_TOKEN, startFakeAtomgit } from "../../../scripts/fake-atomgit";
import { requirementInput, resetData, seedWorld, type World } from "../../../test/fixtures";
import type { AtomgitClient, Issue } from "./client";
import {
  atomgitClient,
  checkDelivery,
  reconcile,
  reconcileRepo,
  refreshIssue,
  registerWebhooks,
  syncRequirement,
} from "./sync";

let server: ReturnType<typeof startFakeAtomgit>;
let base: string;
let w: World;

interface FakeState {
  issues: {
    repo: string;
    number: number;
    state: string;
    milestone: number | null;
    labels: string[];
    comments: string[];
    title: string;
  }[];
  milestones: { repo: string; number: number; title: string }[];
  hooks: { repo: string; url: string }[];
}
const fakeState = async (): Promise<FakeState> => (await fetch(`${base}/__fake/state`)).json();
const closeIssue = (repo: string, number: number) =>
  fetch(`${base}/__fake/issues/${repo}/${number}/state`, {
    method: "POST",
    body: JSON.stringify({ state: "closed" }),
  });

beforeAll(() => {
  server = startFakeAtomgit(0);
  base = server.url.origin;
  process.env.ATOMGIT_API_URL = `${base}/api/v5`;
  process.env.ATOMGIT_BOT_TOKEN = FAKE_BOT_TOKEN;
  process.env.ATOMGIT_PARENT_REPO = "atomgit-dev/platform";
  process.env.ATOMGIT_WEBHOOK_SECRET = "hook-secret";
});
afterAll(() => {
  server.stop(true);
  delete process.env.ATOMGIT_PARENT_REPO;
});

beforeEach(async () => {
  await resetData();
  w = await seedWorld();
  await fetch(`${base}/__fake/reset`, { method: "POST" });
});

async function scheduled(teams: "both" | "repo" = "both") {
  const { id, code } = await createRequirement(w.submitter, requirementInput(w.pay), {
    submit: true,
  });
  await transitionRequirement(actorFor(w.liaison), id, { type: "confirm" });
  await transitionRequirement(actorFor(w.rat), id, {
    type: "decide",
    outcome: "accepted",
    reason: "同意",
    confirmedPriority: "P0",
  });
  await transitionRequirement(actorFor(w.rat), id, {
    type: "schedule",
    releaseId: w.v38,
    allocations:
      teams === "both"
        ? [
            { devTeamId: w.repoTeam, isPrimary: true, effort: 1.5 },
            { devTeamId: w.secTeam, isPrimary: false, effort: 1 },
          ]
        : [{ devTeamId: w.repoTeam, isPrimary: true, effort: 1.5 }],
  });
  return { id, code };
}

const allocs = (id: string) => db.select().from(allocation).where(eq(allocation.requirementId, id));
const status = async (id: string) =>
  (await db.select().from(requirement).where(eq(requirement.id, id)))[0].status;

describe("syncRequirement", () => {
  test("creates one issue per dev team on the release milestone, plus a parent issue", async () => {
    const { id, code } = await scheduled();
    await syncRequirement(id);

    const state = await fakeState();
    const children = state.issues.filter((i) => i.repo !== "atomgit-dev/platform");
    expect(children.map((i) => i.repo).sort()).toEqual([
      "atomgit-dev/code-repo",
      "atomgit-dev/security",
    ]);
    for (const i of children) {
      expect(i.labels).toEqual(["curia", code]);
      expect(i.title).toBe(`[${code}] MR 支持多人会签审批`);
      const ms = state.milestones.find((m) => m.repo === i.repo && m.number === i.milestone);
      expect(ms?.title).toBe("v3.8");
    }
    expect(state.issues.filter((i) => i.repo === "atomgit-dev/platform")).toHaveLength(1);

    const rows = await allocs(id);
    expect(rows.every((a) => a.issueNumber && a.issueState === "open")).toBe(true);
    const [req] = await db.select().from(requirement).where(eq(requirement.id, id));
    expect(req.parentIssueRepo).toBe("atomgit-dev/platform");

    const events = await db
      .select()
      .from(requirementEvent)
      .where(eq(requirementEvent.requirementId, id));
    expect(events.some((e) => e.action === "atomgit.issues_created")).toBe(true);
  });

  test("is idempotent, even if a created issue's number was never saved", async () => {
    const { id } = await scheduled("repo");
    await syncRequirement(id);
    await syncRequirement(id);
    // Simulate a crash between creating the issue and saving its number.
    await db
      .update(allocation)
      .set({ issueNumber: null, issueRepo: null })
      .where(eq(allocation.requirementId, id));
    await syncRequirement(id);
    const state = await fakeState();
    expect(state.issues.filter((i) => i.repo === "atomgit-dev/code-repo")).toHaveLength(1);
    expect((await allocs(id))[0].issueNumber).toBe(1);
  });

  test("rescheduling moves issues to the new milestone and closes dropped teams' issues", async () => {
    const { id } = await scheduled();
    await syncRequirement(id);
    await transitionRequirement(actorFor(w.rat), id, {
      type: "reschedule",
      releaseId: w.v39,
      reason: "安全组容量不足",
      allocations: [{ devTeamId: w.repoTeam, isPrimary: true, effort: 2 }],
    });
    await syncRequirement(id);

    const state = await fakeState();
    const sec = state.issues.find((i) => i.repo === "atomgit-dev/security")!;
    expect(sec.state).toBe("closed");
    expect(sec.comments[0]).toContain("自动关闭");
    const repoIssue = state.issues.find((i) => i.repo === "atomgit-dev/code-repo")!;
    const ms = state.milestones.find(
      (m) => m.repo === repoIssue.repo && m.number === repoIssue.milestone,
    );
    expect(ms?.title).toBe("v3.9");
  });

  test("unscheduling closes every issue", async () => {
    const { id } = await scheduled();
    await syncRequirement(id);
    await transitionRequirement(actorFor(w.rat), id, { type: "unschedule", reason: "范围调整" });
    await syncRequirement(id);
    const state = await fakeState();
    expect(
      state.issues
        .filter((i) => i.repo !== "atomgit-dev/platform")
        .every((i) => i.state === "closed"),
    ).toBe(true);
  });
});

describe("delivery", () => {
  test("delivered once every issue is closed and the release is out", async () => {
    const { id } = await scheduled();
    await syncRequirement(id);
    const [a, b] = await allocs(id);

    await closeIssue(a.issueRepo!, a.issueNumber!);
    await refreshIssue(a.issueRepo!, a.issueNumber!);
    expect(await status(id)).toBe("scheduled");

    await closeIssue(b.issueRepo!, b.issueNumber!);
    await reconcile(); // picked up without a webhook
    expect((await allocs(id)).every((x) => x.issueState === "closed")).toBe(true);
    expect(await status(id)).toBe("scheduled"); // release not out yet

    await updateRelease(w.rat, w.v38, { status: "released" });
    expect(await checkDelivery(id)).toBe(true);
    expect(await status(id)).toBe("delivered");
    const [rel] = await db.select().from(release).where(eq(release.id, w.v38));
    expect(rel.status).toBe("released");
  });
});

describe("registerWebhooks", () => {
  test("registers once per repo", async () => {
    const first = await registerWebhooks();
    expect(first.every((r) => r.created)).toBe(true);
    const second = await registerWebhooks();
    expect(second.every((r) => !r.created)).toBe(true);
    const state = await fakeState();
    expect(state.hooks.map((h) => h.repo).sort()).toEqual([
      "atomgit-dev/code-repo",
      "atomgit-dev/platform",
      "atomgit-dev/security",
    ]);
  });
});

describe("reconcile", () => {
  test("one repo failing doesn't stop the others", async () => {
    const { id } = await scheduled();
    await syncRequirement(id);
    const rows = await allocs(id);
    const sec = rows.find((a) => a.issueRepo === "atomgit-dev/security")!;
    const repo = rows.find((a) => a.issueRepo === "atomgit-dev/code-repo")!;
    await closeIssue(sec.issueRepo!, sec.issueNumber!);
    // A repo that can't be read, sorted ahead of the others.
    await db.update(allocation).set({ issueRepo: "aaa-broken" }).where(eq(allocation.id, repo.id));

    const result = await reconcile();
    expect(result.errors.map((e) => e.repo)).toEqual(["aaa-broken"]);
    expect(result.updated).toBe(1);
    const [after] = await db.select().from(allocation).where(eq(allocation.id, sec.id));
    expect(after.issueState).toBe("closed");
  });
});

describe("reconcile deadline", () => {
  afterEach(() => setSystemTime());

  test("stops applying changes at the deadline and keeps the watermark", async () => {
    const { id } = await scheduled("repo");
    await syncRequirement(id);
    const [a] = await allocs(id);
    const t0 = Date.now();
    setSystemTime(new Date(t0));
    // The listing comes back after the deadline with a change to apply.
    const slow = {
      listIssues: async () => {
        setSystemTime(new Date(t0 + 120_000));
        return [{ number: a.issueNumber!, state: "closed", assignee: null } as Issue];
      },
    } as unknown as AtomgitClient;

    await expect(
      reconcileRepo(slow, a.issueRepo!, [{ a, devTeamName: "代码仓" }], t0 + 60_000),
    ).rejects.toThrow("时限");
    expect((await allocs(id))[0].issueState).toBe("open");
    const [state] = await db.select().from(syncState).where(eq(syncState.repo, a.issueRepo!));
    expect(state.lastReconciledAt).toBeNull();
  });
});

describe("reconcile rotation", () => {
  test("each run starts with the repo attempted longest ago, so every repo gets a turn", async () => {
    const { id } = await scheduled();
    await syncRequirement(id);
    for (const a of await allocs(id)) await closeIssue(a.issueRepo!, a.issueNumber!);

    // No budget: each run still reconciles one repo, the least recently tried.
    const first = await reconcile({ budgetMs: 0 });
    expect(first).toMatchObject({ repos: 2, reconciled: 1, deferred: 1, updated: 1 });
    const second = await reconcile({ budgetMs: 0 });
    expect(second).toMatchObject({ reconciled: 1, deferred: 1, updated: 1 });
    expect((await allocs(id)).every((a) => a.issueState === "closed")).toBe(true);
  });
});

describe("reading past the first page", () => {
  test("reconcile sees an issue that is not among the 100 most recent", async () => {
    const { id } = await scheduled("repo");
    await syncRequirement(id);
    const [a] = await allocs(id);
    await closeIssue(a.issueRepo!, a.issueNumber!);
    // 100 newer Curia issues push it onto the second page.
    const client = atomgitClient();
    for (let i = 0; i < 100; i++) {
      await client.createIssue("atomgit-dev", {
        repo: "code-repo",
        title: `[CUR-X${i}] 其他需求`,
        body: "",
        labels: ["curia"],
      });
    }
    await reconcile();
    expect((await allocs(id))[0].issueState).toBe("closed");
  });

  test("adopts a release's milestone that is not on the first page", async () => {
    const client = atomgitClient();
    for (let i = 0; i < 100; i++) {
      await client.createMilestone("atomgit-dev", "code-repo", {
        title: `v0.${i}`,
        dueOn: "2026-01-01",
      });
    }
    await client.createMilestone("atomgit-dev", "code-repo", {
      title: "v3.8",
      dueOn: "2026-08-01",
    });
    const { id } = await scheduled("repo");
    await syncRequirement(id);
    const state = await fakeState();
    const v38 = state.milestones.filter(
      (m) => m.repo === "atomgit-dev/code-repo" && m.title === "v3.8",
    );
    expect(v38.map((m) => m.number)).toEqual([101]);
    expect(state.issues.find((i) => i.repo === "atomgit-dev/code-repo")?.milestone).toBe(101);
  });

  test("finds its webhook after other hooks fill the first page of 100", async () => {
    const client = atomgitClient();
    for (let i = 0; i < 100; i++) {
      await client.createHook("atomgit-dev", "code-repo", {
        url: `https://ci.example.com/hook/${i}`,
        password: "x",
      });
    }
    await registerWebhooks();
    const again = await registerWebhooks();
    expect(again.every((r) => !r.created)).toBe(true);
    const ours = (await fakeState()).hooks.filter(
      (h) => h.repo === "atomgit-dev/code-repo" && !h.url.startsWith("https://ci."),
    );
    expect(ours).toHaveLength(1);
  });
});
