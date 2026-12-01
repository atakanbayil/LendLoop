// scan:secrets: looks for credentials in every file git could commit.
//   default    tracked files plus untracked ones that are not git-ignored
//   --history  every file version in every commit reachable from any ref
// Git-ignored files (.env.local, n8n/.env) hold the real local secrets and are
// never committed, so they are not scanned.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const hexSkip = new Set(["n8n/vectors.json", "package-lock.json"]);
const patterns = [
  // Svix signing secrets are the prefix and 24+ bytes of base64; a docs placeholder is not one.
  { name: "webhook signing secret", re: new RegExp("wh" + "sec_[A-Za-z0-9+/=]{20,}") },
  { name: "resend key", re: /re_[A-Za-z0-9]{8,}/ },
  { name: "clerk secret key", re: new RegExp("sk_" + "(test|live)_[A-Za-z0-9]{20,}") },
];
// A sha256 image digest (`@sha256:<hex>`) is a public content hash, not a secret.
const hex = /(?<!sha256:)\b[0-9a-fA-F]{64}\b/;

function git(args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
}

function check(path, text, where, findings) {
  for (const pattern of patterns) {
    if (pattern.re.test(text)) findings.push(`${where}: ${pattern.name}`);
  }
  if (!hexSkip.has(path) && hex.test(text)) findings.push(`${where}: 64-hex literal`);
}

function scanTree(findings) {
  const files = git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  for (const rel of new Set(files.split("\0").filter(Boolean))) {
    let text;
    try {
      text = readFileSync(join(root, rel), "utf8");
    } catch {
      continue; // deleted in the working tree
    }
    check(rel, text, rel, findings);
  }
}

function scanHistory(findings) {
  const commits = git(["rev-list", "--all"]).split("\n").filter(Boolean);
  const seen = new Set();
  for (const commit of commits) {
    for (const entry of git(["ls-tree", "-r", "-z", commit]).split("\0").filter(Boolean)) {
      const match = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(entry);
      if (!match) continue;
      const [, blob, path] = match;
      const key = `${blob}\t${path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      check(path, git(["cat-file", "blob", blob]), `${path} @ ${commit.slice(0, 7)}`, findings);
    }
  }
  console.log(`scan:secrets --history: ${commits.length} commits, ${seen.size} file versions`);
}

try {
  git(["rev-parse", "--git-dir"]);
} catch {
  console.error("scan:secrets requires git and a repository. Refusing to scan the working tree.");
  process.exit(1);
}

const findings = [];
if (process.argv.includes("--history")) scanHistory(findings);
else scanTree(findings);
if (findings.length > 0) {
  console.error(findings.join("\n"));
  process.exit(1);
}
console.log("scan:secrets clean");
