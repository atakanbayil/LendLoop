import { describe, expect, test } from "vitest";
import {
  canApprove,
  canCancel,
  canDecline,
  canDeleteTool,
  canEditTool,
  canMarkReturned,
  canRemoveTool,
  canRequest,
  canRequestTool,
  phaseOf,
  toolPhaseOf,
  type Actor,
  type LoanDates,
  type LoanParties,
  type LoanStatus,
  type Verdict,
} from "./lib/policy";

// One loan window used by every boundary table: 10 Dec to 12 Dec.
const START = "2026-12-10";
const END = "2026-12-12";
const BEFORE = "2026-12-09"; // start - 1
const AFTER = "2026-12-13"; // end + 1
const DAYS = [
  ["start-1", BEFORE],
  ["start", START],
  ["end", END],
  ["end+1", AFTER],
] as const;

const owner: Actor = { id: "u_owner", role: "user" };
const borrower: Actor = { id: "u_borrower", role: "user" };
const stranger: Actor = { id: "u_stranger", role: "user" };
const admin: Actor = { id: "u_admin", role: "admin" };

function loan(status: LoanStatus, start = START, end = END): LoanParties {
  return {
    status,
    startDate: start,
    endDate: end,
    ownerId: owner.id,
    borrowerId: borrower.id,
  };
}

function outcome(verdict: Verdict): string {
  return verdict.ok ? "ok" : verdict.code;
}

describe("T-POL-1 phaseOf at day boundaries", () => {
  const table: Record<LoanStatus, [string, string, string, string]> = {
    requested: ["pending", "pending", "expired", "expired"],
    approved: ["reserved", "out", "out", "overdue"],
    declined: ["declined", "declined", "declined", "declined"],
    cancelled: ["cancelled", "cancelled", "cancelled", "cancelled"],
    expired: ["expired", "expired", "expired", "expired"],
    returned: ["returned", "returned", "returned", "returned"],
  };
  for (const [status, expected] of Object.entries(table)) {
    DAYS.forEach(([label, day], index) => {
      test(`${status} on ${label} is ${expected[index]}`, () => {
        expect(phaseOf(loan(status as LoanStatus), day)).toBe(expected[index]);
      });
    });
  }

  test("a returned loan never reads as overdue, whatever the date (INV-04)", () => {
    expect(phaseOf(loan("returned"), "2030-01-01")).toBe("returned");
  });
});

describe("T-POL-2 toolPhaseOf", () => {
  const approved = [loan("approved")];
  const expected = ["reserved", "out", "out", "overdue"];
  DAYS.forEach(([label, day], index) => {
    test(`one approved loan, ${label}: ${expected[index]}`, () => {
      expect(toolPhaseOf({ active: true }, approved, day)).toBe(expected[index]);
    });
  });

  test("no approved loan: available", () => {
    expect(toolPhaseOf({ active: true }, [], START)).toBe("available");
  });

  test("an overdue loan is never shown as available after its end date (ADR-16)", () => {
    expect(toolPhaseOf({ active: true }, approved, AFTER)).not.toBe("available");
  });

  test("only approved loans count", () => {
    const closed: LoanDates[] = [loan("returned"), loan("requested"), loan("cancelled")];
    expect(toolPhaseOf({ active: true }, closed, START)).toBe("available");
  });

  test("ADR-03: a deleted owner's tool reads as removed", () => {
    expect(toolPhaseOf({ active: true, ownerDeleted: true }, [], START)).toBe("removed");
  });

  test("removed wins over any loan", () => {
    expect(toolPhaseOf({ active: false }, approved, START)).toBe("removed");
  });

  test("the busiest phase wins when legacy data holds two approved loans", () => {
    const legacy = [loan("approved", "2026-12-01", "2026-12-05"), loan("approved", "2026-12-20", "2026-12-22")];
    expect(toolPhaseOf({ active: true }, legacy, START)).toBe("overdue");
  });
});

