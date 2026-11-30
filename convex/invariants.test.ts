// Acceptance tests for the invariants in docs/INVARIANTS.md and the decisions in docs/DECISIONS.md.
// Each describe block was written red against the old code, then fixed.
import { afterEach, describe, expect, test, vi } from "vitest";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { addDays, appToday } from "./lib/dates";
import { expectCode, firstPage, scheduledJobs, seedUser, setup } from "./test.helpers";

const drill = {
  name: "Bosch drill",
  category: "power_tools" as const,
  condition: "good" as const,
  description: "Corded drill",
};

type Status = "requested" | "approved" | "declined" | "cancelled" | "expired" | "returned";

async function world() {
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
    first: "Bora",
    last: "Kaya",
    svixId: "svix_borrower",
  });
  const other = await seedUser(t, {
    id: "user_other",
    email: "other@example.test",
    first: "Ceren",
    last: "Demir",
    svixId: "svix_other",
  });
  const toolId = await owner.mutation(api.tools.create, drill);
  const today = appToday();

  async function userId(externalId: string): Promise<Id<"users">> {
    return await t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("byExternalId", (q) => q.eq("externalId", externalId))
        .unique();
      if (!user) throw new Error(`missing ${externalId}`);
      return user._id;
    });
  }

  /** Insert a loan directly, so past dates and legacy states can be set up. */
  async function insertLoan(input: {
    borrower: "user_borrower" | "user_other";
    status: Status;
    start: number;
    end: number;
    tool?: Id<"tools">;
  }): Promise<Id<"loans">> {
    const borrowerId = await userId(input.borrower);
    const targetTool = input.tool ?? toolId;
    return await t.run(async (ctx) => {
      const tool = await ctx.db.get(targetTool);
      if (!tool) throw new Error("missing tool");
      return await ctx.db.insert("loans", {
        toolId: tool._id,
        toolName: tool.name,
        ownerId: tool.ownerId,
        borrowerId,
        startDate: addDays(today, input.start),
        endDate: addDays(today, input.end),
        status: input.status,
        createdAt: Date.now(),
      });
    });
  }

  async function status(loanId: Id<"loans">) {
    return await t.run(async (ctx) => (await ctx.db.get(loanId))?.status);
  }

  return { t, owner, borrower, other, toolId, today, insertLoan, status, userId };
}

describe("INV-01 one open loan per tool", () => {
  test("S-01 approve is refused while an earlier loan is overdue", async () => {
    const w = await world();
    await w.insertLoan({ borrower: "user_other", status: "approved", start: -10, end: -5 });
    const loanId = await w.borrower.mutation(api.loans.request, {
      toolId: w.toolId,
      startDate: addDays(w.today, 5),
      endDate: addDays(w.today, 7),
    });
    await expectCode(w.owner.mutation(api.loans.approve, { loanId }), "CONFLICT");
    expect(await w.status(loanId)).toBe("requested");
  });

  test("S-05 approve is refused while a future reservation exists, even without overlap", async () => {
    const w = await world();
    await w.insertLoan({ borrower: "user_other", status: "approved", start: 20, end: 22 });
    const loanId = await w.borrower.mutation(api.loans.request, {
      toolId: w.toolId,
      startDate: addDays(w.today, 2),
      endDate: addDays(w.today, 3),
    });
    await expectCode(w.owner.mutation(api.loans.approve, { loanId }), "CONFLICT");
    expect(await w.status(loanId)).toBe("requested");
  });

  test("S-03/S-04 of two pending requests only the first approval wins, in either order", async () => {
    for (const order of [0, 1]) {
      const w = await world();
      const first = await w.borrower.mutation(api.loans.request, {
        toolId: w.toolId,
        startDate: addDays(w.today, 2),
        endDate: addDays(w.today, 4),
      });
      const second = await w.other.mutation(api.loans.request, {
        toolId: w.toolId,
        startDate: addDays(w.today, 3),
        endDate: addDays(w.today, 6),
      });
      const [a, b] = order === 0 ? [first, second] : [second, first];
      await w.owner.mutation(api.loans.approve, { loanId: a });
      await expectCode(w.owner.mutation(api.loans.approve, { loanId: b }), "CONFLICT");
      expect(await w.status(a)).toBe("approved");
      expect(await w.status(b)).toBe("requested");
    }
  });

  test("after the return the next request can be approved", async () => {
    const w = await world();
    const earlier = await w.insertLoan({ borrower: "user_other", status: "approved", start: -3, end: 2 });
    const loanId = await w.borrower.mutation(api.loans.request, {
      toolId: w.toolId,
      startDate: addDays(w.today, 3),
      endDate: addDays(w.today, 4),
    });
    await w.owner.mutation(api.loans.markReturned, { loanId: earlier });
    await w.owner.mutation(api.loans.approve, { loanId });
    expect(await w.status(loanId)).toBe("approved");
  });
});

