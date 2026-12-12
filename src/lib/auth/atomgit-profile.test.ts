import { describe, expect, test } from "bun:test";
import { isActiveMembership, toCuriaProfile } from "./atomgit-profile";

describe("toCuriaProfile", () => {
  test("maps the AtomGit user fields", () => {
    expect(
      toCuriaProfile({
        id: 1234,
        login: "wanglei",
        name: "王磊",
        email: "wanglei@example.com",
        avatar_url: "https://cdn/avatar.png",
      }),
    ).toEqual({
      id: "1234",
      login: "wanglei",
      name: "王磊",
      email: "wanglei@example.com",
      image: "https://cdn/avatar.png",
      emailVerified: false,
    });
  });

  test("falls back to the login and a placeholder email", () => {
    const p = toCuriaProfile({ id: "77", login: "chenjing", name: "", email: null });
    expect(p.name).toBe("chenjing");
    expect(p.email).toBe("atomgit-77@users.noreply.curia");
    expect(p.image).toBeNull();
  });
});

describe("isActiveMembership", () => {
  test("accepts active members", () => {
    expect(isActiveMembership({ active: true, role: "member" })).toBe(true);
    expect(isActiveMembership({ state: "active" })).toBe(true);
    expect(isActiveMembership({ role: "admin" })).toBe(true);
  });

  test("rejects pending or missing memberships", () => {
    expect(isActiveMembership({ state: "pending", role: "member" })).toBe(false);
    expect(isActiveMembership({ active: false, role: "member" })).toBe(false);
    expect(isActiveMembership(null)).toBe(false);
    expect(isActiveMembership({})).toBe(false);
  });
});