describe("T-POL-3 canApprove at day boundaries", () => {
  const expected = ["ok", "ok", "INVALID_STATE", "INVALID_STATE"];
  DAYS.forEach(([label, day], index) => {
    test(`free tool, ${label}: ${expected[index]}`, () => {
      const verdict = canApprove({
        actor: owner,
        loan: loan("requested"),
        toolActive: true,
        otherApproved: [],
        today: day,
      });
      expect(outcome(verdict)).toBe(expected[index]);
    });
  });

  test("S-01: blocked while an earlier loan is overdue, with a reason and a next step", () => {
    const earlier = loan("approved", "2026-12-01", "2026-12-05");
    const verdict = canApprove({
      actor: owner,
      loan: loan("requested", "2026-12-15", "2026-12-17"),
      toolActive: true,
      otherApproved: [earlier],
      today: START,
    });
    expect(verdict).toEqual({
      ok: false,
      code: "CONFLICT",
      reason: "This tool is overdue with another borrower since 2026-12-06.",
      nextStep: "Mark it returned when you get it back, then approve.",
    });
  });

  test("S-05: blocked by a future reservation even when the dates do not overlap", () => {
    const reservation = loan("approved", "2026-12-20", "2026-12-22");
    const verdict = canApprove({
      actor: owner,
      loan: loan("requested", "2026-12-10", "2026-12-11"),
      toolActive: true,
      otherApproved: [reservation],
      today: BEFORE,
    });
    expect(outcome(verdict)).toBe("CONFLICT");
  });

  test("a stranger and an admin get FORBIDDEN before any state is revealed", () => {
    for (const actor of [stranger, admin, borrower]) {
      const verdict = canApprove({
        actor,
        loan: loan("requested"),
        toolActive: true,
        otherApproved: [loan("approved")],
        today: START,
      });
      expect(outcome(verdict)).toBe("FORBIDDEN");
    }
  });

  test("ADR-03: a deleted borrower's request can't be approved", () => {
    const verdict = canApprove({
      actor: owner,
      loan: loan("requested"),
      toolActive: true,
      borrowerDeleted: true,
      otherApproved: [],
      today: START,
    });
    expect(verdict).toMatchObject({ ok: false, code: "INVALID_STATE", nextStep: "Decline the request." });
  });

  test("removed tool", () => {
    const verdict = canApprove({
      actor: owner,
      loan: loan("requested"),
      toolActive: false,
      otherApproved: [],
      today: START,
    });
    expect(outcome(verdict)).toBe("INVALID_STATE");
  });

  test("terminal states never reopen (INV-04)", () => {
    for (const status of ["declined", "cancelled", "expired", "returned", "approved"] as const) {
      const verdict = canApprove({
        actor: owner,
        loan: loan(status),
        toolActive: true,
        otherApproved: [],
        today: BEFORE,
      });
      expect(outcome(verdict)).toBe("INVALID_STATE");
    }
  });
});

describe("T-POL-11 the 30-day rule applies at request and at approval, never to running loans", () => {
  test("a pending request longer than 30 days can't be approved", () => {
    const long = loan("requested", START, "2027-01-09");
    const verdict = canApprove({ actor: owner, loan: long, toolActive: true, otherApproved: [], today: START });
    expect(verdict).toMatchObject({ ok: false, code: "INVALID_STATE" });
  });

  test("a 30-day pending request can be approved", () => {
    const ok = loan("requested", START, "2027-01-08");
    expect(outcome(canApprove({ actor: owner, loan: ok, toolActive: true, otherApproved: [], today: START }))).toBe("ok");
  });

  test("an approved loan longer than 30 days keeps its phases and can be returned", () => {
    const running = loan("approved", START, "2027-01-09");
    expect(phaseOf(running, "2027-01-09")).toBe("out");
    expect(phaseOf(running, "2027-01-10")).toBe("overdue");
    expect(outcome(canMarkReturned({ actor: owner, loan: running, today: "2027-01-10" }))).toBe("ok");
  });
});

describe("T-POL-4 canDecline", () => {
  const expected = ["ok", "ok", "INVALID_STATE", "INVALID_STATE"];
  DAYS.forEach(([label, day], index) => {
    test(`requested, ${label}: ${expected[index]}`, () => {
      expect(outcome(canDecline({ actor: owner, loan: loan("requested"), today: day }))).toBe(
        expected[index],
      );
    });
  });

  test("only the owner", () => {
    for (const actor of [borrower, stranger, admin]) {
      expect(outcome(canDecline({ actor, loan: loan("requested"), today: START }))).toBe(
        "FORBIDDEN",
      );
    }
  });
});