describe("INV-07 availability is derived from the open loan (ADR-16)", () => {
  async function shown(w: Awaited<ReturnType<typeof world>>) {
    const publicRows = (await w.t.query(api.public.listAvailableTools, { today: appToday(), paginationOpts: firstPage })).page;
    const rows = (await w.borrower.query(api.tools.list, { today: appToday(), paginationOpts: firstPage })).page;
    return { onPublic: publicRows.length, row: rows[0] };
  }

  test("an overdue tool is not available, publicly or signed in", async () => {
    const w = await world();
    await w.insertLoan({ borrower: "user_other", status: "approved", start: -10, end: -5 });
    const { onPublic, row } = await shown(w);
    expect(onPublic).toBe(0);
    expect(row).toMatchObject({ available: false, phase: "overdue" });
  });

  test("a tool with a future reservation is not available today", async () => {
    const w = await world();
    await w.insertLoan({ borrower: "user_other", status: "approved", start: 3, end: 5 });
    const { onPublic, row } = await shown(w);
    expect(onPublic).toBe(0);
    expect(row).toMatchObject({
      available: false,
      phase: "reserved",
      from: addDays(w.today, 3),
      until: addDays(w.today, 5),
    });
  });

  test("a tool out today reports its end date", async () => {
    const w = await world();
    await w.insertLoan({ borrower: "user_other", status: "approved", start: 0, end: 2 });
    const { onPublic, row } = await shown(w);
    expect(onPublic).toBe(0);
    expect(row).toMatchObject({ available: false, phase: "out", until: addDays(w.today, 2) });
  });

  test("returned and pending loans leave the tool available", async () => {
    const w = await world();
    await w.insertLoan({ borrower: "user_other", status: "returned", start: -10, end: -5 });
    await w.insertLoan({ borrower: "user_borrower", status: "requested", start: 1, end: 2 });
    const { onPublic, row } = await shown(w);
    expect(onPublic).toBe(1);
    expect(row).toMatchObject({ available: true, phase: "available" });
  });
});

describe("INV-06 an owner can't delete a tool that is still out (ADR-17)", () => {
  test("an overdue loan blocks deletion", async () => {
    const w = await world();
    await w.insertLoan({ borrower: "user_other", status: "approved", start: -10, end: -5 });
    await expectCode(w.owner.mutation(api.tools.remove, { toolId: w.toolId }), "CONFLICT");
    const tool = await w.t.run(async (ctx) => ctx.db.get(w.toolId));
    expect(tool?.active).toBe(true);
  });

  test("a stranger can't delete it", async () => {
    const w = await world();
    await expectCode(w.other.mutation(api.tools.remove, { toolId: w.toolId }), "FORBIDDEN");
  });

  test("after the return, deletion works; pending requests can't be approved and end declined", async () => {
    const w = await world();
    const jobs = scheduledJobs(w.t);
    await w.insertLoan({ borrower: "user_other", status: "returned", start: -10, end: -5 });
    const pending = await w.insertLoan({ borrower: "user_borrower", status: "requested", start: 2, end: 3 });
    await w.owner.mutation(api.tools.remove, { toolId: w.toolId });
    await expectCode(w.owner.mutation(api.loans.approve, { loanId: pending }), "INVALID_STATE");
    await jobs.drain();
    expect(await w.status(pending)).toBe("declined");
  });
});

