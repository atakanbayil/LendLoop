import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

const secret = process.env.HMAC_SECRET;
const file = process.argv[2];
if (!secret || !file) {
  console.error("Usage: HMAC_SECRET=... node scripts/sign.mjs body.json");
  process.exit(1);
}
const body = readFileSync(file);
const hex = createHmac("sha256", secret).update(body).digest("hex");
process.stdout.write(`sha256=${hex}\n`);
