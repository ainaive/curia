import { expect, test } from "bun:test";
import { AtomgitClient } from "./client";

test("a request that hangs fails after the timeout instead of holding its job", async () => {
  const hang = ((_url: unknown, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    })) as typeof fetch;
  const client = new AtomgitClient("https://api.example.com/api/v5", "token", hang, 20);
  await expect(client.getIssue("o", "r", 1)).rejects.toThrow();
}, 2_000);
