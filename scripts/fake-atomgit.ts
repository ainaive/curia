/**
 * A tiny in-memory stand-in for AtomGit (GitCode API v5) used by local
 * development and the e2e suite. It implements just the surface Curia uses:
 *
 *   OAuth   GET  /oauth/authorize          (pick a fake user)
 *           POST /oauth/token
 *   API     GET  /api/v5/user
 *           GET  /api/v5/user/memberships/orgs/:org
 *           POST /api/v5/repos/:owner/issues                (repo in body, as documented)
 *           PATCH /api/v5/repos/:owner/issues/:number       (repo in body)
 *           GET  /api/v5/repos/:owner/:repo/issues[?labels&state&updated_after]  (newest first)
 *           GET  /api/v5/repos/:owner/:repo/issues/:number
 *           POST /api/v5/repos/:owner/:repo/issues/:number/comments
 *           GET|POST /api/v5/repos/:owner/:repo/milestones · PATCH …/milestones/:number
 *           GET|POST /api/v5/repos/:owner/:repo/hooks
 *   Test    POST /__fake/issues/:owner/:repo/:number/state  {"state":"closed"}  → fires webhooks
 *           GET  /__fake/state · POST /__fake/reset
 *
 * Lists are paged like the real API: `page` (from 1) and `per_page` (default
 * 20, at most 100), so code that reads only the first page fails in tests.
 *
 * Run: bun run fake-atomgit   (PORT defaults to 4010)
 */

interface FakeUser {
  id: string;
  login: string;
  name: string;
  email: string | null;
  inOrg: boolean;
}

// Ids are fixed so `bun run db:seed` can pre-link Curia accounts to them.
export const FAKE_USERS: FakeUser[] = [
  { id: "1001", login: "wanglei", name: "王磊", email: "wanglei@example.com", inOrg: true },
  { id: "1002", login: "chenjing", name: "陈静", email: "chenjing@example.com", inOrg: true },
  { id: "1003", login: "linxiaowen", name: "林晓雯", email: "linxiaowen@example.com", inOrg: true },
  { id: "1004", login: "zhoumingyuan", name: "周明远", email: null, inOrg: true },
  { id: "1005", login: "admin", name: "管理员", email: "admin@example.com", inOrg: true },
  { id: "1999", login: "outsider", name: "外部用户", email: "outsider@example.com", inOrg: false },
];
const BOT: FakeUser = {
  id: "1900",
  login: "curia-bot",
  name: "Curia Bot",
  email: null,
  inOrg: true,
};
export const FAKE_BOT_TOKEN = "fake-bot-token";

interface Issue {
  id: number;
  number: number;
  repo: string;
  title: string;
  body: string;
  state: "open" | "closed";
  labels: string[];
  milestone: number | null;
  assignee: string | null;
  comments: string[];
  created_at: string;
  updated_at: string;
}
interface Milestone {
  number: number;
  repo: string;
  title: string;
  due_on: string;
  description: string;
  state: "open" | "closed";
}
interface Hook {
  id: number;
  repo: string;
  url: string;
  password: string;
}

const state = {
  issues: [] as Issue[],
  milestones: [] as Milestone[],
  hooks: [] as Hook[],
  nextIssueId: 1,
  nextIssueNumber: new Map<string, number>(),
};

function reset() {
  state.issues = [];
  state.milestones = [];
  state.hooks = [];
  state.nextIssueId = 1;
  state.nextIssueNumber.clear();
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
const notFound = () => json({ message: "404 Not Found" }, 404);

/** One page of `items`, as `?page=&per_page=` select it. */
function paged<T>(items: T[], url: URL): T[] {
  const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
  const perPage = Math.min(100, Math.max(1, Number(url.searchParams.get("per_page")) || 20));
  return items.slice((page - 1) * perPage, page * perPage);
}

function tokenUser(req: Request, url: URL): FakeUser | null {
  const header = req.headers.get("authorization") ?? "";
  const token =
    header.replace(/^Bearer\s+/i, "") ||
    req.headers.get("private-token") ||
    url.searchParams.get("access_token") ||
    "";
  if (token === FAKE_BOT_TOKEN) return BOT;
  const login = token.startsWith("tok-") ? token.slice(4) : "";
  return FAKE_USERS.find((u) => u.login === login) ?? null;
}

/** Accepts JSON or form bodies, like the real API. */
async function readBody(req: Request): Promise<Record<string, string>> {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const raw = (await req.json()) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v.join(",") : String(v ?? "")]),
    );
  }
  const text = await req.text();
  return Object.fromEntries(new URLSearchParams(text));
}

function issueJson(issue: Issue, base: string) {
  const [owner, repo] = issue.repo.split("/");
  return {
    id: issue.id,
    number: String(issue.number),
    title: issue.title,
    body: issue.body,
    state: issue.state,
    html_url: `${base}/${owner}/${repo}/issues/${issue.number}`,
    labels: issue.labels.map((name, i) => ({ id: i + 1, name, color: "#2B3A8C" })),
    assignee: issue.assignee ? { login: issue.assignee } : null,
    milestone: issue.milestone
      ? { number: issue.milestone, title: findMilestone(issue.repo, issue.milestone)?.title }
      : null,
    repository: { full_name: issue.repo, path: repo, namespace: { path: owner } },
    created_at: issue.created_at,
    updated_at: issue.updated_at,
    finished_at: issue.state === "closed" ? issue.updated_at : null,
  };
}

