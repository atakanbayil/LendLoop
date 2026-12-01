import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { expectCode, firstPage, scheduledJobs, seedUser, setup } from "./test.helpers";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const drill = {
  name: "Bosch drill",
  category: "power_tools" as const,
  condition: "good" as const,
  description: "Corded drill",
};

async function people(t: ReturnType<typeof setup>) {
  const admin = await seedUser(t, { id: "user_admin", email: "admin@example.test", first: "Ada", last: "Admin", svixId: "svix_admin" });
  const owner = await seedUser(t, { id: "user_owner", email: "owner@example.test", first: "Ayse", last: "Yilmaz", svixId: "svix_owner" });
  await t.mutation(internal.users.setRole, { email: "admin@example.test", role: "admin" });
  const ids = await t.run(async (ctx) => {
    const rows = await ctx.db.query("users").collect();
    const id = (externalId: string) => rows.find((row) => row.externalId === externalId)!._id;
    return { admin: id("user_admin"), owner: id("user_owner") };
  });
  return { admin, owner, ids };
}

async function entries(t: ReturnType<typeof setup>) {
  return await t.run(async (ctx) => await ctx.db.query("auditLog").collect());
}

describe("audit log (ADR-27)", () => {
  test("T-AUDIT-1 setRole records the change, made from the deployment", async () => {
    const t = setup();
    const { ids } = await people(t);
    const rows = await entries(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "role.changed",
      actor: "deployment",
      targetUserId: ids.admin,
      from: "user",
      to: "admin",
    });
    expect(rows[0].actorId).toBeUndefined();
    expect(typeof rows[0].at).toBe("number");
  });

  test("T-AUDIT-2 setRole to the role the user already has records nothing", async () => {
    const t = setup();
    await people(t);
    await t.mutation(internal.users.setRole, { email: "admin@example.test", role: "admin" });
    expect(await entries(t)).toHaveLength(1);
  });

  test("T-AUDIT-3 setTrustedLender records who changed whom, from and to; a repeat records nothing", async () => {
    const t = setup();
    const { admin, ids } = await people(t);
    await admin.mutation(api.admin.setTrustedLender, { userId: ids.owner, trusted: true });
    await admin.mutation(api.admin.setTrustedLender, { userId: ids.owner, trusted: true });
    await admin.mutation(api.admin.setTrustedLender, { userId: ids.owner, trusted: false });
    const rows = (await entries(t)).filter((row) => row.action === "lender.trust_changed");
    expect(rows.map((row) => [row.actorId, row.actor, row.targetUserId, row.from, row.to])).toEqual([
      [ids.admin, "admin", ids.owner, "false", "true"],
      [ids.admin, "admin", ids.owner, "true", "false"],
    ]);
  });

  test("T-AUDIT-4 a refused change records nothing", async () => {
    const t = setup();
    const { owner, ids } = await people(t);
    await expectCode(owner.mutation(api.admin.setTrustedLender, { userId: ids.owner, trusted: true }), "FORBIDDEN");
    const toolId = await owner.mutation(api.tools.create, drill);
    await expectCode(owner.mutation(api.admin.removeListing, { toolId, reason: "spam" }), "FORBIDDEN");
    expect((await entries(t)).map((row) => row.action)).toEqual(["role.changed"]);
  });

  test("T-AUDIT-5 removeListing records the admin, the tool and the reason", async () => {
    const t = setup();
    const jobs = scheduledJobs(t);
    const { admin, owner, ids } = await people(t);
    const toolId = await owner.mutation(api.tools.create, drill);
    await admin.mutation(api.admin.removeListing, { toolId, reason: "  spam  " });
    await jobs.drain();
    const row = (await entries(t)).find((entry) => entry.action === "listing.removed");
    expect(row).toMatchObject({ actorId: ids.admin, actor: "admin", targetToolId: toolId, detail: "spam" });
    // The tool keeps the admin who removed it, not only the reason.
    const tool = await t.run(async (ctx) => await ctx.db.get(toolId));
    expect(tool).toMatchObject({ active: false, removedBy: "spam", removedByAdmin: ids.admin });
  });

  test("T-AUDIT-6 admin.auditLog: admins only, newest first, names and no email", async () => {
    const t = setup();
    const { admin, owner, ids } = await people(t);
    await expectCode(owner.query(api.admin.auditLog, { paginationOpts: firstPage }), "FORBIDDEN");
    await admin.mutation(api.admin.setTrustedLender, { userId: ids.owner, trusted: true });
    const page = (await admin.query(api.admin.auditLog, { paginationOpts: firstPage })).page;
    expect(page.map((row) => row.action)).toEqual(["lender.trust_changed", "role.changed"]);
    expect(page[0]).toMatchObject({ actorName: "Ada Admin", targetName: "Ayse Yilmaz", from: "false", to: "true" });
    expect(page[1]).toMatchObject({ actorName: "Deployment (CLI)", targetName: "Ada Admin", from: "user", to: "admin" });
    expect(JSON.stringify(page)).not.toContain("@example.test");
  });

  test("T-AUDIT-7 no public function writes or deletes audit rows", async () => {
    // The log is append-only from the app: only the three privileged changes
    // write it, inside their own transactions, and nothing exposes a patch or delete.
    const exposed = Object.keys((api as unknown as Record<string, Record<string, unknown>>).audit ?? {});
    expect(exposed).toEqual([]);
  });
});
