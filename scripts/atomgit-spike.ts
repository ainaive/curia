/**
 * Checks Curia's assumptions against the real AtomGit / GitCode API, using the
 * same client the app uses. Read-only unless --write is passed; with --write
 * it creates (and closes) one milestone-tagged test issue in SPIKE_REPO.
 *
 *   ATOMGIT_API_URL=https://api.gitcode.com/api/v5 \
 *   ATOMGIT_BOT_TOKEN=<personal access token> \
 *   ATOMGIT_ORG=<org> SPIKE_REPO=<owner/repo> \
 *   bun run atomgit:spike [--write]
 *
 * Record the output in docs/atomgit-api-notes.md.
 */
import { AtomgitClient, AtomgitError, splitRepo } from "../src/integrations/atomgit/client";

const apiUrl = process.env.ATOMGIT_API_URL ?? "https://api.gitcode.com/api/v5";
const token = process.env.ATOMGIT_BOT_TOKEN ?? "";
const org = process.env.ATOMGIT_ORG ?? "";
const repo = process.env.SPIKE_REPO ?? "";
const write = process.argv.includes("--write");

if (!token || !repo) {
  console.error("Set ATOMGIT_BOT_TOKEN and SPIKE_REPO=owner/repo (and optionally ATOMGIT_ORG).");
  process.exit(1);
}

const client = new AtomgitClient(apiUrl, token);
const [owner, name] = splitRepo(repo);
const results: { check: string; ok: boolean; detail: string }[] = [];

async function check(label: string, fn: () => Promise<string>) {
  try {
    const detail = await fn();
    results.push({ check: label, ok: true, detail });
    console.log(`✓ ${label}: ${detail}`);
  } catch (error) {
    const detail = error instanceof AtomgitError ? error.message : String(error);
    results.push({ check: label, ok: false, detail });
    console.log(`✗ ${label}: ${detail}`);
  }
}

async function raw(path: string) {
  const res = await fetch(`${apiUrl}${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  return { status: res.status, body: await res.text() };
}

await check("GET /user (token works, field shapes)", async () => {
  const r = await raw("/user");
  const u = JSON.parse(r.body);
  return `status ${r.status}; id=${JSON.stringify(u.id)} (${typeof u.id}), login=${u.login}, email=${u.email ? "present" : "missing"}`;
});

if (org) {
  await check(`GET /user/memberships/orgs/${org}`, async () => {
    const r = await raw(`/user/memberships/orgs/${encodeURIComponent(org)}`);
    return `status ${r.status}; body ${r.body.slice(0, 200)}`;
  });
}

await check("GET milestones (shape of state/number)", async () => {
  const list = await client.listMilestones(owner, name);
  return `${list.length} milestones; first: ${JSON.stringify(list[0] ?? null)}`;
});

await check("GET hooks (list endpoint exists)", async () => {
  const hooks = await client.listHooks(owner, name);
  return `${hooks.length} hooks`;
});

if (write) {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
  let milestoneNumber: number | null = null;
  let issueNumber: number | null = null;

  await check("POST milestone (form body, due_on format)", async () => {
    const m = await client.createMilestone(owner, name, {
      title: `curia-spike-${stamp}`,
      dueOn: "2027-12-31",
      description: "Curia API spike — safe to delete",
    });
    milestoneNumber = m.number;
    return `created #${m.number} state=${m.state}`;
  });

  await check("POST issue with labels + milestone (repo in body)", async () => {
    const issue = await client.createIssue(owner, {
      repo: name,
      title: `[CUR-SPIKE] Curia API spike ${stamp}`,
      body: "Created by scripts/atomgit-spike.ts — safe to close.\n\n<!-- curia:allocation:spike -->",
      labels: ["curia", "CUR-SPIKE"],
      milestone: milestoneNumber,
    });
    issueNumber = issue.number;
    return `#${issue.number}; labels=${JSON.stringify(issue.labels)} (auto-created?); milestone=${issue.milestoneNumber} (sent ${milestoneNumber}: ${issue.milestoneNumber === milestoneNumber ? "number accepted" : "MISMATCH — field may need the internal id"})`;
  });

  await check("GET issues?labels=CUR-SPIKE (label filter + body marker)", async () => {
    const list = await client.listIssues(owner, name, { labels: ["CUR-SPIKE"], state: "all" });
    const found = list.find((i) => i.number === issueNumber);
    return `${list.length} result(s); marker kept in body: ${found?.body.includes("curia:allocation:spike") ?? false}`;
  });

  await check("POST comment + PATCH state=close", async () => {
    if (!issueNumber) throw new Error("no issue");
    await client.comment(owner, name, issueNumber, "Curia spike: closing.");
    const closed = await client.updateIssue(owner, issueNumber, {
      repo: name,
      title: `[CUR-SPIKE] Curia API spike ${stamp}`,
      state: "close",
    });
    return `state after close: ${closed.state}`;
  });

  await check("PATCH milestone state=closed", async () => {
    if (!milestoneNumber) throw new Error("no milestone");
    await client.updateMilestone(owner, name, milestoneNumber, {
      title: `curia-spike-${stamp}`,
      dueOn: "2027-12-31",
      state: "closed",
    });
    return "ok";
  });
} else {
  console.log("\n(read-only run; pass --write to test issue and milestone creation)");
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
