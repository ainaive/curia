import { describe, expect, test } from "bun:test";
import type { Status } from "./model";
import {
  availableActions,
  canEditContent,
  confirmationBypass,
  daysLate,
  isOverdue,
  transition,
  type Actor,
  type RequirementSnapshot,
} from "./workflow";

const submitter: Actor = { kind: "user", id: "u-sub", roles: [], liaisonCommunityIds: [] };
const liaison: Actor = { kind: "user", id: "u-lia", roles: [], liaisonCommunityIds: ["t-pay"] };
const otherLiaison: Actor = { kind: "user", id: "u-x", roles: [], liaisonCommunityIds: ["t-fe"] };
const rat: Actor = { kind: "user", id: "u-rat", roles: ["rat"], liaisonCommunityIds: [] };
const chair: Actor = { kind: "user", id: "u-chair", roles: ["rat_chair"], liaisonCommunityIds: [] };
const admin: Actor = { kind: "user", id: "u-adm", roles: ["admin"], liaisonCommunityIds: [] };
const system: Actor = { kind: "system" };

function req(status: Status, extra: Partial<RequirementSnapshot> = {}): RequirementSnapshot {
  return {
    id: "r-1",
    status,
    submitterId: "u-sub",
    communityId: "t-pay",
    appealUsed: false,
    releaseId: null,
    ...extra,
  };
}

function to(result: ReturnType<typeof transition>) {
  if (!result.ok) throw new Error(`expected ok, got: ${result.error}`);
  return result.to;
}

describe("submission and liaison confirmation", () => {
  test("a submitter's draft goes to the liaison", () => {
    expect(to(transition(req("draft"), { type: "submit" }, submitter))).toBe("submitted");
  });

  test("a liaison submitting for their own team skips confirmation", () => {
    const own = req("draft", { submitterId: "u-lia" });
    expect(to(transition(own, { type: "submit" }, liaison))).toBe("pending_review");
  });

  test("RAT members, the chair and admins skip confirmation for any team", () => {
    for (const actor of [rat, chair, admin]) {
      const own = req("draft", { submitterId: (actor as { id: string }).id });
      expect(to(transition(own, { type: "submit" }, actor))).toBe("pending_review");
      expect(to(transition({ ...own, status: "returned" }, { type: "resubmit" }, actor))).toBe(
        "pending_review",
      );
    }
    expect(confirmationBypass("t-pay", liaison)).toBe("liaison");
    expect(confirmationBypass("t-pay", rat)).toBe("privileged");
    expect(confirmationBypass("t-pay", otherLiaison)).toBeNull();
    expect(confirmationBypass("t-pay", submitter)).toBeNull();
  });

  test("only the submitter can submit their draft", () => {
    expect(transition(req("draft"), { type: "submit" }, rat).ok).toBe(false);
  });

  test("the team's liaison or an admin confirms; other teams' liaisons cannot", () => {
    expect(to(transition(req("submitted"), { type: "confirm" }, liaison))).toBe("pending_review");
    expect(to(transition(req("submitted"), { type: "confirm" }, admin))).toBe("pending_review");
    expect(transition(req("submitted"), { type: "confirm" }, otherLiaison).ok).toBe(false);
  });

  test("returning needs a reason, and the submitter resubmits", () => {
    expect(transition(req("submitted"), { type: "return", reason: "  " }, liaison)).toEqual({
      ok: false,
      error: "请填写退回理由",
    });
    const r = transition(req("submitted"), { type: "return", reason: "缺少验收标准" }, liaison);
    expect(r).toMatchObject({ ok: true, to: "returned", reason: "缺少验收标准" });
    expect(to(transition(req("returned"), { type: "resubmit" }, submitter))).toBe("submitted");
  });
});

