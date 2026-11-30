// Imports the three n8n credentials (from the Convex environment) and the three
// workflows into the running n8n container. No secret touches the disk outside
// the container's private temp file, which is removed right after the import.
//
//   node scripts/n8n-import.mjs                     credentials, then workflows
//   node scripts/n8n-import.mjs --credentials       credentials only (also: after a rotation)
//   node scripts/n8n-import.mjs --workflows         workflows only
//   RESEND_API_KEY=re_… node scripts/n8n-import.mjs  notifier sends through Resend instead of the mock inbox
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const compose = ["compose", "-f", join(root, "n8n", "docker-compose.yml"), "exec", "-T", "-u", "node", "n8n", "sh", "-c"];
export const WORKFLOWS = ["wf0-error", "wf1-request-notify", "wf2-overdue"];

/** The credential export n8n imports. Fixed ids, so a re-import overwrites. */
export function credentials({ out, inbound, notifierToken }) {
  return [
    { id: "llHmacOut0000001", name: "LendLoop HMAC out", type: "crypto", data: { hmacSecret: out } },
    { id: "llHmacIn00000001", name: "LendLoop HMAC in", type: "crypto", data: { hmacSecret: inbound } },
    {
      id: "llNotifier000001",
      name: "LendLoop notifier",
      type: "httpHeaderAuth",
      data: { name: "Authorization", value: `Bearer ${notifierToken}` },
    },
  ];
}

function convexValue(name) {
  return execFileSync("npx", ["convex", "env", "get", name], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function inContainer(script, input) {
  execFileSync("docker", [...compose, script], { input, stdio: ["pipe", "inherit", "inherit"] });
}

function main(argv) {
  const only = argv.includes("--credentials") ? "credentials" : argv.includes("--workflows") ? "workflows" : "both";
  if (only !== "workflows") {
    const body = JSON.stringify(
      credentials({
        out: convexValue("HMAC_SECRET_OUT"),
        inbound: convexValue("HMAC_SECRET_IN"),
        notifierToken: process.env.RESEND_API_KEY || convexValue("MOCK_INBOX_TOKEN"),
      }),
    );
    inContainer("umask 077; cat > /tmp/creds.json && n8n import:credentials --input=/tmp/creds.json; rc=$?; rm -f /tmp/creds.json; exit $rc", body);
  }
  if (only !== "credentials") {
    for (const name of WORKFLOWS) {
      inContainer(`cat > /tmp/${name}.json && n8n import:workflow --input=/tmp/${name}.json; rc=$?; rm -f /tmp/${name}.json; exit $rc`, readFileSync(join(root, "n8n", `${name}.json`)));
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