describe("INV-06 admin removal leaves no approvable request or future reservation", () => {
  async function asAdmin(w: Awaited<ReturnType<typeof world>>) {
    const { internal } = await import("./_generated/api");
    const admin = await seedUser(w.t, {
      id: "user_admin",
      email: "admin@example.test",
      first: "Admin",
      last: "User",
      svixId: "svix_admin",
    });
    await w.t.mutation(internal.users.setRole, { email: "admin@example.test", role: "admin" });
    return admin;
  }

  // A tool has at most one approved loan (INV-01), so "reserved" and "out" are
  // two separate situations, never one fixture.
  test("pending requests can't be approved at once and end declined; a reservation is cancelled", async () => {
    const w = await world();
    const admin = await asAdmin(w);
    const jobs = scheduledJobs(w.t);
    const reserved = await w.insertLoan({ borrower: "user_borrower", status: "approved", start: 5, end: 6 });
    const pending = await w.insertLoan({ borrower: "user_other", status: "requested", start: 8, end: 9 });
    await admin.mutation(api.admin.removeListing, { toolId: w.toolId, reason: "Unsafe" });
    // Synchronous: the tool is inactive and the reservation cancelled in the same transaction.
    expect(await w.status(reserved)).toBe("cancelled");
    await expectCode(w.owner.mutation(api.loans.approve, { loanId: pending }), "INVALID_STATE");
    // Eventually: the scheduled job declines every pending request.
    await jobs.drain();
    expect(await w.status(pending)).toBe("declined");
  });

  test("a loan that is out stays open", async () => {
    const w = await world();
    const admin = await asAdmin(w);
    const jobs = scheduledJobs(w.t);
    const out = await w.insertLoan({ borrower: "user_other", status: "approved", start: -1, end: 1 });
    await admin.mutation(api.admin.removeListing, { toolId: w.toolId, reason: "Unsafe" });
    await jobs.drain();
    expect(await w.status(out)).toBe("approved");
  });

  test("the cancelled borrower is notified", async () => {
    const w = await world();
    const admin = await asAdmin(w);
    const reserved = await w.insertLoan({ borrower: "user_borrower", status: "approved", start: 5, end: 6 });
    await admin.mutation(api.admin.removeListing, { toolId: w.toolId, reason: "Unsafe" });
    const events = await w.t.run(async (ctx) =>
      ctx.db.query("outbox").withIndex("byLoan", (q) => q.eq("loanId", reserved)).collect(),
    );
    expect(events.map((event) => event.type)).toEqual(["request.cancelled"]);
    expect(events[0].recipientId).toBe(await w.userId("user_borrower"));
  });

  test("a user can't call the admin removal", async () => {
    const w = await world();
    await expectCode(
      w.owner.mutation(api.admin.removeListing, { toolId: w.toolId, reason: "x" }),
      "FORBIDDEN",
    );
  });
});

