// Writes n8n/.env from n8n/.env.example. Cross-platform replacement for the
// old `sed -i` one-liners; needs only Node.
//
//   node scripts/n8n-env.mjs --local          n8n on http://localhost:5678
//   node scripts/n8n-env.mjs --host <host>    n8n behind https://<host>
//   node scripts/n8n-env.mjs --tunnel         read the host from the cloudflared logs
//
// N8N_ENCRYPTION_KEY is generated once and never replaced: changing it makes
// the stored n8n credentials unreadable.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The values that depend on where n8n is reached. */
export function hostValues(target) {
  if (target === "localhost") {
    return { N8N_HOST: "localhost", N8N_PROTOCOL: "http", N8N_WEBHOOK_URL: "http://localhost:5678/", N8N_PROXY_HOPS: "0" };
  }
  if (!/^[a-z0-9.-]+$/i.test(target)) throw new Error(`Not a host name: ${target}`);
  return { N8N_HOST: target, N8N_PROTOCOL: "https", N8N_WEBHOOK_URL: `https://${target}/`, N8N_PROXY_HOPS: "1" };
}

/** Fills `example` with `values`, keeping an existing encryption key. */
export function renderEnv(example, values, existing = "") {
  const kept = /^N8N_ENCRYPTION_KEY=(\S+)$/m.exec(existing)?.[1];
  const all = { ...values, N8N_ENCRYPTION_KEY: kept ?? randomBytes(32).toString("hex") };
  return example.replace(/^([A-Z][A-Z0-9_]*)=.*$/gm, (line, name) => (name in all ? `${name}=${all[name]}` : line));
}

/** The trycloudflare host from `docker compose logs tunnel`, or null. */
export function tunnelHost(logs) {
  return /https:\/\/([a-z0-9-]+\.trycloudflare\.com)/.exec(logs)?.[1] ?? null;
}

function main(argv) {
  const arg = (name) => {
    const index = argv.indexOf(name);
    return index === -1 ? undefined : argv[index + 1];
  };
  const out = arg("--out") ?? join(root, "n8n", ".env");
  const examplePath = arg("--example") ?? join(root, "n8n", ".env.example");
  let target;
  if (argv.includes("--local")) target = "localhost";
  else if (arg("--host")) target = arg("--host");
  else if (argv.includes("--tunnel")) {
    const logs = execFileSync("docker", ["compose", "-f", join(root, "n8n", "docker-compose.yml"), "logs", "tunnel"], { encoding: "utf8" });
    target = tunnelHost(logs);
    if (!target) throw new Error("No trycloudflare URL in the tunnel logs yet. Wait a few seconds and run this again.");
  } else {
    console.error("Usage: node scripts/n8n-env.mjs --local | --host <host> | --tunnel");
    process.exit(2);
  }
  const existing = existsSync(out) ? readFileSync(out, "utf8") : "";
  writeFileSync(out, renderEnv(readFileSync(examplePath, "utf8"), hostValues(target), existing), { mode: 0o600 });
  const values = hostValues(target);
  console.log(`Wrote ${out} for ${values.N8N_WEBHOOK_URL}`);
  console.log(`N8N_WF1_URL for Convex: ${values.N8N_WEBHOOK_URL}webhook/lendloop-events`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
