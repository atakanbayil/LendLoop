// Tool photos live in Convex file storage. Only the tool's owner can upload or
// change one (canEditTool), the server checks type and size, and every file that
// stops being a tool's photo is deleted (data minimisation).
//
// Contract: who-may-act refusals throw (FORBIDDEN / INVALID_STATE) and delete
// nothing. A file the server won't accept is deleted and reported as a verdict
// { ok: false, code: "INVALID_INPUT", reason }: a thrown error would roll back
// the deletion, because a Convex mutation is one transaction.
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { appToday } from "./lib/dates";
import { sniffImageType } from "./lib/photos";
import { expectCode, firstPage, seedUser, setup } from "./test.helpers";

afterEach(() => {
  vi.useRealTimers();
});

type Tester = ReturnType<typeof setup>;

const MB = 1024 * 1024;

async function world() {
  const t = setup();
  const owner = await seedUser(t, { id: "user_owner", email: "owner@example.test", first: "Ayse", last: "Yilmaz", svixId: "s1" });
  const other = await seedUser(t, { id: "user_other", email: "other@example.test", first: "Bora", last: "Kaya", svixId: "s2" });
  const admin = await seedUser(t, { id: "user_admin", email: "admin@example.test", first: "Ceren", last: "Demir", svixId: "s3" });
  await t.mutation(internal.users.setRole, { email: "admin@example.test", role: "admin" });
  const toolId = await owner.mutation(api.tools.create, { name: "Drill", category: "power_tools", condition: "good", description: "" });
  return { t, owner, other, admin, toolId };
}

