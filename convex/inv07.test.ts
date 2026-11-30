// INV-07 can_matches_mutation_outcome: every action verdict a query hands the UI
// must predict the mutation exactly. A refused verdict means the mutation refuses
// with the same code; an allowed verdict means the mutation succeeds.
import { describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { addDays, appToday } from "./lib/dates";
import { firstPage, seedUser, setup } from "./test.helpers";

type Status = "requested" | "approved" | "declined" | "cancelled" | "expired" | "returned";
type Verdict = { ok: true } | { ok: false; code: string; reason: string; nextStep?: string };
type LoanSpec = { status: Status; start: number; end: number; borrower?: "user_borrower" | "user_other" };

async function world(loans: LoanSpec[], opts: { deleteBorrower?: boolean; admin?: boolean } = {}) {
  const t = setup();
  const owner = await seedUser(t, { id: "user_owner", email: "owner@example.test", first: "Ayse", last: "Yilmaz", svixId: "s1" });
  const borrower = await seedUser(t, { id: "user_borrower", email: "borrower@example.test", first: "Bora", last: "Kaya", svixId: "s2" });
  await seedUser(t, { id: "user_other", email: "other@example.test", first: "Ceren", last: "Demir", svixId: "s3" });
  const admin = opts.admin
    ? await seedUser(t, { id: "user_admin", email: "admin@example.test", first: "Admin", last: "User", svixId: "s4" })
    : undefined;
  if (admin) await t.mutation(internal.users.setRole, { email: "admin@example.test", role: "admin" });
  const toolId = await owner.mutation(api.tools.create, { name: "Drill", category: "power_tools", condition: "good", description: "" });
  const today = appToday();
  const ids: Id<"loans">[] = [];
  for (const spec of loans) {
    ids.push(
      await t.run(async (ctx) => {
        const tool = await ctx.db.get(toolId);
        const b = await ctx.db
          .query("users")
          .withIndex("byExternalId", (q) => q.eq("externalId", spec.borrower ?? "user_borrower"))
          .unique();
        return await ctx.db.insert("loans", {
          toolId, toolName: tool!.name, ownerId: tool!.ownerId, borrowerId: b!._id,
          startDate: addDays(today, spec.start), endDate: addDays(today, spec.end),
          status: spec.status, createdAt: Date.now(),
        });
      }),
    );
  }
  if (opts.deleteBorrower) {
    await t.mutation(internal.users.applyClerkEvent, {
      svixId: "s-del", version: 1_800_000_000_000, type: "user.deleted", data: { id: "user_borrower" },
    });
  }
  return { t, owner, borrower, admin, toolId, today, ids };
}

async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "ok";
  } catch (error) {
    return (error as { data?: { code?: string } }).data?.code ?? `threw: ${String(error)}`;
  }
}

function expected(verdict: Verdict): string {
  return verdict.ok ? "ok" : verdict.code;
}

const page = { numItems: 20, cursor: null };
const LOAN_ACTIONS = ["approve", "decline", "cancel", "markReturned"] as const;

const scenarios: Array<{ name: string; loans: LoanSpec[]; deleteBorrower?: boolean }> = [
  { name: "pending, starts in 2 days", loans: [{ status: "requested", start: 2, end: 3 }] },
  { name: "pending, starts today", loans: [{ status: "requested", start: 0, end: 1 }] },
  { name: "requested, start passed, cron not run", loans: [{ status: "requested", start: -1, end: 1 }] },
  { name: "reserved", loans: [{ status: "approved", start: 2, end: 3 }] },
  { name: "out", loans: [{ status: "approved", start: -1, end: 1 }] },
  { name: "overdue", loans: [{ status: "approved", start: -5, end: -2 }] },
  { name: "declined", loans: [{ status: "declined", start: 2, end: 3 }] },
  { name: "cancelled", loans: [{ status: "cancelled", start: 2, end: 3 }] },
  { name: "expired (stored)", loans: [{ status: "expired", start: -2, end: -1 }] },
  { name: "returned", loans: [{ status: "returned", start: -5, end: -2 }] },
  {
    name: "pending while another loan is overdue",
    loans: [
      { status: "requested", start: 5, end: 6 },
      { status: "approved", start: -5, end: -2, borrower: "user_other" },
    ],
  },
  { name: "pending from a deleted borrower", loans: [{ status: "requested", start: 2, end: 3 }], deleteBorrower: true },
];

