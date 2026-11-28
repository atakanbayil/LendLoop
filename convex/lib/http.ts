import type { z } from "zod";
import { inboundSecrets, parseSignatureHeader, verifySignature } from "./hmac";

const WINDOW_MS = 300_000;

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export type SignedOk<T> = { ok: true; data: T };
export type SignedErr = { ok: false; response: Response };

/**
 * Read the body once, verify HMAC, then parse and validate.
 * A bad signature or a timestamp outside 300 seconds is 401.
 * A body that fails the schema is 400. A malformed caller does not throw.
 */
export async function readSigned<T extends { ts: number }>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<SignedOk<T> | SignedErr> {
  try {
    const raw = await request.text();
    const hex = parseSignatureHeader(request.headers.get("x-signature"));
    if (!hex) return { ok: false, response: json(401, { error: "unauthorized" }) };

    let valid = false;
    for (const secret of inboundSecrets()) {
      if (await verifySignature(secret, raw, hex)) {
        valid = true;
        break;
      }
    }
    if (!valid) return { ok: false, response: json(401, { error: "unauthorized" }) };

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      return { ok: false, response: json(400, { error: "bad_request" }) };
    }

    const parsed = schema.safeParse(parsedJson);
    if (!parsed.success) {
      return { ok: false, response: json(400, { error: "bad_request" }) };
    }
    if (Math.abs(Date.now() - parsed.data.ts) > WINDOW_MS) {
      return { ok: false, response: json(401, { error: "unauthorized" }) };
    }
    return { ok: true, data: parsed.data };
  } catch {
    return { ok: false, response: json(401, { error: "unauthorized" }) };
  }
}
