import { afterEach, describe, expect, test, vi } from "vitest";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
import { api, internal } from "./_generated/api";
import { addDays, appToday } from "./lib/dates";
import { expectCode, firstPage, scheduledJobs, seedUser, setup } from "./test.helpers";

const drill = {
  name: "Bosch drill",
  category: "power_tools" as const,
  condition: "good" as const,
  description: "Corded drill",
};

describe("public and access", () => {
  test("T-PUB-1 public list fields", async () => {
    const t = setup();
    const owner = await seedUser(t, {
      id: "user_owner",
      email: "owner@example.test",
      first: "Ayse",
      last: "Yilmaz",
      svixId: "svix_owner",
    });
    const toolId = await owner.mutation(api.tools.create, drill);
    // Give the tool a photo with a seed credit, so leaving them out is shown, not assumed.
    const photo = await t.run(async (ctx) => ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" })));
    const credit = { author: "NIOSH", license: "Public domain", source: "https://commons.wikimedia.org/wiki/File:Drill.jpg" };
    await t.action(internal.tools.setImage, { toolId, storageId: photo, credit });
    const rows = (await t.query(api.public.listAvailableTools, { today: appToday(), paginationOpts: firstPage })).page;
    expect(rows).toHaveLength(1);
    // Name, category and the photo with its seed credit; the id is the list key.
    // No owner, dates, badge or availability detail (ADR-25, a deliberate
    // deviation from the brief's "name and category only").
    expect(Object.keys(rows[0]).sort()).toEqual(["_id", "category", "image", "name"]);
    expect(Object.keys(rows[0].image ?? {}).sort()).toEqual(["credit", "url"]);
    expect(rows[0].image?.credit).toEqual(credit);
  });

  test("T-PUB-2 hides a tool on loan today and a removed tool", async () => {
    const t = setup();
    const owner = await seedUser(t, {
      id: "user_owner",
      email: "owner@example.test",
      first: "Ayse",
      last: "Yilmaz",
      svixId: "svix_owner",
    });
    const borrower = await seedUser(t, {
      id: "user_borrower",
      email: "borrower@example.test",
      first: "Mehmet",
      last: "Demir",
      svixId: "svix_borrower",
    });
    const today = appToday();
    const onLoan = await owner.mutation(api.tools.create, { ...drill, name: "Drill" });
    const removed = await owner.mutation(api.tools.create, {
      ...drill,
      name: "Hose",
      category: "garden",
    });
    const visible = await owner.mutation(api.tools.create, {
      ...drill,
      name: "Tent",
      category: "camping",
    });
    const loanId = await borrower.mutation(api.loans.request, {
      toolId: onLoan,
      startDate: today,
      endDate: today,
    });
    await owner.mutation(api.loans.approve, { loanId });
    await owner.mutation(api.tools.remove, { toolId: removed });
    const rows = (await t.query(api.public.listAvailableTools, { today: appToday(), paginationOpts: firstPage })).page;
    expect(rows.map((row) => row._id)).toEqual([visible]);
  });

  test("T-RBAC-1 signed out and unprovisioned", async () => {
    const t = setup();
    await expectCode(t.mutation(api.tools.create, drill), "UNAUTHENTICATED");
    const stranger = t.withIdentity({ subject: "user_missing" });
    await expectCode(stranger.mutation(api.tools.create, drill), "NOT_PROVISIONED");
  });

  test("T-RBAC-2 edit another user's tool", async () => {
    const t = setup();
    const { owner, other, toolId } = await pair(t);
    await expectCode(
      other.mutation(api.tools.update, { toolId, ...drill, name: "Renamed" }),
      "FORBIDDEN",
    );
    expect(owner).toBeTruthy();
  });

  test("T-RBAC-3 remove another user's tool", async () => {
    const t = setup();
    const { other, toolId } = await pair(t);
    await expectCode(other.mutation(api.tools.remove, { toolId }), "FORBIDDEN");
  });
});

async function pair(t: ReturnType<typeof setup>) {
  const owner = await seedUser(t, {
    id: "user_owner",
    email: "owner@example.test",
    first: "Ayse",
    last: "Yilmaz",
    svixId: "svix_owner",
  });
  const other = await seedUser(t, {
    id: "user_other",
    email: "other@example.test",
    first: "Can",
    last: "Kaya",
    svixId: "svix_other",
  });
  const toolId = await owner.mutation(api.tools.create, drill);
  return { owner, other, toolId };
}

describe("loan rules", () => {
  test("T-DOM-1 invalid dates", async () => {
    const t = setup();
    const owner = await seedUser(t, {
      id: "user_owner",
      email: "owner@example.test",
      first: "Ayse",
      last: "Yilmaz",
      svixId: "svix_owner",
    });
    const borrower = await seedUser(t, {
      id: "user_borrower",
      email: "borrower@example.test",
      first: "Mehmet",
      last: "Demir",
      svixId: "svix_borrower",
    });
    const toolId = await owner.mutation(api.tools.create, drill);
    const today = appToday();
    const cases: [string, string][] = [
      ["2026-99-99", today],
      ["2027-02-30", "2027-03-01"],
      ["2026-12-10T00:00:00Z", "2026-12-12"],
      [addDays(today, 3), addDays(today, 1)],
      [addDays(today, -1), today],
      [today, addDays(today, 31)],
    ];
    for (const [startDate, endDate] of cases) {
      await expectCode(
        borrower.mutation(api.loans.request, { toolId, startDate, endDate }),
        "INVALID_INPUT",
      );
    }
  });

  test("T-DOM-2 request own tool", async () => {
    const t = setup();
    const owner = await seedUser(t, {
      id: "user_owner",
      email: "owner@example.test",
      first: "Ayse",
      last: "Yilmaz",
      svixId: "svix_owner",
    });
    const toolId = await owner.mutation(api.tools.create, drill);
    const today = appToday();
    await expectCode(
      owner.mutation(api.loans.request, {
        toolId,
        startDate: today,
        endDate: addDays(today, 1),
      }),
      "INVALID_INPUT",
    );
  });

  test("T-DOM-3 request removed tool", async () => {
    const t = setup();
    const { owner, other, toolId } = await pair(t);
    await owner.mutation(api.tools.remove, { toolId });
    const today = appToday();
    await expectCode(
      other.mutation(api.loans.request, {
        toolId,
        startDate: today,
        endDate: today,
      }),
      "NOT_FOUND",
    );
  });

  test("T-DOM-4 overlapping open request", async () => {
    const t = setup();
    const { other, toolId } = await pair(t);
    const today = appToday();
    await other.mutation(api.loans.request, {
      toolId,
      startDate: today,
      endDate: addDays(today, 2),
    });
    await expectCode(
      other.mutation(api.loans.request, {
        toolId,
        startDate: addDays(today, 1),
        endDate: addDays(today, 3),
      }),
      "CONFLICT",
    );
  });

  test("T-DOM-7 expireRequests writes one event each", async () => {
    const t = setup();
    const { other, toolId } = await pair(t);
    const today = appToday();
    const loanId = await other.mutation(api.loans.request, {
      toolId,
      startDate: addDays(today, 2),
      endDate: addDays(today, 4),
    });
    await t.mutation(internal.testing.setLoanDates, {
      loanId,
      startDate: addDays(today, -2),
      endDate: addDays(today, -1),
    });
    const result = await t.mutation(internal.loans.expireRequests, {});
    expect(result).toEqual({ expired: 1, done: true });
    const events = await t.run(async (ctx) =>
      ctx.db.query("outbox").withIndex("byLoan", (q) => q.eq("loanId", loanId)).take(10),
    );
    expect(events.map((event) => event.type)).toContain("request.expired");
  });

  test("T-RBAC-4 approve or decline as non-owner", async () => {
    const t = setup();
    const { other, toolId } = await pair(t);
    const today = appToday();
    const loanId = await other.mutation(api.loans.request, {
      toolId,
      startDate: today,
      endDate: addDays(today, 1),
    });
    await expectCode(other.mutation(api.loans.approve, { loanId }), "FORBIDDEN");
    await expectCode(other.mutation(api.loans.decline, { loanId }), "FORBIDDEN");
  });

  test("T-RBAC-5 markReturned as borrower, owner, and admin", async () => {
    const t = setup();
    const { owner, other, toolId } = await pair(t);
    const admin = await seedUser(t, {
      id: "user_admin",
      email: "admin@example.test",
      first: "Admin",
      last: "User",
      svixId: "svix_admin",
    });
    await t.mutation(internal.users.setRole, {
      email: "admin@example.test",
      role: "admin",
    });
    const today = appToday();
    // ADR-15: only the owner marks a loan returned, and only once it has started.
    const loanId = await other.mutation(api.loans.request, {
      toolId,
      startDate: today,
      endDate: addDays(today, 2),
    });
    await owner.mutation(api.loans.approve, { loanId });
    await expectCode(other.mutation(api.loans.markReturned, { loanId }), "FORBIDDEN");
    await expectCode(admin.mutation(api.loans.markReturned, { loanId }), "FORBIDDEN");
    await owner.mutation(api.loans.markReturned, { loanId });
  });

  test("T-RBAC-6 admin.removeListing", async () => {
    const t = setup();
    const { other, toolId } = await pair(t);
    const today = appToday();
    const loanId = await other.mutation(api.loans.request, {
      toolId,
      startDate: addDays(today, 1),
      endDate: addDays(today, 2),
    });
    await expectCode(
      other.mutation(api.admin.removeListing, { toolId, reason: "spam" }),
      "FORBIDDEN",
    );
    const admin = await seedUser(t, {
      id: "user_admin",
      email: "admin@example.test",
      first: "Admin",
      last: "User",
      svixId: "svix_admin",
    });
    await t.mutation(internal.users.setRole, {
      email: "admin@example.test",
      role: "admin",
    });
    const jobs = scheduledJobs(t);
    await admin.mutation(api.admin.removeListing, { toolId, reason: "spam" });
    await jobs.drain();
    const loan = await t.run(async (ctx) => ctx.db.get(loanId));
    expect(loan?.status).toBe("declined");
    const events = await t.run(async (ctx) =>
      ctx.db.query("outbox").withIndex("byLoan", (q) => q.eq("loanId", loanId)).take(10),
    );
    expect(events.some((event) => event.type === "request.declined")).toBe(true);
  });

  test("T-RBAC-7 admin lists are forbidden to a user", async () => {
    const t = setup();
    const { other } = await pair(t);
    await expectCode(
      other.query(api.admin.allLoans, { paginationOpts: { numItems: 10, cursor: null } }),
      "FORBIDDEN",
    );
    await expectCode(
      other.query(api.admin.listUsers, { paginationOpts: { numItems: 10, cursor: null } }),
      "FORBIDDEN",
    );
  });

  test("T-RBAC-8 setTrustedLender", async () => {
    const t = setup();
    const { owner, other } = await pair(t);
    const ownerId = await t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("byExternalId", (q) => q.eq("externalId", "user_owner"))
        .unique();
      if (!user) throw new Error("missing owner");
      return user._id;
    });
    await expectCode(
      other.mutation(api.admin.setTrustedLender, { userId: ownerId, trusted: true }),
      "FORBIDDEN",
    );
    await t.mutation(internal.users.setRole, {
      email: "owner@example.test",
      role: "admin",
    });
    await owner.mutation(api.admin.setTrustedLender, { userId: ownerId, trusted: true });
    const me = await owner.query(api.users.me, {});
    expect(me?.trustedLender).toBe(true);
  });

  test("T-DOM-5 cancel an approved loan on or after its start", async () => {
    const t = setup();
    const { owner, other, toolId } = await pair(t);
    const today = appToday();
    const loanId = await other.mutation(api.loans.request, {
      toolId,
      startDate: today,
      endDate: addDays(today, 1),
    });
    await owner.mutation(api.loans.approve, { loanId });
    await expectCode(other.mutation(api.loans.cancel, { loanId }), "INVALID_STATE");
  });

  test("T-DOM-6 one of two overlapping approvals wins", async () => {
    const t = setup();
    const owner = await seedUser(t, {
      id: "user_owner",
      email: "owner@example.test",
      first: "Ayse",
      last: "Yilmaz",
      svixId: "svix_owner",
    });
    const first = await seedUser(t, {
      id: "user_b1",
      email: "b1@example.test",
      first: "One",
      last: "Borrower",
      svixId: "svix_b1",
    });
    const second = await seedUser(t, {
      id: "user_b2",
      email: "b2@example.test",
      first: "Two",
      last: "Borrower",
      svixId: "svix_b2",
    });
    const toolId = await owner.mutation(api.tools.create, drill);
    const today = appToday();
    const a = await first.mutation(api.loans.request, {
      toolId,
      startDate: today,
      endDate: addDays(today, 2),
    });
    const b = await second.mutation(api.loans.request, {
      toolId,
      startDate: addDays(today, 1),
      endDate: addDays(today, 3),
    });
    const results = await Promise.allSettled([
      owner.mutation(api.loans.approve, { loanId: a }),
      owner.mutation(api.loans.approve, { loanId: b }),
    ]);
    const approved = results.filter((result) => result.status === "fulfilled");
    expect(approved).toHaveLength(1);
    expect(results.some((result) => result.status === "rejected")).toBe(true);
  });

  test("T-DOM-8 owner cannot remove a tool that is still on loan", async () => {
    const t = setup();
    const { owner, other, toolId } = await pair(t);
    const today = appToday();
    const loanId = await other.mutation(api.loans.request, {
      toolId,
      startDate: today,
      endDate: addDays(today, 2),
    });
    await owner.mutation(api.loans.approve, { loanId });
    await expectCode(owner.mutation(api.tools.remove, { toolId }), "CONFLICT");
  });
});
