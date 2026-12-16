/**
 * Minimal typed client for the slice of the AtomGit / GitCode v5 API Curia
 * uses. Requests are form-encoded, as the GitCode docs show; responses are
 * normalised because the API is loose with types (issue `number` arrives as a
 * string, milestone state is "active" rather than "open").
 */

export class AtomgitError extends Error {
  constructor(
    readonly status: number,
    readonly method: string,
    readonly path: string,
    body: string,
  ) {
    super(`AtomGit ${method} ${path} → ${status}: ${body.slice(0, 300)}`);
    this.name = "AtomgitError";
  }
}

export interface Issue {
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  url: string;
  labels: string[];
  milestoneNumber: number | null;
  assignee: string | null;
  updatedAt: string | null;
}

export interface Milestone {
  number: number;
  title: string;
  dueOn: string | null;
  state: "open" | "closed";
}

export interface Hook {
  id: number;
  url: string;
}

type Query = Record<string, string | number | undefined | null>;

/** The API's largest page size. */
const PER_PAGE = 100;
/** A list longer than this is treated as an error, not read to the end. */
const MAX_PAGES = 50;
/**
 * Per request. A hung call would otherwise hold its job past the 5-minute
 * stale lock, and another drain would start the same job alongside it.
 */
const REQUEST_TIMEOUT_MS = 30_000;

/* eslint-disable @typescript-eslint/no-explicit-any */
function toIssue(raw: any): Issue {
  const state = String(raw.state ?? "").toLowerCase();
  return {
    number: Number(raw.number ?? raw.iid),
    title: String(raw.title ?? ""),
    body: String(raw.body ?? ""),
    state: state === "closed" || state === "close" ? "closed" : "open",
    url: String(raw.html_url ?? raw.web_url ?? ""),
    labels: Array.isArray(raw.labels)
      ? raw.labels.map((l: any) => (typeof l === "string" ? l : String(l?.name ?? "")))
      : [],
    milestoneNumber:
      raw.milestone && raw.milestone.number != null ? Number(raw.milestone.number) : null,
    assignee: raw.assignee?.login ?? raw.assignee?.username ?? null,
    updatedAt: raw.updated_at ?? null,
  };
}