describe("INV-12 a request whose start date passed is expired before the hourly job runs", () => {
  // The hourly expiry job has not run yet: the row still says "requested".
  test("approve, decline and withdraw are all refused", async () => {
    const w = await world();
    const stale = await w.insertLoan({ borrower: "user_borrower", status: "requested", start: -1, end: 1 });
    await expectCode(w.owner.mutation(api.loans.approve, { loanId: stale }), "INVALID_STATE");
    await expectCode(w.owner.mutation(api.loans.decline, { loanId: stale }), "INVALID_STATE");
    await expectCode(w.borrower.mutation(api.loans.cancel, { loanId: stale }), "INVALID_STATE");
    expect(await w.status(stale)).toBe("requested");
  });

  test("a request starting today can still be approved", async () => {
    const w = await world();
    const loanId = await w.insertLoan({ borrower: "user_borrower", status: "requested", start: 0, end: 1 });
    await w.owner.mutation(api.loans.approve, { loanId });
    expect(await w.status(loanId)).toBe("approved");
  });

  test("the queries already show it as expired, with approve refused", async () => {
    const w = await world();
    const stale = await w.insertLoan({ borrower: "user_borrower", status: "requested", start: -1, end: 1 });
    const today = appToday();
    const mine = (await w.borrower.query(api.loans.mine, { paginationOpts: firstPage, today })).page.find((loan) => loan._id === stale);
    const incoming = (await w.owner.query(api.loans.incoming, { paginationOpts: firstPage, today })).page.find((loan) => loan._id === stale);
    expect({ status: mine?.status, phase: mine?.phase }).toEqual({ status: "requested", phase: "expired" });
    expect(incoming?.phase).toBe("expired");
    expect(incoming?.actions.approve).toMatchObject({ ok: false, code: "INVALID_STATE" });
  });

  test("it no longer blocks a new request from the same borrower (INV-09 uses the same phase rule)", async () => {
    const w = await world();
    await w.insertLoan({ borrower: "user_borrower", status: "requested", start: -1, end: 1 });
    const today = appToday();
    const loanId = await w.borrower.mutation(api.loans.request, { toolId: w.toolId, startDate: today, endDate: addDays(today, 1) });
    expect(await w.status(loanId)).toBe("requested");
  });

  test("a stored expired row is refused the same way", async () => {
    const w = await world();
    const loanId = await w.insertLoan({ borrower: "user_borrower", status: "expired", start: -1, end: 1 });
    await expectCode(w.owner.mutation(api.loans.approve, { loanId }), "INVALID_STATE");
  });
});

describe("ADR-15 only the owner marks returned, and only after the start", () => {
  test("a reservation that has not started can't be marked returned", async () => {
    const w = await world();
    const loanId = await w.insertLoan({ borrower: "user_borrower", status: "approved", start: 2, end: 3 });
    await expectCode(w.owner.mutation(api.loans.markReturned, { loanId }), "INVALID_STATE");
    expect(await w.status(loanId)).toBe("approved");
  });

  test("an admin can't mark returned", async () => {
    const w = await world();
    const { internal } = await import("./_generated/api");
    const admin = await seedUser(w.t, {
      id: "user_admin",
      email: "admin@example.test",
      first: "Admin",
      last: "User",
      svixId: "svix_admin",
    });
    await w.t.mutation(internal.users.setRole, { email: "admin@example.test", role: "admin" });
    const loanId = await w.insertLoan({ borrower: "user_borrower", status: "approved", start: -1, end: 1 });
    await expectCode(admin.mutation(api.loans.markReturned, { loanId }), "FORBIDDEN");
  });

  test("the owner marks an overdue loan returned", async () => {
    const w = await world();
    const loanId = await w.insertLoan({ borrower: "user_borrower", status: "approved", start: -5, end: -2 });
    await w.owner.mutation(api.loans.markReturned, { loanId });
    expect(await w.status(loanId)).toBe("returned");
  });

  test("incoming rows carry the derived phase so the UI can disable the button", async () => {
    const w = await world();
    await w.insertLoan({ borrower: "user_borrower", status: "approved", start: 2, end: 3 });
    const page = await w.owner.query(api.loans.incoming, {
      paginationOpts: { numItems: 10, cursor: null },
      today: w.today,
    });
    expect(page.page[0]).toMatchObject({ status: "approved", phase: "reserved" });
  });
});