describe("T-POL-5 canCancel", () => {
  const pendingByBorrower = ["ok", "ok", "INVALID_STATE", "INVALID_STATE"];
  const approvedByEither = ["ok", "INVALID_STATE", "INVALID_STATE", "INVALID_STATE"];
  DAYS.forEach(([label, day], index) => {
    test(`borrower withdraws a request, ${label}: ${pendingByBorrower[index]}`, () => {
      expect(outcome(canCancel({ actor: borrower, loan: loan("requested"), today: day }))).toBe(
        pendingByBorrower[index],
      );
    });
    for (const actor of [owner, borrower]) {
      test(`${actor.id} cancels an approved loan, ${label}: ${approvedByEither[index]}`, () => {
        expect(outcome(canCancel({ actor, loan: loan("approved"), today: day }))).toBe(
          approvedByEither[index],
        );
      });
    }
  });

  test("the owner can't withdraw a request; it is told to decline", () => {
    const verdict = canCancel({ actor: owner, loan: loan("requested"), today: START });
    expect(verdict).toMatchObject({ ok: false, code: "FORBIDDEN", nextStep: "Decline it instead." });
  });

  test("a started loan tells the user what happens next", () => {
    const verdict = canCancel({ actor: borrower, loan: loan("approved"), today: START });
    expect(verdict).toMatchObject({
      ok: false,
      code: "INVALID_STATE",
      nextStep: "The owner marks it returned when the tool is back.",
    });
  });

  test("strangers and admins are forbidden", () => {
    for (const actor of [stranger, admin]) {
      expect(outcome(canCancel({ actor, loan: loan("approved"), today: BEFORE }))).toBe(
        "FORBIDDEN",
      );
    }
  });
});

describe("T-POL-6 canMarkReturned", () => {
  const expected = ["INVALID_STATE", "ok", "ok", "ok"];
  DAYS.forEach(([label, day], index) => {
    test(`owner on an approved loan, ${label}: ${expected[index]}`, () => {
      expect(outcome(canMarkReturned({ actor: owner, loan: loan("approved"), today: day }))).toBe(
        expected[index],
      );
    });
  });

  test("S-07: before the start it points to cancel", () => {
    const verdict = canMarkReturned({ actor: owner, loan: loan("approved"), today: BEFORE });
    expect(verdict).toMatchObject({ nextStep: "Cancel the reservation instead." });
  });

  test("ADR-15: borrower, stranger and admin can't mark returned", () => {
    for (const actor of [borrower, stranger, admin]) {
      expect(outcome(canMarkReturned({ actor, loan: loan("approved"), today: START }))).toBe(
        "FORBIDDEN",
      );
    }
  });

  test("returned is final", () => {
    expect(outcome(canMarkReturned({ actor: owner, loan: loan("returned"), today: START }))).toBe(
      "INVALID_STATE",
    );
  });
});

describe("T-POL-7 canRequest", () => {
  const tool = { ownerId: owner.id, active: true };
  const base = { actor: borrower, tool, today: START, duplicateOpenRequest: false };

  test("start today is allowed; start yesterday is not", () => {
    expect(outcome(canRequest({ ...base, startDate: START, endDate: END }))).toBe("ok");
    expect(outcome(canRequest({ ...base, startDate: BEFORE, endDate: END }))).toBe(
      "INVALID_INPUT",
    );
  });

  // [start, end] is a closed range: 10 Dec to 8 Jan is 30 days, first and last included.
  test.each([
    ["one day", START, "ok"],
    ["29 days", "2027-01-07", "ok"],
    ["30 days", "2027-01-08", "ok"],
    ["31 days", "2027-01-09", "INVALID_INPUT"],
  ])("loan length: %s", (_label, endDate, expected) => {
    expect(outcome(canRequest({ ...base, startDate: START, endDate }))).toBe(expected);
  });

  test("the refusal says the first and last day count", () => {
    const verdict = canRequest({ ...base, startDate: START, endDate: "2027-01-09" });
    expect(verdict).toMatchObject({ ok: false, reason: "A loan can last at most 30 days, counting the first and last day." });
  });

  test("end before start and fake dates", () => {
    expect(outcome(canRequest({ ...base, startDate: END, endDate: START }))).toBe("INVALID_INPUT");
    expect(outcome(canRequest({ ...base, startDate: "2026-02-30", endDate: END }))).toBe(
      "INVALID_INPUT",
    );
  });

  test("own tool (INV-08)", () => {
    expect(
      outcome(canRequest({ ...base, actor: owner, startDate: START, endDate: END })),
    ).toBe("INVALID_INPUT");
  });

  test("removed tool", () => {
    expect(
      outcome(
        canRequest({ ...base, tool: { ...tool, active: false }, startDate: START, endDate: END }),
      ),
    ).toBe("NOT_FOUND");
  });

  test("a busy tool can still be requested; the owner decides after the return", () => {
    expect(outcome(canRequest({ ...base, startDate: AFTER, endDate: AFTER }))).toBe("ok");
  });

  test("duplicate overlapping request", () => {
    expect(
      outcome(canRequest({ ...base, duplicateOpenRequest: true, startDate: START, endDate: END })),
    ).toBe("CONFLICT");
  });
});