// Real signatures, so the server's byte check sees the type the fixture claims.
const MAGIC: Record<string, number[]> = {
  "image/jpeg": [0xff, 0xd8, 0xff, 0xe0],
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "image/webp": [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
};

function store(t: Tester, type: string, bytes = 1024) {
  const data = new Uint8Array(bytes);
  data.set((MAGIC[type] ?? []).slice(0, bytes));
  return t.run(async (ctx) => ctx.storage.store(new Blob([data], { type })));
}

function fileExists(t: Tester, id: Id<"_storage">) {
  return t.run(async (ctx) => (await ctx.db.system.get("_storage", id)) !== null);
}

function expectRefused(result: Promise<unknown>) {
  return expectCode(result, "INVALID_INPUT");
}

/** The owner's "attach this upload" call, as the client makes it. */
function setPhoto(user: Awaited<ReturnType<typeof seedUser>>, args: { toolId: Id<"tools">; storageId: Id<"_storage"> }) {
  return user.action(api.tools.setToolImage, args);
}

function toolOf(t: Tester, id: Id<"tools">) {
  return t.run(async (ctx) => ctx.db.get(id));
}

describe("tool photos: who may upload", () => {
  test("the owner gets an upload URL; another user and an admin do not", async () => {
    const { owner, other, admin, toolId } = await world();
    expect(typeof (await owner.mutation(api.tools.generateUploadUrl, { toolId }))).toBe("string");
    await expectCode(other.mutation(api.tools.generateUploadUrl, { toolId }), "FORBIDDEN");
    await expectCode(admin.mutation(api.tools.generateUploadUrl, { toolId }), "FORBIDDEN");
  });

  test("another user and an admin cannot set or remove the owner's photo", async () => {
    const { t, owner, other, admin, toolId } = await world();
    const mine = await store(t, "image/jpeg");
    await owner.action(api.tools.setToolImage, { toolId, storageId: mine });
    const theirs = await store(t, "image/png");
    await expectCode(other.action(api.tools.setToolImage, { toolId, storageId: theirs }), "FORBIDDEN");
    await expectCode(admin.action(api.tools.setToolImage, { toolId, storageId: theirs }), "FORBIDDEN");
    await expectCode(other.mutation(api.tools.removeToolImage, { toolId }), "FORBIDDEN");
    expect((await toolOf(t, toolId))?.imageId).toBe(mine);
    expect(await fileExists(t, mine)).toBe(true);
  });

  test("a removed listing takes no new photo", async () => {
    const { t, owner, toolId } = await world();
    await owner.mutation(api.tools.remove, { toolId });
    await expectCode(owner.mutation(api.tools.generateUploadUrl, { toolId }), "INVALID_STATE");
    const file = await store(t, "image/jpeg");
    await expectCode(owner.action(api.tools.setToolImage, { toolId, storageId: file }), "INVALID_STATE");
  });
});

describe("tool photos: what the server accepts", () => {
  test("JPEG, PNG and WebP up to 5 MB are accepted", async () => {
    const { t, owner, toolId } = await world();
    for (const type of ["image/jpeg", "image/png", "image/webp"]) {
      const file = await store(t, type, 5 * MB);
      expect(await owner.action(api.tools.setToolImage, { toolId, storageId: file })).toBeNull();
      expect((await toolOf(t, toolId))?.imageId).toBe(file);
    }
  });

  test("SVG, text and files over 5 MB are refused and deleted", async () => {
    const { t, owner, toolId } = await world();
    for (const [type, bytes] of [["image/svg+xml", 100], ["text/plain", 100], ["image/jpeg", 5 * MB + 1]] as const) {
      const file = await store(t, type, bytes);
      await expectRefused(owner.action(api.tools.setToolImage, { toolId, storageId: file }));
      expect({ type, bytes, exists: await fileExists(t, file) }).toEqual({ type, bytes, exists: false });
    }
    expect((await toolOf(t, toolId))?.imageId).toBeUndefined();
  });

  test("another tool's photo can't be attached, and a refusal never deletes it", async () => {
    const { t, owner, other, toolId } = await world();
    const otherTool = await other.mutation(api.tools.create, { name: "Saw", category: "power_tools", condition: "good", description: "" });
    const theirs = await store(t, "image/jpeg");
    await other.action(api.tools.setToolImage, { toolId: otherTool, storageId: theirs });
    await expectRefused(owner.action(api.tools.setToolImage, { toolId, storageId: theirs }));
    // A refused SVG on the other tool is deleted, and their attached photo stays.
    const svg = await store(t, "image/svg+xml");
    await expectRefused(other.action(api.tools.setToolImage, { toolId: otherTool, storageId: svg }));
    expect(await fileExists(t, svg)).toBe(false);
    expect(await fileExists(t, theirs)).toBe(true);
    expect((await toolOf(t, otherTool))?.imageId).toBe(theirs);
  });
});

// OWASP File Upload Cheat Sheet: the Content-Type a client declares is not
// evidence. The server reads the file's first bytes before it attaches it.
describe("tool photos: the bytes decide the type", () => {
  const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

  function storeBytes(t: Tester, bytes: Uint8Array<ArrayBuffer>, type: string) {
    return t.run(async (ctx) => ctx.storage.store(new Blob([bytes], { type })));
  }

  async function refusedAsInput(result: Promise<unknown>) {
    try {
      const value = await result;
      expect(value).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    } catch (error) {
      expect((error as { data?: { code?: string } }).data?.code).toBe("INVALID_INPUT");
    }
  }

  test("an SVG declared as image/png is refused and deleted", async () => {
    const { t, owner, toolId } = await world();
    const file = await storeBytes(t, SVG, "image/png");
    await refusedAsInput(setPhoto(owner, { toolId, storageId: file }));
    expect(await fileExists(t, file)).toBe(false);
    expect((await toolOf(t, toolId))?.imageId).toBeUndefined();
  });

  test("a non-owner is refused before the bytes are read, and nothing is deleted", async () => {
    const { t, other, toolId } = await world();
    const file = await storeBytes(t, SVG, "image/png");
    await expectCode(setPhoto(other, { toolId, storageId: file }), "FORBIDDEN");
    expect(await fileExists(t, file)).toBe(true);
  });

  test("the attaching mutation checks the owner again (the action's first check can be stale)", async () => {
    const { t, other, toolId } = await world();
    const file = await store(t, "image/jpeg");
    await expectCode(other.mutation(internal.tools.attachChecked, { toolId, storageId: file }), "FORBIDDEN");
    expect((await toolOf(t, toolId))?.imageId).toBeUndefined();
  });

  test.each([
    ["JPEG", [0xff, 0xd8, 0xff, 0xdb], "image/jpeg"],
    ["PNG", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "image/png"],
    ["WebP", [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50], "image/webp"],
    ["RIFF that is not WebP (WAV)", [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45], null],
    ["GIF", [0x47, 0x49, 0x46, 0x38, 0x39, 0x61], null],
    ["SVG text", [...SVG.slice(0, 12)], null],
    ["empty", [], null],
  ])("%s is read as %s", (_name, bytes, type) => {
    expect(sniffImageType(new Uint8Array(bytes))).toBe(type);
  });

  const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

  test("a PNG signature declared as text/html is refused and deleted (it would be served as HTML)", async () => {
    const { t, owner, toolId } = await world();
    const polyglot = new Uint8Array([...PNG_SIGNATURE, ...new TextEncoder().encode("<html><script>alert(1)</script></html>")]);
    const file = await storeBytes(t, polyglot, "text/html");
    await expectCode(setPhoto(owner, { toolId, storageId: file }), "INVALID_INPUT");
    expect(await fileExists(t, file)).toBe(false);
    expect((await toolOf(t, toolId))?.imageId).toBeUndefined();
  });

  test("a PNG declared as image/jpeg is refused and deleted: the declared and the real type must match", async () => {
    const { t, owner, toolId } = await world();
    const file = await storeBytes(t, new Uint8Array([...PNG_SIGNATURE, 0, 0, 0, 0]), "image/jpeg");
    await expectCode(setPhoto(owner, { toolId, storageId: file }), "INVALID_INPUT");
    expect(await fileExists(t, file)).toBe(false);
  });

  test("a file another listing holds is never deleted, even when its bytes are not an image", async () => {
    const { t, owner, other, toolId } = await world();
    const otherTool = await other.mutation(api.tools.create, { name: "Saw", category: "power_tools", condition: "good", description: "" });
    const held = await storeBytes(t, SVG, "image/png");
    await t.run(async (ctx) => ctx.db.patch(otherTool, { imageId: held }));
    await refusedAsInput(setPhoto(owner, { toolId, storageId: held }));
    expect(await fileExists(t, held)).toBe(true);
    expect((await toolOf(t, otherTool))?.imageId).toBe(held);
  });
});

describe("tool photos: file lifecycle", () => {
  test("replacing deletes the old file; removing deletes the file", async () => {
    const { t, owner, toolId } = await world();
    const first = await store(t, "image/jpeg");
    await owner.action(api.tools.setToolImage, { toolId, storageId: first });
    const second = await store(t, "image/png");
    await owner.action(api.tools.setToolImage, { toolId, storageId: second });
    expect(await fileExists(t, first)).toBe(false);
    expect((await toolOf(t, toolId))?.imageId).toBe(second);
    await owner.mutation(api.tools.removeToolImage, { toolId });
    expect(await fileExists(t, second)).toBe(false);
    expect((await toolOf(t, toolId))?.imageId).toBeUndefined();
  });

  test("deleting the tool deletes its photo", async () => {
    const { t, owner, toolId } = await world();
    const file = await store(t, "image/jpeg");
    await owner.action(api.tools.setToolImage, { toolId, storageId: file });
    await owner.mutation(api.tools.remove, { toolId });
    expect(await fileExists(t, file)).toBe(false);
    expect((await toolOf(t, toolId))?.imageId).toBeUndefined();
  });

  test("an admin removal deletes the photo", async () => {
    const { t, owner, admin, toolId } = await world();
    const file = await store(t, "image/webp");
    await owner.action(api.tools.setToolImage, { toolId, storageId: file });
    await admin.mutation(api.admin.removeListing, { toolId, reason: "Not a real tool" });
    expect(await fileExists(t, file)).toBe(false);
    expect((await toolOf(t, toolId))?.imageId).toBeUndefined();
  });

  test("the daily sweep deletes unattached files older than 24 hours only", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
    const { t, owner, toolId } = await world();
    const attached = await store(t, "image/jpeg");
    await owner.action(api.tools.setToolImage, { toolId, storageId: attached });
    const orphanOld = await store(t, "image/jpeg");
    vi.setSystemTime(new Date("2026-12-02T11:00:00Z"));
    const orphanNew = await store(t, "image/jpeg");
    await t.mutation(internal.tools.purgeOrphanImages, {});
    expect({
      attached: await fileExists(t, attached),
      orphanOld: await fileExists(t, orphanOld),
      orphanNew: await fileExists(t, orphanNew),
    }).toEqual({ attached: true, orphanOld: false, orphanNew: true });
  });

  test("the sweep pages through all of _storage, past a full page of attached files", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
    const { t } = await world();
    const ownerId = await t.run(async (ctx) => (await ctx.db.query("users").withIndex("byEmail", (q) => q.eq("email", "owner@example.test")).unique())!._id);
    // 1001 attached files fill the first 1000-file page and spill into the next one.
    const attached = await t.run(async (ctx) => {
      const ids: Id<"_storage">[] = [];
      for (let i = 0; i < 1001; i += 1) {
        const imageId = await ctx.storage.store(new Blob([new Uint8Array([i % 256])], { type: "image/jpeg" }));
        await ctx.db.insert("tools", {
          ownerId, name: `Tool ${i}`, category: "other", condition: "good", description: "",
          active: true, imageId, createdAt: Date.now(),
        });
        ids.push(imageId);
      }
      return ids;
    });
    const orphan = await store(t, "image/jpeg");
    vi.setSystemTime(new Date("2026-12-02T11:00:00Z"));
    await t.mutation(internal.tools.purgeOrphanImages, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const remaining = await t.run(async (ctx) => {
      let count = 0;
      for (const id of attached) if ((await ctx.db.system.get("_storage", id)) !== null) count += 1;
      return count;
    });
    expect({ orphan: await fileExists(t, orphan), attachedLeft: remaining }).toEqual({ orphan: false, attachedLeft: 1001 });
    // 1001 files: give slow machines (CI, emulated Linux) room beyond the 5 s default.
  }, 30_000);
});

