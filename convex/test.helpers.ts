/// <reference types="vite/client" />
import { register } from "@convex-dev/workpool/test";
import { convexTest, type TestConvex } from "convex-test";
import { vi } from "vitest";
import { ConvexError } from "convex/values";
import schema from "./schema";

export const modules = import.meta.glob([
  "./**/*.ts",
  "!./**/*.test.ts",
  "!./**/*.helpers.ts",
]);

export function setup() {
  process.env.APP_TIMEZONE = "Europe/Istanbul";
  process.env.HMAC_SECRET_IN = "test-secret-in";
  process.env.HMAC_SECRET_OUT = "test-secret-out";
  process.env.HMAC_SECRET_IN_PREVIOUS = "test-secret-in-prev";
  process.env.NOTIFIER_IDEMPOTENT = "true";
  process.env.N8N_WF1_URL = "https://n8n.example.test/webhook/lendloop-events";
  process.env.ALLOW_TEST_HELPERS = "true";
  process.env.MOCK_INBOX_TOKEN = "test-mock-token";
  const t = convexTest(schema, modules);
  register(t, "notifyPool");
  return t;
}

type Tester = TestConvex<typeof schema>;

export async function seedUser(
  t: Tester,
  input: {
    id: string;
    email: string;
    first: string;
    last: string;
    svixId: string;
    version?: number;
  },
) {
  const { internal } = await import("./_generated/api");
  await t.mutation(internal.users.applyClerkEvent, {
    svixId: input.svixId,
    version: input.version ?? 1_700_000_000_000,
    type: "user.created",
    data: {
      id: input.id,
      first_name: input.first,
      last_name: input.last,
      primary_email_address_id: `em_${input.id}`,
      email_addresses: [
        { id: `em_${input.id}`, email_address: input.email },
      ],
    },
  });
  return t.withIdentity({ subject: input.id });
}

export async function expectCode(promise: Promise<unknown>, code: string) {
  try {
    await promise;
  } catch (error) {
    const data = (error as { data?: { code?: string } }).data;
    if (data?.code === code) return;
    if (error instanceof ConvexError && data?.code === code) return;
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes(code)) return;
    throw error;
  }
  throw new Error(`expected ${code}`);
}

/** One page large enough for every fixture outside scale.test.ts. */
export const firstPage = { numItems: 100, cursor: null };

/**
 * For tests whose mutation hands work to a scheduled job (ADR-21): call before
 * the mutation, then `await drain()` to run every scheduled function to the end.
 * WF1 calls the jobs enqueue are answered without the network. Pair with
 * `vi.useRealTimers()` and `vi.unstubAllGlobals()` in afterEach.
 */
export function scheduledJobs(t: Tester) {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ sent: true }), { status: 200 }));
  return { drain: () => t.finishAllScheduledFunctions(vi.runAllTimers, 5000) };
}
