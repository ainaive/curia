import { afterEach, expect, setSystemTime, test } from "bun:test";
import { AtomgitClient } from "./client";

afterEach(() => setSystemTime());

test("a request that hangs fails after the timeout instead of holding its job", async () => {
  const hang = ((_url: unknown, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    })) as typeof fetch;
  const client = new AtomgitClient("https://api.example.com/api/v5", "token", hang, 20);
  await expect(client.getIssue("o", "r", 1)).rejects.toThrow();
}, 2_000);

/** A fetch serving `total` issues, `per_page` at a time, and counting requests. */
function pagedIssues(total: number) {
  const calls = { count: 0 };
  const fetchImpl = (async (input: string | URL | Request) => {
    calls.count++;
    const url = new URL(String(input));
    const page = Number(url.searchParams.get("page"));
    const perPage = Number(url.searchParams.get("per_page"));
    const from = (page - 1) * perPage;
    const items = Array.from({ length: Math.max(0, Math.min(perPage, total - from)) }, (_, i) => ({
      number: String(from + i + 1),
      title: "t",
      body: "",
      state: "open",
    }));
    return new Response(JSON.stringify(items));
  }) as typeof fetch;
  return { calls, fetchImpl };
}

test("reads a list of exactly 50 full pages", async () => {
  const { fetchImpl } = pagedIssues(5_000);
  const client = new AtomgitClient("https://api.example.com/api/v5", "token", fetchImpl);
  expect(await client.listIssues("o", "r")).toHaveLength(5_000);
});

test("refuses a list longer than 50 pages", async () => {
  const { fetchImpl } = pagedIssues(5_001);
  const client = new AtomgitClient("https://api.example.com/api/v5", "token", fetchImpl);
  await expect(client.listIssues("o", "r")).rejects.toThrow("超过 5000 条");
});

test("stops a listing that runs past its deadline", async () => {
  const t0 = Date.now();
  setSystemTime(new Date(t0));
  const { calls, fetchImpl } = pagedIssues(5_000);
  const slow = (async (input: string | URL | Request) => {
    setSystemTime(new Date(Date.now() + 30_000));
    return fetchImpl(input);
  }) as typeof fetch;
  const client = new AtomgitClient("https://api.example.com/api/v5", "token", slow);
  await expect(client.listIssues("o", "r", { deadline: t0 + 70_000 })).rejects.toThrow("时限");
  expect(calls.count).toBe(3);
});
