/**
 * A copy of the check inside WF1's Verify Code node (n8n/wf1-request-notify.json),
 * kept so it can be unit-tested and read outside n8n. The node is what runs;
 * scripts/wf1-verify.test.ts fails if the two decide any input differently.
 * A bad caller returns valid: false and does not throw, so the workflow can
 * answer 401 without firing WF0.
 */
export function verifyWf1(raw, sig, expectedDigest, now = Date.now()) {
  const expected = String(expectedDigest ?? "").toLowerCase();
  const match = /^sha256=([0-9a-fA-F]{64})$/.exec(sig ?? "");
  if (!match) return { valid: false };
  const got = match[1].toLowerCase();
  if (got.length !== expected.length) return { valid: false };
  let diff = 0;
  for (let index = 0; index < got.length; index += 1) {
    diff |= got.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  if (diff !== 0) return { valid: false };
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return { valid: false };
  }
  if (event.ts == null || !event.eventId || !event.type || !event.to || !event.toolName) {
    return { valid: false };
  }
  if (Math.abs(now - event.ts) > 300000) return { valid: false };
  return { valid: true, event };
}