describe("tool photos: what pages see", () => {
  test("the public row has the photo URL and still no owner data", async () => {
    const { t, owner, toolId } = await world();
    const file = await store(t, "image/jpeg");
    await owner.action(api.tools.setToolImage, { toolId, storageId: file });
    const rows = (await t.query(api.public.listAvailableTools, { today: appToday(), paginationOpts: firstPage })).page;
    expect(Object.keys(rows[0]).sort()).toEqual(["_id", "category", "image", "name"]);
    expect(rows[0].image?.url).toMatch(/^https?:\/\//);
    expect(rows[0].image?.credit ?? null).toBeNull();
  });

  test("the board and My listings return the photo URL; no photo is null", async () => {
    const { t, owner, toolId } = await world();
    const today = appToday();
    expect(((await owner.query(api.tools.list, { today, paginationOpts: firstPage })).page)[0].image).toBeNull();
    const file = await store(t, "image/jpeg");
    await owner.action(api.tools.setToolImage, { toolId, storageId: file });
    expect(((await owner.query(api.tools.list, { today, paginationOpts: firstPage })).page)[0].image?.url).toMatch(/^https?:\/\//);
    expect(((await owner.query(api.tools.mine, { today, paginationOpts: firstPage })).page)[0].image?.url).toMatch(/^https?:\/\//);
  });

  test("seed photos carry a credit; a user upload clears it", async () => {
    const { t, owner, toolId } = await world();
    const seeded = await store(t, "image/jpeg");
    const credit = { author: "NIOSH", license: "Public domain", source: "https://commons.wikimedia.org/wiki/File:Drill.jpg" };
    await t.action(internal.tools.setImage, { toolId, storageId: seeded, credit });
    expect(((await t.query(api.public.listAvailableTools, { today: appToday(), paginationOpts: firstPage })).page)[0].image?.credit).toEqual(credit);
    const mine = await store(t, "image/png");
    await owner.action(api.tools.setToolImage, { toolId, storageId: mine });
    expect((await toolOf(t, toolId))?.imageCredit).toBeUndefined();
    expect(await fileExists(t, seeded)).toBe(false);
  });
});