describe("INV-07 can_matches_mutation_outcome: loans.incoming / loans.mine", () => {
  for (const scenario of scenarios) {
    for (const viewer of ["owner", "borrower"] as const) {
      if (viewer === "borrower" && scenario.deleteBorrower) continue;
      for (const action of LOAN_ACTIONS) {
        test(`${scenario.name} · ${viewer} · ${action}`, async () => {
          const w = await world(scenario.loans, { deleteBorrower: scenario.deleteBorrower });
          const user = viewer === "owner" ? w.owner : w.borrower;
          const rows =
            viewer === "owner"
              ? await user.query(api.loans.incoming, { paginationOpts: page, today: w.today })
              : await user.query(api.loans.mine, { paginationOpts: page, today: w.today });
          const row = rows.page.find((r) => r._id === w.ids[0]);
          expect(row, "row is visible to its viewer").toBeDefined();
          const verdict = (row as unknown as { actions: Record<string, Verdict> }).actions[action];
          expect(verdict, `actions.${action} present`).toBeDefined();
          const result = await outcome(() => user.mutation(api.loans[action], { loanId: w.ids[0] }));
          expect(result).toBe(expected(verdict));
        });
      }
    }
  }
});

describe("INV-07 can_matches_mutation_outcome: tools", () => {
  const toolScenarios: Array<{ name: string; loans: LoanSpec[] }> = [
    { name: "free", loans: [] },
    { name: "reserved", loans: [{ status: "approved", start: 2, end: 3 }] },
    { name: "out", loans: [{ status: "approved", start: -1, end: 1 }] },
    { name: "overdue", loans: [{ status: "approved", start: -5, end: -2 }] },
    { name: "returned only", loans: [{ status: "returned", start: -5, end: -2 }] },
  ];

  for (const scenario of toolScenarios) {
    for (const viewer of ["owner", "borrower"] as const) {
      test(`request · ${scenario.name} · ${viewer}`, async () => {
        const w = await world(scenario.loans);
        const user = viewer === "owner" ? w.owner : w.borrower;
        const [row] = (await user.query(api.tools.list, { today: w.today, paginationOpts: firstPage })).page;
        const verdict = (row as unknown as { actions: { request: Verdict } }).actions.request;
        expect(verdict).toBeDefined();
        const result = await outcome(() =>
          user.mutation(api.loans.request, {
            toolId: w.toolId,
            startDate: addDays(w.today, 10),
            endDate: addDays(w.today, 11),
          }),
        );
        expect(result).toBe(expected(verdict));
      });
    }

    test(`owner delete · ${scenario.name}`, async () => {
      const w = await world(scenario.loans);
      const [row] = (await w.owner.query(api.tools.mine, { today: w.today, paginationOpts: firstPage })).page;
      const verdict = (row as unknown as { actions: { remove: Verdict } }).actions.remove;
      expect(verdict).toBeDefined();
      const result = await outcome(() => w.owner.mutation(api.tools.remove, { toolId: w.toolId }));
      expect(result).toBe(expected(verdict));
    });

    test(`admin remove · ${scenario.name}`, async () => {
      const w = await world(scenario.loans, { admin: true });
      const [row] = (await w.admin!.query(api.tools.list, { today: w.today, paginationOpts: firstPage })).page;
      const verdict = (row as unknown as { actions: { adminRemove: Verdict } }).actions.adminRemove;
      expect(verdict).toBeDefined();
      const result = await outcome(() =>
        w.admin!.mutation(api.admin.removeListing, { toolId: w.toolId, reason: "Unsafe" }),
      );
      expect(result).toBe(expected(verdict));
    });
  }
});
