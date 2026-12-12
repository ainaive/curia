import { describe, expect, test } from "bun:test";
import { parseIssueEvent, webhookAuthorized } from "./webhook";

describe("webhookAuthorized", () => {
  const url = new URL("https://curia.example/api/webhooks/atomgit");
  test("accepts the secret from the query, a token header or the body", () => {
    const withQuery = new URL(`${url}?secret=s3cret`);
    expect(
      webhookAuthorized("s3cret", { url: withQuery, headers: new Headers(), body: null }),
    ).toBe(true);
    expect(
      webhookAuthorized("s3cret", {
        url,
        headers: new Headers({ "X-GitCode-Token": "s3cret" }),
        body: null,
      }),
    ).toBe(true);
    expect(
      webhookAuthorized("s3cret", { url, headers: new Headers(), body: { password: "s3cret" } }),
    ).toBe(true);
  });

  test("rejects wrong or missing secrets, and an unset server secret", () => {
    expect(
      webhookAuthorized("s3cret", { url, headers: new Headers(), body: { password: "nope" } }),
    ).toBe(false);
    expect(webhookAuthorized("s3cret", { url, headers: new Headers(), body: null })).toBe(false);
    expect(webhookAuthorized("", { url, headers: new Headers(), body: { password: "" } })).toBe(
      false,
    );
  });
});

describe("parseIssueEvent", () => {
  test("GitCode/Gitee style", () => {
    expect(
      parseIssueEvent({
        action: "close",
        repository: { full_name: "atomgit-dev/web" },
        issue: { number: "12" },
      }),
    ).toEqual({ repo: "atomgit-dev/web", number: 12, event: "close" });
  });

  test("GitLab style", () => {
    expect(
      parseIssueEvent({
        object_kind: "issue",
        project: { path_with_namespace: "atomgit-dev/web" },
        object_attributes: { iid: 7, action: "reopen" },
      }),
    ).toEqual({ repo: "atomgit-dev/web", number: 7, event: "reopen" });
  });

  test("ignores payloads that are not about an issue", () => {
    expect(
      parseIssueEvent({ ref: "refs/heads/main", repository: { full_name: "a/b" } }),
    ).toBeNull();
    expect(parseIssueEvent(null)).toBeNull();
  });
});
