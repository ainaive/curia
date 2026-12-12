import { describe, expect, test } from "bun:test";
import { canonicalRedirect } from "./canonical-host";

const prod = { VERCEL_ENV: "production", BETTER_AUTH_URL: "https://atomgit.ainaive.com" };

describe("canonicalRedirect", () => {
  test("sends production vercel.app visits to the canonical domain, keeping path and query", () => {
    expect(canonicalRedirect("curia-opal.vercel.app", "/requirements?tab=mine", prod)).toBe(
      "https://atomgit.ainaive.com/requirements?tab=mine",
    );
    expect(canonicalRedirect("curia-j64wy11hi-hutusis-projects.vercel.app", "/", prod)).toBe(
      "https://atomgit.ainaive.com/",
    );
  });

  test("leaves the canonical domain and other hosts alone", () => {
    expect(canonicalRedirect("atomgit.ainaive.com", "/login", prod)).toBeNull();
    expect(canonicalRedirect("ATOMGIT.ainaive.com", "/login", prod)).toBeNull();
    expect(canonicalRedirect("localhost:3000", "/login", prod)).toBeNull();
  });

  test("is inactive outside production or without a canonical URL", () => {
    expect(
      canonicalRedirect("curia-git-x.vercel.app", "/", { ...prod, VERCEL_ENV: "preview" }),
    ).toBeNull();
    expect(
      canonicalRedirect("curia-opal.vercel.app", "/", { VERCEL_ENV: "production" }),
    ).toBeNull();
    expect(
      canonicalRedirect("curia-opal.vercel.app", "/", { ...prod, BETTER_AUTH_URL: "not a url" }),
    ).toBeNull();
  });
});