function toMilestone(raw: any): Milestone {
  const state = String(raw.state ?? "").toLowerCase();
  return {
    number: Number(raw.number ?? raw.id),
    title: String(raw.title ?? ""),
    dueOn: raw.due_on ?? null,
    state: state === "closed" ? "closed" : "open",
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export class AtomgitClient {
  constructor(
    private readonly apiUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = REQUEST_TIMEOUT_MS,
  ) {
    if (!token) throw new Error("ATOMGIT_BOT_TOKEN 未配置，无法同步 AtomGit");
  }

  private async request<T>(
    method: string,
    path: string,
    { query, form }: { query?: Query; form?: Query } = {},
  ): Promise<T> {
    const url = new URL(`${this.apiUrl}${path}`);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
    const init: RequestInit = {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/json",
        ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(this.timeoutMs),
    };
    if (form) {
      const body = new URLSearchParams();
      for (const [k, v] of Object.entries(form)) {
        if (v !== undefined && v !== null) body.set(k, String(v));
      }
      init.body = body.toString();
    }
    const res = await this.fetchImpl(url, init);
    const text = await res.text();
    if (!res.ok) throw new AtomgitError(res.status, method, path, text);
    return (text ? JSON.parse(text) : null) as T;
  }

  /**
   * Reads every page of a list endpoint. The API pages everything (20 items by
   * default), and a caller that stops at the first page silently misses the
   * rest, so all list reads go through here.
   */
  private async list<T>(path: string, query: Query = {}, deadline = Infinity): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; ; page++) {
      if (Date.now() >= deadline) {
        throw new Error(`AtomGit GET ${path} 未在时限内读完（已读 ${page - 1} 页），下次继续`);
      }
      const raw =
        (await this.request<T[]>("GET", path, { query: { ...query, page, per_page: PER_PAGE } })) ??
        [];
      if (raw.length === 0) return out;
      // Exactly MAX_PAGES full pages is fine; anything after them is too much.
      if (page > MAX_PAGES) {
        throw new Error(`AtomGit GET ${path} 返回超过 ${MAX_PAGES * PER_PAGE} 条记录`);
      }
      out.push(...raw);
      if (raw.length < PER_PAGE) return out;
    }
  }

  async getIssue(owner: string, repo: string, number: number): Promise<Issue> {
    return toIssue(await this.request("GET", `/repos/${owner}/${repo}/issues/${number}`));
  }

  async listIssues(
    owner: string,
    repo: string,
    opts: {
      labels?: string[];
      state?: "open" | "closed" | "all";
      updatedAfter?: string;
      /** Stop paging at this time (ms since epoch) with an error. */
      deadline?: number;
    } = {},
  ): Promise<Issue[]> {
    const raw = await this.list<unknown>(
      `/repos/${owner}/${repo}/issues`,
      {
        labels: opts.labels?.join(","),
        state: opts.state ?? "all",
        updated_after: opts.updatedAfter,
      },
      opts.deadline,
    );
    return raw.map(toIssue);
  }

  /** GitCode puts the owner in the path and the repo in the form body. */
  async createIssue(
    owner: string,
    input: {
      repo: string;
      title: string;
      body: string;
      labels: string[];
      milestone?: number | null;
    },
  ): Promise<Issue> {
    return toIssue(
      await this.request("POST", `/repos/${owner}/issues`, {
        form: {
          repo: input.repo,
          title: input.title,
          body: input.body,
          labels: input.labels.join(","),
          milestone: input.milestone ?? undefined,
        },
      }),
    );
  }

  async updateIssue(
    owner: string,
    number: number,
    input: {
      repo: string;
      title: string;
      body?: string;
      state?: "close" | "reopen";
      milestone?: number | null;
    },
  ): Promise<Issue> {
    return toIssue(
      await this.request("PATCH", `/repos/${owner}/issues/${number}`, {
        form: {
          repo: input.repo,
          title: input.title,
          body: input.body,
          state: input.state,
          milestone: input.milestone ?? undefined,
        },
      }),
    );
  }

  async comment(owner: string, repo: string, number: number, body: string): Promise<void> {
    await this.request("POST", `/repos/${owner}/${repo}/issues/${number}/comments`, {
      form: { body },
    });
  }

  async listMilestones(owner: string, repo: string): Promise<Milestone[]> {
    const raw = await this.list<unknown>(`/repos/${owner}/${repo}/milestones`, { state: "all" });
    return raw.map(toMilestone);
  }

  async createMilestone(
    owner: string,
    repo: string,
    input: { title: string; dueOn: string; description?: string },
  ): Promise<Milestone> {
    return toMilestone(
      await this.request("POST", `/repos/${owner}/${repo}/milestones`, {
        form: { title: input.title, due_on: input.dueOn, description: input.description ?? "" },
      }),
    );
  }

  async updateMilestone(
    owner: string,
    repo: string,
    number: number,
    input: { title: string; dueOn: string; state?: "open" | "closed" },
  ): Promise<void> {
    await this.request("PATCH", `/repos/${owner}/${repo}/milestones/${number}`, {
      form: { title: input.title, due_on: input.dueOn, state: input.state },
    });
  }

  async listHooks(owner: string, repo: string): Promise<Hook[]> {
    const raw = await this.list<{ id: number; url: string }>(`/repos/${owner}/${repo}/hooks`);
    return raw.map((h) => ({ id: Number(h.id), url: String(h.url) }));
  }

  async createHook(owner: string, repo: string, input: { url: string; password: string }) {
    await this.request("POST", `/repos/${owner}/${repo}/hooks`, {
      form: {
        url: input.url,
        encryption_type: 0,
        password: input.password,
        issues_events: "true",
        push_events: "false",
        note_events: "false",
        merge_requests_events: "false",
        tag_push_events: "false",
      },
    });
  }
}

export function splitRepo(repo: string): [owner: string, name: string] {
  const [owner, name] = repo.split("/");
  if (!owner || !name) throw new Error(`Invalid repo "${repo}", expected owner/repo`);
  return [owner, name];
}
