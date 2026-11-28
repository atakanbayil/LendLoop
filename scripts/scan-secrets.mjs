import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const hexSkip = new Set(["n8n/vectors.json", "package-lock.json"]);
const patterns = [
  { name: "webhook signing secret", re: new RegExp("wh" + "sec_") },
  { name: "resend key", re: /re_[A-Za-z0-9]{8,}/ },
];
const hex = /\b[0-9a-fA-F]{64}\b/;
let listed;
try {
  listed = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" });
} catch {
  console.error("scan:secrets requires git and a repository. Refusing to scan the working tree.");
  process.exit(1);
}

const findings = [];
for (const rel of listed.split("\0").filter(Boolean)) {
  let text;
  try {
    text = readFileSync(join(root, rel), "utf8");
  } catch {
    continue;
  }
  for (const pattern of patterns) {
    if (pattern.re.test(text)) findings.push(`${rel}: ${pattern.name}`);
  }
  if (!hexSkip.has(rel) && hex.test(text)) findings.push(`${rel}: 64-hex literal`);
}
if (findings.length > 0) {
  console.error(findings.join("\n"));
  process.exit(1);
}
console.log("scan:secrets clean");