describe("ADR-03 a deleted account can't be lent to or borrowed from (derived, no writes)", () => {
  async function deleteAccount(w: Awaited<ReturnType<typeof world>>, externalId: string) {
    const { internal } = await import("./_generated/api");
    await w.t.mutation(internal.users.applyClerkEvent, {
      svixId: `svix_delete_${externalId}`,
      version: 1_800_000_000_000,
      type: "user.deleted",
      data: { id: externalId },
    });
  }

  test("a deleted owner's tool is not listed or requestable", async () => {
    const w = await world();
    await deleteAccount(w, "user_owner");
    expect((await w.t.query(api.public.listAvailableTools, { today: appToday(), paginationOpts: firstPage })).page).toHaveLength(0);
    expect((await w.borrower.query(api.tools.list, { today: appToday(), paginationOpts: firstPage })).page).toHaveLength(0);
    await expectCode(
      w.borrower.mutation(api.loans.request, {
        toolId: w.toolId,
        startDate: addDays(w.today, 1),
        endDate: addDays(w.today, 2),
      }),
      "NOT_FOUND",
    );
  });

  test("no data is rewritten: the tool row stays active", async () => {
    const w = await world();
    await deleteAccount(w, "user_owner");
    const tool = await w.t.run(async (ctx) => ctx.db.get(w.toolId));
    expect(tool?.active).toBe(true);
  });

  test("a request from a deleted borrower can't be approved", async () => {
    const w = await world();
    const loanId = await w.borrower.mutation(api.loans.request, {
      toolId: w.toolId,
      startDate: addDays(w.today, 1),
      endDate: addDays(w.today, 2),
    });
    await deleteAccount(w, "user_borrower");
    await expectCode(w.owner.mutation(api.loans.approve, { loanId }), "INVALID_STATE");
    expect(await w.status(loanId)).toBe("requested");
  });
});

describe("cancel notifies the other party (relies on canCancel running first)", () => {
  async function cancelledEvent(w: Awaited<ReturnType<typeof world>>, loanId: Id<"loans">) {
    const events = await w.t.run(async (ctx) =>
      ctx.db.query("outbox").withIndex("byLoan", (q) => q.eq("loanId", loanId)).collect(),
    );
    const cancelled = events.filter((event) => event.type === "request.cancelled");
    expect(cancelled).toHaveLength(1);
    return cancelled[0];
  }

  test("borrower withdraws a pending request: the owner is told", async () => {
    const w = await world();
    const loanId = await w.insertLoan({ borrower: "user_borrower", status: "requested", start: 2, end: 3 });
    await w.borrower.mutation(api.loans.cancel, { loanId });
    expect((await cancelledEvent(w, loanId)).recipientId).toBe(await w.userId("user_owner"));
  });

  test("owner cancels a reservation: the borrower is told", async () => {
    const w = await world();
    const loanId = await w.insertLoan({ borrower: "user_borrower", status: "approved", start: 2, end: 3 });
    await w.owner.mutation(api.loans.cancel, { loanId });
    expect((await cancelledEvent(w, loanId)).recipientId).toBe(await w.userId("user_borrower"));
  });

  test("borrower cancels a reservation: the owner is told", async () => {
    const w = await world();
    const loanId = await w.insertLoan({ borrower: "user_borrower", status: "approved", start: 2, end: 3 });
    await w.borrower.mutation(api.loans.cancel, { loanId });
    expect((await cancelledEvent(w, loanId)).recipientId).toBe(await w.userId("user_owner"));
  });

  test("an owner withdrawing a pending request is refused before any event is written", async () => {
    const w = await world();
    const loanId = await w.insertLoan({ borrower: "user_borrower", status: "requested", start: 2, end: 3 });
    await expectCode(w.owner.mutation(api.loans.cancel, { loanId }), "FORBIDDEN");
    const events = await w.t.run(async (ctx) =>
      ctx.db.query("outbox").withIndex("byLoan", (q) => q.eq("loanId", loanId)).collect(),
    );
    expect(events).toHaveLength(0);
  });
});
