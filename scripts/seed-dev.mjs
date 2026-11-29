#!/usr/bin/env node
// Dev-only seed: three Clerk test accounts (owner, borrower, admin), registered
// in the local Convex deployment through the same function the Clerk webhook
// calls (users:applyClerkEvent). Needed locally because Clerk's webhook can't
// reach 127.0.0.1.
//
// Refuses to run unless: the Clerk key is a development key (sk_test_), the
// Convex URL is local, and ALLOW_TEST_HELPERS=true on the deployment.
// Re-runnable: existing test users are reused. A user with the same email that
// is not marked as a test user stops the script and is left untouched.
//
// Sign in with the email and the Clerk test code 424242. If the instance only
// allows passwords, generated passwords go to .seed-users.local.json (git-ignored)
// and are never printed.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLERK_API = "https://api.clerk.com/v1";
const PASSWORD_FILE = join(root, ".seed-users.local.json");

const USERS = [
  { key: "owner", email: "owner+clerk_test@example.com", first: "Ayse", last: "Owner", role: "user" },
  { key: "borrower", email: "borrower+clerk_test@example.com", first: "Bora", last: "Borrower", role: "user" },
  { key: "admin", email: "admin+clerk_test@example.com", first: "Ceren", last: "Admin", role: "admin" },
];

function fail(message) {
  console.error(`seed:dev refused: ${message}`);
  process.exit(1);
}

function readEnvLocal() {
  const env = {};
  let text;
  try {
    text = readFileSync(join(root, ".env.local"), "utf8");
  } catch {
    fail(".env.local not found");
  }
  for (const line of text.split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

function convex(args) {
  return execFileSync("npx", ["convex", ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

async function clerk(secret, method, path, body) {
  const response = await fetch(`${CLERK_API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${secret}`,
      "content-type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json().catch(() => ({}));
  return { status: response.status, json };
}

function clerkError(result) {
  const errors = result.json?.errors ?? [];
  return errors.map((e) => `${e.code}: ${e.long_message ?? e.message}`).join("; ") || `HTTP ${result.status}`;
}

async function ensureClerkUser(secret, spec, passwords) {
  const found = await clerk(secret, "GET", `/users?email_address=${encodeURIComponent(spec.email)}`);
  if (found.status !== 200) fail(`Clerk lookup for ${spec.email} failed (${clerkError(found)})`);
  if (Array.isArray(found.json) && found.json.length > 0) {
    const user = found.json[0];
    if (user.private_metadata?.e2eTestUser !== true) {
      fail(`${spec.email} exists in Clerk but is not marked as a test user; not touching it`);
    }
    return { user, created: false, password: false };
  }

  const base = {
    email_address: [spec.email],
    first_name: spec.first,
    last_name: spec.last,
    private_metadata: { e2eTestUser: true },
  };
  const passwordless = await clerk(secret, "POST", "/users", { ...base, skip_password_requirement: true });
  if (passwordless.status === 200) return { user: passwordless.json, created: true, password: false };

  // The instance only allows passwords: generate one and keep it local.
  const password = randomBytes(18).toString("base64url");
  const withPassword = await clerk(secret, "POST", "/users", { ...base, password });
  if (withPassword.status !== 200) {
    fail(`could not create ${spec.email}: ${clerkError(passwordless)} / ${clerkError(withPassword)}`);
  }
  passwords[spec.email] = password;
  return { user: withPassword.json, created: true, password: true };
}

function registerInConvex(user) {
  const data = {
    id: user.id,
    first_name: user.first_name ?? null,
    last_name: user.last_name ?? null,
    primary_email_address_id: user.primary_email_address_id,
    email_addresses: (user.email_addresses ?? []).map((address) => ({
      id: address.id,
      email_address: address.email_address,
    })),
  };
  const event = {
    svixId: `seed-dev-${user.id}-${user.updated_at}`,
    version: user.updated_at,
    type: "user.created",
    data,
  };
  return convex(["run", "users:applyClerkEvent", JSON.stringify(event)]);
}

function convexOutcome(output) {
  try {
    const parsed = JSON.parse(output);
    if (parsed && typeof parsed === "object" && "reason" in parsed) return String(parsed.reason);
  } catch {
    // fall through
  }
  return output.split("\n").pop() || "ok";
}

async function main() {
  const env = readEnvLocal();
  const secret = env.CLERK_SECRET_KEY;
  if (!secret || !secret.startsWith("sk_test_")) fail("CLERK_SECRET_KEY must be a development key (sk_test_)");

  let host;
  try {
    host = new URL(env.NEXT_PUBLIC_CONVEX_URL).hostname;
  } catch {
    fail("NEXT_PUBLIC_CONVEX_URL is missing or invalid");
  }
  if (!["127.0.0.1", "localhost"].includes(host)) fail(`Convex URL must be local, got ${host}`);

  let helpers;
  try {
    helpers = convex(["env", "get", "ALLOW_TEST_HELPERS"]);
  } catch {
    fail("could not reach the local Convex deployment; run `npx convex dev` in lendloop/ first");
  }
  if (helpers.split("\n").pop() !== "true") fail("ALLOW_TEST_HELPERS is not true on this deployment");

  let passwords = {};
  try {
    passwords = JSON.parse(readFileSync(PASSWORD_FILE, "utf8"));
  } catch {
    passwords = {};
  }

  const rows = [];
  for (const spec of USERS) {
    const { user, created, password } = await ensureClerkUser(secret, spec, passwords);
    const result = registerInConvex(user);
    if (spec.role === "admin") {
      convex(["run", "users:setRole", JSON.stringify({ email: spec.email, role: "admin" })]);
    }
    rows.push({
      account: spec.key,
      email: spec.email,
      clerkId: user.id,
      clerk: created ? "created" : "reused",
      convex: convexOutcome(result),
      role: spec.role,
      signIn: password || passwords[spec.email] ? "password in .seed-users.local.json" : "email code 424242",
    });
  }

  if (Object.keys(passwords).length > 0) {
    writeFileSync(PASSWORD_FILE, `${JSON.stringify(passwords, null, 2)}\n`, { mode: 0o600 });
  }
  console.table(rows);
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