function findMilestone(repo: string, number: number) {
  return state.milestones.find((m) => m.repo === repo && m.number === number);
}

async function fireWebhooks(issue: Issue, action: string, base: string) {
  for (const hook of state.hooks.filter((h) => h.repo === issue.repo)) {
    const payload = {
      hook_name: "issue_hooks",
      object_kind: "issue",
      action,
      password: hook.password,
      repository: { full_name: issue.repo },
      issue: issueJson(issue, base),
    };
    try {
      await fetch(hook.url, {
        method: "POST",
        headers: { "content-type": "application/json", "X-GitCode-Token": hook.password },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      console.error(`[fake-atomgit] webhook to ${hook.url} failed:`, err);
    }
  }
}

function loginPage(url: URL): Response {
  const redirect = url.searchParams.get("redirect_uri") ?? "";
  const st = url.searchParams.get("state") ?? "";
  const items = FAKE_USERS.map((u) => {
    const target = new URL(redirect);
    target.searchParams.set("code", `code-${u.login}`);
    if (st) target.searchParams.set("state", st);
    return `<li><a href="${target.toString().replace(/"/g, "&quot;")}" data-login="${u.login}">${u.name} (@${u.login})${u.inOrg ? "" : " · 非组织成员"}</a></li>`;
  }).join("");
  return new Response(
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Fake AtomGit 登录</title>
<body style="font-family:system-ui;max-width:480px;margin:48px auto"><h1>Fake AtomGit</h1>
<p>选择要登录的测试账号：</p><ul>${items}</ul></body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

export function startFakeAtomgit(port = Number(process.env.PORT ?? 4010)) {
  return Bun.serve({
    port,
    async fetch(req) {
      const url = new URL(req.url);
      const base = url.origin;
      const path = url.pathname;
      const method = req.method;
      let m: RegExpMatchArray | null;

      // ---- OAuth
      if (method === "GET" && path === "/oauth/authorize") return loginPage(url);
      if (method === "POST" && path === "/oauth/token") {
        const body = { ...Object.fromEntries(url.searchParams), ...(await readBody(req)) };
        const login =
          body.grant_type === "refresh_token"
            ? (body.refresh_token ?? "").replace(/^refresh-/, "")
            : (body.code ?? "").replace(/^code-/, "");
        if (!FAKE_USERS.some((u) => u.login === login)) {
          return json({ error: "invalid_grant" }, 400);
        }
        return json({
          access_token: `tok-${login}`,
          token_type: "bearer",
          expires_in: 1_296_000,
          refresh_token: `refresh-${login}`,
          scope: "all_user all_projects all_issue",
          created_at: Math.floor(Date.now() / 1000),
        });
      }

      // ---- Test controls
      if (method === "POST" && path === "/__fake/reset") {
        reset();
        return json({ ok: true });
      }
      if (method === "GET" && path === "/__fake/state") return json(state);
      if (
        method === "POST" &&
        (m = path.match(/^\/__fake\/issues\/([^/]+)\/([^/]+)\/(\d+)\/state$/))
      ) {
        const issue = state.issues.find(
          (i) => i.repo === `${m![1]}/${m![2]}` && i.number === Number(m![3]),
        );
        if (!issue) return notFound();
        const { state: next } = (await req.json()) as { state: "open" | "closed" };
        issue.state = next;
        issue.updated_at = new Date().toISOString();
        await fireWebhooks(issue, next === "closed" ? "close" : "reopen", base);
        return json(issueJson(issue, base));
      }

      // ---- API
      if (!path.startsWith("/api/v5/")) return notFound();
      const me = tokenUser(req, url);
      if (!me) return json({ message: "401 Unauthorized" }, 401);
      const api = path.slice("/api/v5".length);

      if (method === "GET" && api === "/user") {
        return json({
          id: me.id,
          login: me.login,
          name: me.name,
          email: me.email,
          avatar_url: null,
          html_url: `${base}/${me.login}`,
          type: "User",
        });
      }
      if (method === "GET" && (m = api.match(/^\/user\/memberships\/orgs\/([^/]+)$/))) {
        if (!me.inOrg) return notFound();
        return json({
          state: "active",
          role: "member",
          active: true,
          organization: { login: m[1] },
        });
      }

      if (method === "POST" && (m = api.match(/^\/repos\/([^/]+)\/issues$/))) {
        const body = await readBody(req);
        if (!body.repo || !body.title) return json({ message: "repo and title are required" }, 400);
        const repo = `${m[1]}/${body.repo}`;
        const number = (state.nextIssueNumber.get(repo) ?? 0) + 1;
        state.nextIssueNumber.set(repo, number);
        const now = new Date().toISOString();
        const issue: Issue = {
          id: state.nextIssueId++,
          number,
          repo,
          title: body.title,
          body: body.body ?? "",
          state: "open",
          labels: (body.labels ?? "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          milestone: body.milestone ? Number(body.milestone) : null,
          assignee: body.assignee || null,
          comments: [],
          created_at: now,
          updated_at: now,
        };
        state.issues.push(issue);
        return json(issueJson(issue, base), 201);
      }
      if (method === "PATCH" && (m = api.match(/^\/repos\/([^/]+)\/issues\/(\d+)$/))) {
        const body = await readBody(req);
        const repo = `${m[1]}/${body.repo}`;
        const issue = state.issues.find((i) => i.repo === repo && i.number === Number(m![2]));
        if (!issue) return notFound();
        if (body.title) issue.title = body.title;
        if (body.body !== undefined) issue.body = body.body;
        if (body.state === "close") issue.state = "closed";
        if (body.state === "reopen") issue.state = "open";
        if (body.milestone !== undefined)
          issue.milestone = body.milestone ? Number(body.milestone) : null;
        if (body.labels !== undefined) issue.labels = body.labels.split(",").filter(Boolean);
        issue.updated_at = new Date().toISOString();
        return json(issueJson(issue, base));
      }
      if (method === "GET" && (m = api.match(/^\/repos\/([^/]+)\/([^/]+)\/issues$/))) {
        const repo = `${m[1]}/${m[2]}`;
        const labels = (url.searchParams.get("labels") ?? "").split(",").filter(Boolean);
        const st = url.searchParams.get("state") ?? "all";
        const after = url.searchParams.get("updated_after");
        const list = state.issues.filter(
          (i) =>
            i.repo === repo &&
            labels.every((l) => i.labels.includes(l)) &&
            (st === "all" || i.state === st) &&
            (!after || i.updated_at > after),
        );
        list.sort((a, b) => b.number - a.number);
        return json(paged(list, url).map((i) => issueJson(i, base)));
      }
      if (method === "GET" && (m = api.match(/^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)$/))) {
        const issue = state.issues.find(
          (i) => i.repo === `${m![1]}/${m![2]}` && i.number === Number(m![3]),
        );
        return issue ? json(issueJson(issue, base)) : notFound();
      }
      if (
        method === "POST" &&
        (m = api.match(/^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)\/comments$/))
      ) {
        const issue = state.issues.find(
          (i) => i.repo === `${m![1]}/${m![2]}` && i.number === Number(m![3]),
        );
        if (!issue) return notFound();
        const body = await readBody(req);
        issue.comments.push(body.body ?? "");
        return json({ id: issue.comments.length, body: body.body }, 201);
      }
      if ((m = api.match(/^\/repos\/([^/]+)\/([^/]+)\/milestones$/))) {
        const repo = `${m[1]}/${m[2]}`;
        if (method === "GET") {
          const st = url.searchParams.get("state") ?? "open";
          const list = state.milestones.filter(
            (x) => x.repo === repo && (st === "all" || x.state === st),
          );
          return json(
            paged(list, url).map((x) => ({
              ...x,
              state: x.state === "open" ? "active" : "closed",
            })),
          );
        }
        if (method === "POST") {
          const body = await readBody(req);
          if (!body.title || !body.due_on)
            return json({ message: "title and due_on required" }, 400);
          const milestone: Milestone = {
            number: state.milestones.filter((x) => x.repo === repo).length + 1,
            repo,
            title: body.title,
            due_on: body.due_on,
            description: body.description ?? "",
            state: "open",
          };
          state.milestones.push(milestone);
          return json({ ...milestone, state: "active" }, 201);
        }
      }
      if (method === "PATCH" && (m = api.match(/^\/repos\/([^/]+)\/([^/]+)\/milestones\/(\d+)$/))) {
        const milestone = findMilestone(`${m[1]}/${m[2]}`, Number(m[3]));
        if (!milestone) return notFound();
        const body = await readBody(req);
        if (body.title) milestone.title = body.title;
        if (body.due_on) milestone.due_on = body.due_on;
        if (body.state === "closed" || body.state === "open") milestone.state = body.state;
        return json({ ...milestone, state: milestone.state === "open" ? "active" : "closed" });
      }
      if (method === "GET" && (m = api.match(/^\/repos\/([^/]+)\/([^/]+)\/hooks$/))) {
        const repo = `${m[1]}/${m[2]}`;
        const list = state.hooks.filter((h) => h.repo === repo);
        return json(paged(list, url).map((h) => ({ id: h.id, url: h.url })));
      }
      if (method === "POST" && (m = api.match(/^\/repos\/([^/]+)\/([^/]+)\/hooks$/))) {
        const body = await readBody(req);
        const hook: Hook = {
          id: state.hooks.length + 1,
          repo: `${m[1]}/${m[2]}`,
          url: body.url,
          password: body.password ?? "",
        };
        state.hooks.push(hook);
        return json({ id: hook.id, url: hook.url }, 201);
      }

      return notFound();
    },
  });
}

if (import.meta.main) {
  const server = startFakeAtomgit();
  console.log(`[fake-atomgit] listening on ${server.url}`);
}
