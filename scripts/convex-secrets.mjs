// Generates the shared secrets in the Convex environment, which is their only
// source of truth (n8n credentials are created from these values). Needs only
// Node and the Convex CLI; never prints a secret.
//
//   node scripts/convex-secrets.mjs            set the ones that are missing
//   node scripts/convex-secrets.mjs --rotate   new values; the old HMAC_SECRET_IN
//                                              stays valid as HMAC_SECRET_IN_PREVIOUS
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

export const SECRETS = ["HMAC_SECRET_OUT", "HMAC_SECRET_IN", "MOCK_INBOX_TOKEN"];
export const DEFAULTS = { NOTIFIER_IDEMPOTENT: "true", APP_TIMEZONE: "Europe/Istanbul" };

/** What to set, given the names that already have a value. */
export function plan(present, rotate, currentIn) {
  const set = {};
  for (const name of SECRETS) {
    if (rotate || !present.has(name)) set[name] = randomBytes(32).toString("hex");
  }
  if (rotate && currentIn) set.HMAC_SECRET_IN_PREVIOUS = currentIn;
  for (const [name, value] of Object.entries(DEFAULTS)) {
    if (!present.has(name)) set[name] = value;
  }
  return set;
}

function convex(args) {
  return execFileSync("npx", ["convex", "env", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function main(argv) {
  const rotate = argv.includes("--rotate");
  const present = new Set(
    convex(["list"])
      .split("\n")
      // `NAME=value` per line, or the bare name when the CLI hides values.
      .map((line) => /^([A-Z][A-Z0-9_]*)(=|$)/.exec(line.trim())?.[1])
      .filter(Boolean),
  );
  const currentIn = rotate && present.has("HMAC_SECRET_IN") ? convex(["get", "HMAC_SECRET_IN"]).trim() : undefined;
  const set = plan(present, rotate, currentIn);
  for (const [name, value] of Object.entries(set)) convex(["set", name, value]);
  console.log(Object.keys(set).length ? `Set in Convex: ${Object.keys(set).join(", ")}` : "Nothing to set: every value exists.");
  if (rotate) console.log("Re-import the n8n credentials now, then remove HMAC_SECRET_IN_PREVIOUS after 300 seconds.");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