describe("RAT decisions", () => {
  const base = { type: "decide" as const, reason: "与 Q1 平台治理目标一致" };

  test("only RAT members (or the chair) decide", () => {
    const action = { ...base, outcome: "rejected" as const };
    expect(transition(req("pending_review"), action, rat).ok).toBe(true);
    expect(transition(req("pending_review"), action, chair).ok).toBe(true);
    expect(transition(req("pending_review"), action, admin).ok).toBe(false);
    expect(transition(req("pending_review"), action, submitter).ok).toBe(false);
  });

  test("every decision needs a reason", () => {
    const r = transition(req("pending_review"), { ...base, outcome: "rejected", reason: "" }, rat);
    expect(r).toEqual({ ok: false, error: "请填写决议理由" });
  });

  test("accepting requires a confirmed priority and persists it", () => {
    expect(transition(req("pending_review"), { ...base, outcome: "accepted" }, rat).ok).toBe(false);
    const r = transition(
      req("pending_review"),
      { ...base, outcome: "accepted", confirmedPriority: "P0" },
      rat,
    );
    expect(r).toMatchObject({ ok: true, to: "accepted", patch: { confirmedPriority: "P0" } });
  });

  test("deferring requires a review date", () => {
    expect(transition(req("pending_review"), { ...base, outcome: "deferred" }, rat).ok).toBe(false);
    const r = transition(
      req("pending_review"),
      { ...base, outcome: "deferred", deferredUntil: "2027-04-01" },
      rat,
    );
    expect(r).toMatchObject({ ok: true, to: "deferred", patch: { deferredUntil: "2027-04-01" } });
  });

  test("asking for clarification requires saying what is missing", () => {
    expect(transition(req("pending_review"), { ...base, outcome: "needs_info" }, rat).ok).toBe(
      false,
    );
    expect(
      to(
        transition(
          req("pending_review"),
          { ...base, outcome: "needs_info", infoRequest: "补充超时策略" },
          rat,
        ),
      ),
    ).toBe("needs_info");
  });

  test("a duplicate must point at another requirement", () => {
    expect(
      transition(
        req("pending_review"),
        { ...base, outcome: "duplicate", duplicateOfId: "r-1" },
        rat,
      ).ok,
    ).toBe(false);
    expect(
      transition(
        req("pending_review"),
        { ...base, outcome: "duplicate", duplicateOfId: "r-2" },
        rat,
      ),
    ).toMatchObject({ ok: true, to: "duplicate", patch: { duplicateOfId: "r-2" } });
  });

  test("the submitter (or liaison) supplements a needs_info request back into review", () => {
    expect(
      to(transition(req("needs_info"), { type: "supplement", note: "已补充" }, submitter)),
    ).toBe("pending_review");
    expect(to(transition(req("needs_info"), { type: "supplement", note: "已补充" }, liaison))).toBe(
      "pending_review",
    );
  });

  test("deferred requirements return to review via the system or RAT", () => {
    expect(transition(req("deferred"), { type: "resume" }, system)).toMatchObject({
      ok: true,
      to: "pending_review",
      patch: { deferredUntil: null },
    });
    expect(transition(req("deferred"), { type: "resume" }, submitter).ok).toBe(false);
  });
});

describe("appeals", () => {
  test("a rejected submitter may appeal exactly once", () => {
    const r = transition(req("rejected"), { type: "appeal", reason: "合规硬性要求" }, submitter);
    expect(r).toMatchObject({ ok: true, to: "pending_review", patch: { appealUsed: true } });
    expect(
      transition(
        req("rejected", { appealUsed: true }),
        { type: "appeal", reason: "再次申诉" },
        submitter,
      ),
    ).toEqual({ ok: false, error: "每个需求只能申诉一次" });
  });
});

