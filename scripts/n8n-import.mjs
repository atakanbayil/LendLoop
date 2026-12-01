// Imports the three n8n credentials (from the Convex environment) and the three
// workflows into the running n8n container. No secret touches the disk outside
// the container's private temp file, which is removed right after the import.
//
//   node scripts/n8n-import.mjs                     credentials, then workflows
//   node scripts/n8n-import.mjs --credentials       credentials only (also: after a rotation)
//   node scripts/n8n-import.mjs --workflows         workflows only
//   node scripts/n8n-import.mjs --local             also fill the Config nodes for a local Convex
//   node scripts/n8n-import.mjs --convex-site https://<deployment>.convex.site   the same for a cloud deployment
//   RESEND_API_KEY=re_… node scripts/n8n-import.mjs  notifier sends through Resend instead of the mock inbox
//
// Without --local or --convex-site the Config nodes keep their placeholders and
// are filled in the n8n UI.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const compose = ["compose", "-p", "lendloop", "-f", join(root, "n8n", "docker-compose.yml"), "exec", "-T", "-u", "node", "n8n", "sh", "-c"];
const LOCAL_SITE = "http://host.docker.internal:3211";
const RESEND = "https://api.resend.com/emails";

/**
 * The Config node values for where Convex runs, or null to keep the
 * placeholders. n8n runs in Docker, so a local Convex is host.docker.internal.
 */
export function configValues(argv, env) {
  const index = argv.indexOf("--convex-site");
  let convexSite = null;
  if (argv.includes("--local")) convexSite = LOCAL_SITE;
  else if (index !== -1) {
    convexSite = argv[index + 1] ?? "";
    if (!/^https:\/\/[a-z0-9-]+\.convex\.site$/.test(convexSite)) throw new Error(`Not a Convex site URL: ${convexSite}`);
  }
  if (!convexSite) return null;
  return { convexSite, notifyUrl: env.RESEND_API_KEY ? RESEND : `${convexSite}/mock-inbox` };
}

/** A copy of the workflow with its Set Config fields replaced where it has them. */
export function configure(workflow, values) {
  const copy = structuredClone(workflow);
  const node = copy.nodes.find((n) => n.name === "Set Config");
  if (!node) throw new Error(`${copy.name} has no Set Config node`);
  for (const field of node.parameters.assignments.assignments) {
    if (field.name in values) field.value = values[field.name];
  }
  return copy;
}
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
    const values = configValues(argv, process.env);
    for (const name of WORKFLOWS) {
      const workflow = JSON.parse(readFileSync(join(root, "n8n", `${name}.json`), "utf8"));
      const body = JSON.stringify(values ? configure(workflow, values) : workflow);
      inContainer(`cat > /tmp/${name}.json && n8n import:workflow --input=/tmp/${name}.json; rc=$?; rm -f /tmp/${name}.json; exit $rc`, body);
    }
    console.log(values ? `Config nodes set: Convex ${values.convexSite}, notifier ${values.notifyUrl}` : "Config nodes keep their placeholders: fill them in the n8n UI.");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
