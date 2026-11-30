import { describe, expect, test } from "vitest";
import vectors from "../n8n/vectors.json";
import { signHex } from "./lib/hmac";
import { setup } from "./test.helpers";

async function post(t: ReturnType<typeof setup>, body: string, signature: string) {
  return t.fetch("/reminders/due", {
    method: "POST",
    headers: { "content-type": "application/json", "x-signature": signature },
    body,
  });
}

async function signedBody(fields: Record<string, unknown>, secret = process.env.HMAC_SECRET_IN!) {
  const body = JSON.stringify({ ts: Date.now(), ...fields });
  return { body, signature: `sha256=${await signHex(secret, body)}` };
}

describe("signing", () => {
  test("T-SIG-1 vectors match signHex", async () => {
    for (const vector of vectors) {
      expect(await signHex(vector.secret, vector.body)).toBe(vector.hex);
    }
  });

  test("T-SIG-2 a one-byte change is 401", async () => {
    const t = setup();
    const { body, signature } = await signedBody({ requestId: "req-changed", runId: "run-1" });
    expect((await post(t, `${body} `, signature)).status).toBe(401);
  });

  test("T-SIG-3 a timestamp ten minutes old is 401", async () => {
    const t = setup();
    const body = JSON.stringify({
      ts: Date.now() - 10 * 60 * 1000,
      requestId: "req-old",
      runId: "run-1",
    });
    const response = await post(t, body, `sha256=${await signHex(process.env.HMAC_SECRET_IN!, body)}`);
    expect(response.status).toBe(401);
  });

  test("T-SIG-4 header shapes", async () => {
    const t = setup();
    const { body, signature } = await signedBody({ requestId: "req-case", runId: "run-1" });
    const hex = signature.slice("sha256=".length);
    expect((await post(t, body, hex)).status).toBe(401);
    expect((await post(t, body, "sha256=abcd")).status).toBe(401);
    expect((await post(t, body, `sha256=${hex.toUpperCase()}`)).status).toBe(200);
  });

  test("T-SIG-5 a repeated due request id recomputes the same page and writes the run once (claim, ack and finish replay a stored response: replay.test.ts)", async () => {
    const t = setup();
    const { body, signature } = await signedBody({ requestId: "req-replay", runId: "run-replay" });
    const first = await (await post(t, body, signature)).json();
    const second = await (await post(t, body, signature)).json();
    expect(second).toEqual(first);
    const runs = await t.run(async (ctx) => ctx.db.query("automationRuns").take(10));
    expect(runs).toHaveLength(1);
  });

  test("T-SIG-6 previous secret is accepted and an unknown secret is not", async () => {
    const t = setup();
    const previous = await signedBody(
      { requestId: "req-prev", runId: "run-prev" },
      process.env.HMAC_SECRET_IN_PREVIOUS!,
    );
    expect((await post(t, previous.body, previous.signature)).status).toBe(200);
    const unknown = await signedBody(
      { requestId: "req-unknown", runId: "run-unknown" },
      "not-the-secret",
    );
    expect((await post(t, unknown.body, unknown.signature)).status).toBe(401);
  });

  test("T-SIG-7 extra or missing fields are 400", async () => {
    const t = setup();
    const extra = JSON.stringify({
      ts: Date.now(),
      requestId: "req-extra",
      runId: "run-extra",
      extra: true,
    });
    const missing = JSON.stringify({ ts: Date.now(), requestId: "req-missing" });
    expect((await post(t, extra, `sha256=${await signHex(process.env.HMAC_SECRET_IN!, extra)}`)).status).toBe(400);
    expect((await post(t, missing, `sha256=${await signHex(process.env.HMAC_SECRET_IN!, missing)}`)).status).toBe(400);
  });

  test("T-LIVE-1-unit an unsigned reminder call is 401", async () => {
    const t = setup();
    const response = await t.fetch("/reminders/due", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ts: Date.now(), requestId: "plain", runId: "run" }),
    });
    expect(response.status).toBe(401);
  });
});

describe("constantTimeEqual", () => {
  test("equal only for the same string, whatever the lengths", async () => {
    const { constantTimeEqual } = await import("./lib/hmac");
    expect(await constantTimeEqual("Bearer abc", "Bearer abc")).toBe(true);
    expect(await constantTimeEqual("Bearer abc", "Bearer abd")).toBe(false);
    expect(await constantTimeEqual("Bearer abc", "Bearer abcd")).toBe(false);
    expect(await constantTimeEqual("", "Bearer abc")).toBe(false);
  });
});

describe("mock inbox route", () => {
  test("accepts only its bearer token", async () => {
    const { setup } = await import("./test.helpers");
    const t = setup();
    const send = (authorization: string) =>
      t.fetch("/mock-inbox", {
        method: "POST",
        headers: { authorization, "idempotency-key": "k1", "content-type": "application/json" },
        body: JSON.stringify({ to: "a@example.test", subject: "s", text: "t" }),
      });
    expect((await send("Bearer wrong")).status).toBe(401);
    expect((await send("Bearer test-mock-token-and-more")).status).toBe(401);
    expect((await send("")).status).toBe(401);
    expect((await send("Bearer test-mock-token")).status).toBe(200);
  });
});
