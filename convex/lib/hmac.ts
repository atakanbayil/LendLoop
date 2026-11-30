const SIGNATURE_HEADER = /^sha256=([0-9a-fA-F]{64})$/;

export function parseSignatureHeader(header: string | null): string | null {
  if (!header) return null;
  const match = header.match(SIGNATURE_HEADER);
  return match ? match[1].toLowerCase() : null;
}

function bytesToHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/.test(hex)) return null;
  const bytes = new Uint8Array(32);
  for (let index = 0; index < 32; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function signHex(secret: string, body: string): Promise<string> {
  const key = await importHmacKey(secret);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(body),
  );
  return bytesToHex(signature);
}

export async function verifySignature(
  secret: string,
  body: string,
  hex: string,
): Promise<boolean> {
  const bytes = hexToBytes(hex);
  if (!bytes) return false;
  const key = await importHmacKey(secret);
  const payload = new Uint8Array(bytes.byteLength);
  payload.set(bytes);
  return crypto.subtle.verify(
    "HMAC",
    key,
    payload.buffer as ArrayBuffer,
    new TextEncoder().encode(body),
  );
}

export function inboundSecrets(): string[] {
  const current = process.env.HMAC_SECRET_IN;
  const previous = process.env.HMAC_SECRET_IN_PREVIOUS;
  return [current, previous].filter((secret): secret is string =>
    Boolean(secret),
  );
}

/**
 * Constant-time string equality for secrets. Convex HTTP actions run in the
 * V8 runtime, where node:crypto's timingSafeEqual is not available, so both
 * values are hashed first: the digests are always 32 bytes, which removes any
 * timing signal from a length difference, and are compared without an early exit.
 */
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [left, right] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const x = new Uint8Array(left);
  const y = new Uint8Array(right);
  let diff = 0;
  for (let index = 0; index < x.length; index += 1) diff |= x[index] ^ y[index];
  return diff === 0;
}
