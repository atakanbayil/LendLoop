// @vitest-environment node
// scan:secrets runs against a throwaway git repository: the script is copied into
// it, so it scans that repository and never this one.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test } from "vitest";

const script = join(dirname(fileURLToPath(import.meta.url)), "scan-secrets.mjs");
// Built at runtime so this file never matches the scanner itself.
const fakeResendKey = "re" + "_" + "AbCdEfGh123456";

const repos: string[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) rmSync(repo, { recursive: true, force: true });
});

function git(repo: string, ...args: string[]) {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], {
    cwd: repo,
    stdio: "ignore",
  });
}

function makeRepo() {
  const repo = mkdtempSync(join(tmpdir(), "scan-secrets-"));
  repos.push(repo);
  git(repo, "init", "-q");
  mkdirSync(join(repo, "scripts"));
  copyFileSync(script, join(repo, "scripts", "scan-secrets.mjs"));
  writeFileSync(join(repo, ".gitignore"), ".env.local\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
  return repo;
}

function scan(repo: string, ...args: string[]) {
  const result = spawnSync("node", [join(repo, "scripts", "scan-secrets.mjs"), ...args], {
    cwd: repo,
    encoding: "utf8",
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

describe("scan:secrets", () => {
  test("an untracked n8n export is scanned before anyone adds it", () => {
    const repo = makeRepo();
    mkdirSync(join(repo, "n8n"));
    writeFileSync(join(repo, "n8n", "wf9-export.json"), JSON.stringify({ apiKey: fakeResendKey }));
    const result = scan(repo);
    expect(result.status).toBe(1);
    expect(result.output).toContain("n8n/wf9-export.json");
  });

  test("git-ignored files are left alone", () => {
    const repo = makeRepo();
    writeFileSync(join(repo, ".env.local"), `RESEND_API_KEY=${fakeResendKey}\n`);
    expect(scan(repo).status).toBe(0);
  });

  test("an image digest is not a secret, a bare 64-hex value is", () => {
    const repo = makeRepo();
    const hex = "ab".repeat(32);
    writeFileSync(join(repo, "compose.yml"), `image: example/app:1.0@sha${"256"}:${hex}\n`);
    expect(scan(repo).status).toBe(0);
    writeFileSync(join(repo, "secret.txt"), `KEY=${hex}\n`);
    const result = scan(repo);
    expect(result.status).toBe(1);
    expect(result.output).toContain("secret.txt");
    expect(result.output).not.toContain("compose.yml");
  });

  test("a Svix signing secret is caught; a short placeholder in the docs is not", () => {
    const repo = makeRepo();
    const prefix = "wh" + "sec_";
    writeFileSync(join(repo, "README.md"), `npx convex env set CLERK_WEBHOOK_SECRET ${prefix}FROM_CLERK\n`);
    expect(scan(repo).status).toBe(0);
    writeFileSync(join(repo, "notes.txt"), `${prefix}${"MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"}\n`);
    const result = scan(repo);
    expect(result.status).toBe(1);
    expect(result.output).toContain("notes.txt: webhook signing secret");
    expect(result.output).not.toContain("README.md");
  });

  test("--history finds a secret that a later commit removed", () => {
    const repo = makeRepo();
    writeFileSync(join(repo, "config.json"), JSON.stringify({ key: fakeResendKey }));
    git(repo, "add", "config.json");
    git(repo, "commit", "-q", "-m", "add config");
    rmSync(join(repo, "config.json"));
    git(repo, "commit", "-q", "-am", "remove config");
    expect(scan(repo).status).toBe(0);
    const result = scan(repo, "--history");
    expect(result.status).toBe(1);
    expect(result.output).toContain("config.json");
  });
});