describe("T-POL-8 canDeleteTool and canRemoveTool", () => {
  const tool = { ownerId: owner.id, active: true };
  const expected = ["CONFLICT", "CONFLICT", "CONFLICT", "CONFLICT"];
  DAYS.forEach(([label, day], index) => {
    test(`owner delete with an approved loan, ${label}: ${expected[index]}`, () => {
      const verdict = canDeleteTool({ actor: owner, tool, approvedLoans: [loan("approved")], today: day });
      expect(outcome(verdict)).toBe(expected[index]);
    });
  });

  test("ADR-17: an overdue loan still blocks deletion", () => {
    const verdict = canDeleteTool({ actor: owner, tool, approvedLoans: [loan("approved")], today: AFTER });
    expect(verdict).toMatchObject({ code: "CONFLICT", nextStep: "Mark it returned first." });
  });

  test("no open loan: allowed", () => {
    expect(outcome(canDeleteTool({ actor: owner, tool, approvedLoans: [], today: START }))).toBe("ok");
  });

  test("only the owner deletes; only an admin removes", () => {
    expect(outcome(canDeleteTool({ actor: stranger, tool, approvedLoans: [], today: START }))).toBe(
      "FORBIDDEN",
    );
    expect(outcome(canRemoveTool({ actor: owner, tool }))).toBe("FORBIDDEN");
    expect(outcome(canRemoveTool({ actor: admin, tool }))).toBe("ok");
    expect(outcome(canRemoveTool({ actor: admin, tool: { active: false } }))).toBe("INVALID_STATE");
  });
});

describe("T-POL-9 expired: stored by the cron or derived before it runs", () => {
  const stale = loan("requested", BEFORE, END); // start passed, cron not run yet
  const stored = loan("expired", BEFORE, END); // cron already ran

  test("both read as expired", () => {
    expect(phaseOf(stale, START)).toBe("expired");
    expect(phaseOf(stored, START)).toBe("expired");
  });

  test("guards give the same answer with or without the cron", () => {
    for (const row of [stale, stored]) {
      const approve = canApprove({ actor: owner, loan: row, toolActive: true, otherApproved: [], today: START });
      const decline = canDecline({ actor: owner, loan: row, today: START });
      const cancel = canCancel({ actor: borrower, loan: row, today: START });
      for (const verdict of [approve, decline, cancel]) {
        expect(verdict).toMatchObject({
          ok: false,
          code: "INVALID_STATE",
          reason: "The start date passed before this request was approved.",
          nextStep: "Send a new request.",
        });
      }
    }
  });
});

describe("T-POL-10 tool-level verdicts shown on buttons", () => {
  const tool = { ownerId: owner.id, active: true };

  test("canRequestTool: own listing, removed, deleted owner, allowed", () => {
    expect(canRequestTool({ actor: owner, tool })).toMatchObject({
      ok: false,
      code: "INVALID_INPUT",
      nextStep: "Manage it under My listings.",
    });
    expect(outcome(canRequestTool({ actor: borrower, tool: { ...tool, active: false } }))).toBe("NOT_FOUND");
    expect(outcome(canRequestTool({ actor: borrower, tool: { ...tool, ownerDeleted: true } }))).toBe("NOT_FOUND");
    expect(outcome(canRequestTool({ actor: borrower, tool }))).toBe("ok");
  });

  test("canEditTool: only the owner, only while listed", () => {
    expect(outcome(canEditTool({ actor: owner, tool }))).toBe("ok");
    expect(outcome(canEditTool({ actor: stranger, tool }))).toBe("FORBIDDEN");
    expect(outcome(canEditTool({ actor: owner, tool: { ...tool, active: false } }))).toBe("INVALID_STATE");
  });
});