describe("scheduling", () => {
  const allocations = [
    { devTeamId: "d-repo", isPrimary: true, effort: 1.5 },
    { devTeamId: "d-sec", isPrimary: false, effort: 1 },
  ];

  test("RAT or admin schedules an accepted requirement into a release", () => {
    const r = transition(
      req("accepted"),
      { type: "schedule", releaseId: "rel-38", allocations },
      admin,
    );
    expect(r).toMatchObject({ ok: true, to: "scheduled", patch: { releaseId: "rel-38" } });
    expect(
      transition(req("accepted"), { type: "schedule", releaseId: "rel-38", allocations }, liaison)
        .ok,
    ).toBe(false);
  });

  test("allocations need exactly one primary team and positive effort", () => {
    const noPrimary = allocations.map((a) => ({ ...a, isPrimary: false }));
    expect(
      transition(
        req("accepted"),
        { type: "schedule", releaseId: "r", allocations: noPrimary },
        rat,
      ),
    ).toEqual({ ok: false, error: "请指定且只指定一个主责团队" });
    expect(
      transition(
        req("accepted"),
        {
          type: "schedule",
          releaseId: "r",
          allocations: [{ devTeamId: "d", isPrimary: true, effort: 0 }],
        },
        rat,
      ).ok,
    ).toBe(false);
    expect(
      transition(req("accepted"), { type: "schedule", releaseId: "r", allocations: [] }, rat).ok,
    ).toBe(false);
  });

  test("moving to another release or unscheduling needs a reason", () => {
    const scheduled = req("scheduled", { releaseId: "rel-38" });
    expect(
      transition(scheduled, { type: "reschedule", releaseId: "rel-39", reason: "" }, rat).ok,
    ).toBe(false);
    expect(
      transition(scheduled, { type: "reschedule", releaseId: "rel-38", reason: "x" }, rat).ok,
    ).toBe(false);
    expect(
      transition(scheduled, { type: "reschedule", releaseId: "rel-39", reason: "容量不足" }, rat),
    ).toMatchObject({ ok: true, to: "scheduled", patch: { releaseId: "rel-39" } });
    expect(transition(scheduled, { type: "unschedule", reason: "范围调整" }, rat)).toMatchObject({
      ok: true,
      to: "accepted",
      patch: { releaseId: null },
    });
  });

  test("only the system marks delivery; only admins reopen", () => {
    expect(transition(req("scheduled"), { type: "deliver" }, admin).ok).toBe(false);
    expect(to(transition(req("scheduled"), { type: "deliver" }, system))).toBe("delivered");
    expect(to(transition(req("delivered"), { type: "reopen", reason: "回归缺陷" }, admin))).toBe(
      "scheduled",
    );
  });
});

describe("withdrawal and editing", () => {
  test("submitters withdraw open requirements but not decided ones", () => {
    expect(to(transition(req("pending_review"), { type: "withdraw" }, submitter))).toBe(
      "withdrawn",
    );
    expect(transition(req("accepted"), { type: "withdraw" }, submitter).ok).toBe(false);
    expect(transition(req("pending_review"), { type: "withdraw" }, rat).ok).toBe(false);
  });

  test("submitters edit until review starts; RAT and admins edit open requirements", () => {
    expect(canEditContent(req("returned"), submitter)).toBe(true);
    expect(canEditContent(req("pending_review"), submitter)).toBe(false);
    expect(canEditContent(req("scheduled"), rat)).toBe(true);
    expect(canEditContent(req("withdrawn"), admin)).toBe(false);
  });

  test("a draft is its submitter's alone, even for RAT and admins", () => {
    expect(canEditContent(req("draft"), submitter)).toBe(true);
    expect(canEditContent(req("draft"), rat)).toBe(false);
    expect(canEditContent(req("draft"), admin)).toBe(false);
  });

  test("availableActions lists what the detail page should offer", () => {
    expect(availableActions(req("submitted"), liaison).sort()).toEqual(["confirm", "return"]);
    expect(availableActions(req("pending_review"), submitter)).toEqual(["withdraw"]);
    expect(availableActions(req("pending_review"), rat)).toEqual(["decide"]);
    expect(availableActions(req("rejected"), submitter)).toEqual(["appeal"]);
  });

  test("illegal source states are refused", () => {
    expect(transition(req("draft"), { type: "confirm" }, liaison)).toEqual({
      ok: false,
      error: "当前状态不允许此操作",
    });
  });
});

describe("dates", () => {
  test("overdue means past the expected date and still open", () => {
    expect(isOverdue("2026-12-05", "scheduled", "2026-12-12")).toBe(true);
    expect(isOverdue("2026-12-05", "delivered", "2026-12-12")).toBe(false);
    expect(isOverdue("2026-12-12", "scheduled", "2026-12-12")).toBe(false);
    expect(isOverdue(null, "scheduled", "2026-12-12")).toBe(false);
  });

  test("daysLate matches the detail-page example (12-05 → 01-22 is 48 days)", () => {
    expect(daysLate("2026-12-05", "2027-01-22")).toBe(48);
    expect(daysLate("2027-03-01", "2027-02-26")).toBe(-3);
  });
});
