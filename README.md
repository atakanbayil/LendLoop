# LendLoop

LendLoop is a neighbourhood tool library. People list tools, request them for a date range, and get an email when a request changes. Convex stores the loans and the rules. n8n sends the mail and the daily overdue reminders. Clerk signs people in.

## Start here

Ten minutes, in this order:

1. [Key decisions](docs/DECISIONS.md#key-decisions): six lines, each linked to its record.
2. [`convex/lib/policy.ts`](convex/lib/policy.ts): every rule as a pure verdict, used by both the mutations and the UI.
3. [Invariants](docs/INVARIANTS.md): what must always hold, the code that enforces it and the test that proves it.
4. [`convex/invariants.test.ts`](convex/invariants.test.ts) and [`convex/replay.test.ts`](convex/replay.test.ts): the behavioural tests; `npm ci && npm test` runs the whole suite in seconds.

```mermaid
flowchart LR
  browser[Next.js] --> convex[Convex]
  convex --> n8n[n8n]
  n8n --> mail[Resend or mock inbox]
  n8n --> convex
```

## Prerequisites

Node 24 LTS (`.nvmrc` pins the tested version), Docker, Python 3.9+ (for the seed only), and Chrome or Firefox. The only account you need is a Clerk account. Everything else runs on your machine: Next.js, a local Convex backend (no Convex account) and n8n in Docker (no hosted n8n, no tunnel). Every command is plain Node, Docker or npx, so the steps are the same on macOS and Linux. Running Convex in the cloud instead is described in [Optional: Convex in the cloud](#optional-convex-in-the-cloud).

## Quick start

Run every command from the repository root, in three terminals: terminal 1 runs `npx convex dev` (from step 5) and terminal 3 runs `npm run dev` (from step 11); both stay busy. Terminal 2 runs everything else. Each step uses only values an earlier step produced.

1. **Tools.** Check Node, Docker and Python. With nvm, `nvm install` reads `.nvmrc` first.

   ```bash
   node --version
   ```

   ```bash
   docker version --format '{{.Server.Version}}'
   ```

   ```bash
   python3 --version
   ```

   Check: Node prints `v24.x`, Docker prints a server version (not "Cannot connect to the Docker daemon"), Python prints 3.9 or newer.

2. **Install.** Install the exact dependency versions from the lockfile.

   ```bash
   npm ci
   ```

   Check: it prints `added … packages` and no `npm ERR!`. npm 11 then adds notes that don't stop anything: a deprecated eslint, an audit summary, and two packages whose install scripts it skipped (esbuild and fsevents; neither is needed).

3. **Clerk application.** In the [Clerk dashboard](https://dashboard.clerk.com), create a new application (it starts as a development instance), then open Configure → Integrations → Convex and activate it; that adds `"aud": "convex"` to the session token. Then open Configure → Sessions → Customize session token and add the `email` and `name` claims, so the claims read as below; this is how a new user reaches a local Convex without a webhook ([ADR-26](docs/DECISIONS.md#adr-26-a-user-row-is-created-from-the-session-token-when-no-webhook-arrives)).

   ```json
   {
     "aud": "convex",
     "email": "{{user.primary_email_address}}",
     "name": "{{user.full_name}}"
   }
   ```

   Check: Integrations lists Convex as active, and after Save the session token shows these three claims.

4. **Clerk keys.** Create `.env.local` from the example. In Clerk, follow "View Clerk API keys" (or Configure → API keys), choose Next.js, copy the quick-copy block and paste it over the two empty Clerk lines of `.env.local`. Note the Frontend API URL on the same page (`https://YOUR-INSTANCE.clerk.accounts.dev`) for step 5.

   ```bash
   cp .env.example .env.local
   ```

   Check: `grep -cE '^(NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_|CLERK_SECRET_KEY=sk_test_)' .env.local` prints `2`.

5. **Convex, local.** In terminal 1, start a local Convex backend; no account is needed. Its first push waits until Convex knows the Clerk issuer, so in terminal 2 set it to the Frontend API URL from step 4.

   ```bash
   CONVEX_AGENT_MODE=anonymous npx convex dev
   ```

   ```bash
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://YOUR-INSTANCE.clerk.accounts.dev
   ```

   Check: terminal 1 first stops at "Environment variable CLERK_JWT_ISSUER_DOMAIN is used in auth config file but its value was not set", then, after the second command, prints `Convex functions ready!` and keeps running; `.env.local` now has `NEXT_PUBLIC_CONVEX_URL=http://127.0.0.1:3210`.

6. **Shared secrets.** Generate the HMAC secrets and the mock inbox token in the Convex environment; nothing is printed or written to a file.

   ```bash
   node scripts/convex-secrets.mjs
   ```

   Check: it prints `Set in Convex: HMAC_SECRET_OUT, HMAC_SECRET_IN, MOCK_INBOX_TOKEN, APP_TIMEZONE` (run again, it sets only what is missing).

7. **n8n.** Write `n8n/.env` for local use (it generates the encryption key once), then start only the n8n container. The compose project is called `lendloop`.

   ```bash
   node scripts/n8n-env.mjs --local
   ```

   ```bash
   docker compose -f n8n/docker-compose.yml up -d n8n
   ```

   Check: the first command prints `N8N_WF1_URL for Convex: http://127.0.0.1:5678/webhook/lendloop-events`, and `docker compose -f n8n/docker-compose.yml ps` shows `lendloop-n8n-1` as `Up` (not `Restarting`).

8. **Point Convex at WF1.** Convex calls n8n on your machine directly.

   ```bash
   npx convex env set N8N_WF1_URL http://127.0.0.1:5678/webhook/lendloop-events
   ```

   Check: `npx convex env get N8N_WF1_URL` prints that URL.

9. **n8n owner account.** Open n8n in Chrome or Firefox at exactly this address and create the owner account. Safari, or `http://127.0.0.1:5678`, shows a "secure cookie" error page instead.

   ```text
   http://localhost:5678
   ```

   Check: after the form, n8n asks optional "Customize n8n to you" questions (Get started works with none answered), may offer a free license (Skip), and opens; http://localhost:5678/home/workflows lists no workflows yet.

10. **Credentials and workflows.** Import the three credentials (read from the Convex environment) and WF0, WF1 and WF2, then publish them, the error handler first. `--local` also fills every Config node with the local Convex and mock inbox URLs, so nothing is edited by hand. WF1 and WF2 already name the error handler as their error workflow, and WF2's schedule takes the Convex `APP_TIMEZONE`.

    ```bash
    node scripts/n8n-import.mjs --local
    ```

    Check: it prints `Config nodes set: Convex http://host.docker.internal:3211, notifier http://host.docker.internal:3211/mock-inbox`, `WF2 schedule timezone: Europe/Istanbul` and `Published: LendLoop error handler, LendLoop request notify, LendLoop overdue reminders`; http://localhost:5678/home/workflows lists all three as Published.

11. **The app.** In terminal 3, start Next.js.

    ```bash
    npm run dev
    ```

    Check: it prints `Ready`, and http://localhost:3000 shows the public tool list (empty until step 13).

12. **First admin.** Open http://localhost:3000 and sign up with your email. Clerk's webhook can't reach a local Convex, so this path has none: your first signed-in page creates your Convex user from the session token (step 3). Then, in terminal 2, make yourself admin.

    ```bash
    npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
    ```

    Check: after a reload, the navigation shows Admin.

13. **Seed.** Switch the test helpers on, create 10 Clerk test users and 22 tools with photos, and switch them off again.

    ```bash
    npx convex env set ALLOW_TEST_HELPERS true
    ```

    ```bash
    npm run seed
    ```

    ```bash
    npx convex env remove ALLOW_TEST_HELPERS
    ```

    Check: the seed ends with a table of 10 users and their tools, the public page shows the tools with photos and credits, and `npx convex env get ALLOW_TEST_HELPERS` says it is not found.

14. **Demo.** Follow the [Five-minute demo](#five-minute-demo).

## Five-minute demo

Open the public page and confirm it shows tool names, categories and photos, with no owner details. Sign in as `owner+clerk_test@example.com` in one browser and as `borrower+clerk_test@example.com` in another (or a private window); the code is 424242. The borrower requests one of the owner's tools, starting tomorrow or later; the owner approves it on Incoming, and the row says why it can't be marked returned yet, the same verdict the server enforces ([INV-07](docs/INVARIANTS.md)). Both activity lines show the notification, and so does the admin Loans tab. The mail itself is in the mock inbox: `npx convex dashboard`, then Data → mockInbox. An admin marks the owner as a Trusted Lender; the admin Audit tab then shows who did it and when.

On a fresh setup after 10:30, the admin Automation tab says "Today's reminder run has not finished." WF2 runs at 09:00 and hasn't run today, and that warning is deliberate (T-OPS-1). Running WF2 once, as below, clears it.

**Overdue reminders (WF2).** WF2 runs every morning at 09:00. To see it now, make a loan overdue and run WF2 by hand. Step 13 switched the test helpers off, so switch them on for this:

```bash
npx convex env set ALLOW_TEST_HELPERS true
```

Find the approved loan's id:

```bash
npx convex data loans --limit 5
```

Move its dates into the past: replace `LOAN_ID`, and `START` and `END` with dates as `YYYY-MM-DD`, where `END` is before today. The command prints nothing.

```bash
npx convex run testing:setLoanDates '{"loanId":"LOAN_ID","startDate":"START","endDate":"END"}'
```

In n8n, open LendLoop overdue reminders and press Execute. The mock inbox gets `Please return …` with the Idempotency-Key `rem:<loanId>:<today>`, admin Loans shows `Reminder sent`, and the Automation tab shows the last run. Close the success message, which covers the button, and press Execute again: no second mail, and the newest row of `npx convex data automationRuns --limit 2` has `due` 0 and `sent` 0 ([ADR-07](docs/DECISIONS.md)). Then switch the helpers off again:

```bash
npx convex env remove ALLOW_TEST_HELPERS
```

**A failing workflow (WF0).** [T-OPS-2](scripts/live/README.md) points WF1 at a dead notifier for a moment. A new request then fails four times: the requester's line says `Notification failed`, the admin Automation tab lists the failed event, and WF0 mails `ops@example.test` once per failed attempt with the workflow, execution id, node and error. `node scripts/n8n-import.mjs --local --workflows` puts WF1 back; the failed event is not sent again.

## Environment variables

Descriptions are in [`.env.example`](.env.example) and [`n8n/.env.example`](n8n/.env.example). Secrets n8n uses (both HMAC secrets, the mock inbox token, a Resend key) are n8n credentials, created by `scripts/n8n-import.mjs`, not variables.

| Variable | Lives in | Set by |
|---|---|---|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | `.env.local` | you, step 4 |
| `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL` | `.env.local` | `npx convex dev`, step 5 (the app reads only the URL) |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex | you, step 5 |
| `HMAC_SECRET_OUT`, `HMAC_SECRET_IN`, `MOCK_INBOX_TOKEN`, `APP_TIMEZONE` | Convex | `scripts/convex-secrets.mjs`, step 6 |
| `N8N_WF1_URL` | Convex | you, step 8 (cloud: the tunnel URL) |
| `ALLOW_TEST_HELPERS` | Convex | you, step 13, for seeding only; removed right after |
| `CLERK_WEBHOOK_SECRET` | Convex | you, cloud only ([Optional: Convex in the cloud](#optional-convex-in-the-cloud)) |
| `HMAC_SECRET_IN_PREVIOUS` | Convex | `convex-secrets.mjs --rotate`, during a rotation only |
| `N8N_HOST`, `N8N_PROTOCOL`, `N8N_WEBHOOK_URL`, `N8N_PROXY_HOPS`, `N8N_ENCRYPTION_KEY` | `n8n/.env` | `scripts/n8n-env.mjs`, step 7 (the key once, never replaced) |
| `GENERIC_TIMEZONE`, `TZ`, `EXECUTIONS_DATA_SAVE_ON_SUCCESS`, `EXECUTIONS_DATA_SAVE_ON_ERROR`, `EXECUTIONS_DATA_SAVE_MANUAL_EXECUTIONS`, `EXECUTIONS_DATA_PRUNE`, `EXECUTIONS_DATA_MAX_AGE` | `n8n/.env` | fixed values copied from `n8n/.env.example` |

## Tests

`npm test` runs the unit tests with vitest and convex-test; `npm run lint` and `npm run typecheck` (app and `convex/`) complete what CI runs on every push (`.github/workflows/ci.yml`, which also builds and scans for secrets). `npm run seed` (Quick start step 13) refuses to run unless the Clerk key is a development key (`sk_test_`), Convex is local and `ALLOW_TEST_HELPERS` is `true`. `npm run scan:secrets` rejects secrets in any file git could commit (tracked or untracked, not ignored); `npm run scan:secrets:history` scans every file version in the history. The live rows (a stopped n8n container, a real WF2 schedule, the two-browser walkthrough) need the setup above and are not claimed by `npm test`.

## Trade-offs

WF1 answers after the email is sent, so a Convex action waits a few seconds. The notifier must honour `Idempotency-Key` (Resend and the mock inbox do); retries and re-claims rely on it. An event that still fails after four attempts stays `failed` and is listed in the admin Automation tab. WF0 reports every failed attempt, so one such event sends four ops alerts. There is no resend button, because Resend forgets keys after 24 hours and a late resend could mail twice. A repeated `requestId` inside 10 minutes returns the stored response. WF2 pages through the overdue loans 100 at a time, up to 30 pages (3,000 reminders) in one run, and fails visibly when more remain. The app has one timezone. The n8n signature compare is a fixed-length loop. On a local Convex, a user's email changes made in Clerk don't arrive, because the webhook can't reach it (ADR-26).

## Beyond the brief

Added although the assignment does not ask for them, each kept small:

- **Tool photos, on the public page too**: a list of names alone is hard to scan. Showing them publicly is a deliberate deviation from the brief's "name and category only" ([ADR-25](docs/DECISIONS.md#adr-25-public-page-shows-tool-photos-deliberate-deviation-from-the-brief)). Owner only, JPEG/PNG/WebP up to 5 MB checked by its bytes and declared type, re-encoded in the browser, deleted when no listing uses it ([ADR-13](docs/DECISIONS.md#adr-13-tool-photos-live-in-convex-file-storage), [ADR-23](docs/DECISIONS.md#adr-23-photo-bytes-are-checked-in-an-action)).
- **CI**: proves the setup works beyond the author's machine. One workflow, pinned actions, read-only token.
- **Secret scanning of files and history**: the brief keeps secrets out of code; `npm run scan:secrets` and `scan:secrets:history` check it, in CI too.
- **Seed script**: a populated app in one command. Dev deployments only, behind `ALLOW_TEST_HELPERS`, which is switched off again right after.
- **Pagination with a server cap**: lists stay complete past a few hundred rows. 100 rows a page at most; the client loads on by itself for at most 10 pages ([ADR-24](docs/DECISIONS.md#adr-24-a-filtered-page-is-followed-on-the-client)).
- **Decision records, an invariants page and a drift test**: decisions and their proofs can be reviewed; the test only checks that every cited id resolves.

## Security and data minimisation

- Convex and n8n sign the calls between them with HMAC-SHA256 over the raw body, one secret per direction: Convex → WF1, and WF2 → the `/reminders` routes. The receiver rejects a bad signature or a timestamp outside 300 seconds, and a repeated `requestId` within 10 minutes returns the stored response. The notifier step reaches the mock inbox with a bearer token instead, and Clerk's webhook is signed by Svix; [Security](docs/SECURITY.md) lists each endpoint.
- Secrets live in `.env.local`, the Convex environment, and n8n credentials, never in the repository. `npm run scan:secrets` and `npm run scan:secrets:history` check the files and the history.
- Role changes, Trusted Lender changes and admin listing removals each write an append-only audit row in the same transaction: who, what, before and after, when ([ADR-27](docs/DECISIONS.md#adr-27-privileged-changes-are-recorded-in-an-append-only-audit-log)).
- Every public Convex function is built from a wrapper that checks who is calling, and every loan and listing change runs its policy check. The UI shows the same verdicts the server enforces. A new user's row is built only from the Clerk-signed session token, never from what the browser sends.
- The public page shows tool names, categories and photos, never owners, dates or badges. Photos there are a deliberate deviation from the brief (ADR-25), bounded for privacy: the browser re-encodes every upload, which strips EXIF data such as GPS position, and nothing on the card identifies the owner. Owners upload photos for their own listings (JPEG, PNG or WebP up to 5 MB, no SVG, checked by their bytes), served from Convex storage and deleted when no listing uses them. Event and reminder emails carry the recipient's email address, the tool name, and the dates, and no names. Admin user lists omit email. n8n keeps no successful executions and prunes failed ones after 7 days. A deleted Clerk user keeps only a tombstone.

Details: [Security](docs/SECURITY.md).

## Docs

- [Architecture](docs/ARCHITECTURE.md)
- [Decisions](docs/DECISIONS.md)
- [Invariants](docs/INVARIANTS.md)
- [Security](docs/SECURITY.md)
- [Production](docs/PRODUCTION.md)

Live cases are listed in [scripts/live/README.md](scripts/live/README.md).

## Optional: Convex in the cloud

A cloud Convex deployment can't reach your machine, so n8n needs a public HTTPS URL: the compose file's `tunnel` service (a cloudflared quick tunnel). Clerk can reach the cloud deployment, so the webhook keeps user updates in sync. These steps replace Quick start steps 5, 7, 8 and 10.

1. **Convex in the cloud.** Log in and create a development deployment, then set the Clerk issuer as in step 5.

   ```bash
   npx convex dev
   ```

   Check: `.env.local` has `NEXT_PUBLIC_CONVEX_URL=https://….convex.cloud`.

2. **n8n and the tunnel.** Start both services, then read the tunnel's URL from its logs.

   ```bash
   docker compose -f n8n/docker-compose.yml up -d
   ```

   ```bash
   docker compose -f n8n/docker-compose.yml logs tunnel
   ```

   Check: the logs show one `https://….trycloudflare.com` URL.

3. **Use the tunnel URL.** Write it into `n8n/.env`, recreate n8n so it reads the file, and point Convex at WF1 through the tunnel. The first command stops with an error when the logs hold no URL or more than one.

   ```bash
   node scripts/n8n-env.mjs --tunnel
   ```

   ```bash
   docker compose -f n8n/docker-compose.yml up -d --force-recreate n8n
   ```

   ```bash
   npx convex env set N8N_WF1_URL https://YOUR-TUNNEL-HOST.trycloudflare.com/webhook/lendloop-events
   ```

   Check: `npx convex env get N8N_WF1_URL` prints the URL the first command printed.

4. **Workflows.** Import them with the deployment's site URL in the Config nodes.

   ```bash
   node scripts/n8n-import.mjs --convex-site https://YOUR-DEPLOYMENT.convex.site
   ```

   Check: it prints `Config nodes set: Convex https://YOUR-DEPLOYMENT.convex.site, …`.

5. **Clerk webhook.** In Clerk, add the endpoint `https://YOUR-DEPLOYMENT.convex.site/clerk-webhook` for `user.created`, `user.updated` and `user.deleted`, and store its signing secret in Convex.

   ```bash
   npx convex env set CLERK_WEBHOOK_SECRET YOUR-SIGNING-SECRET
   ```

   Check: Clerk's endpoint page shows the test event delivered with status 200.

**Switching between local and tunnel.** `n8n-env.mjs --local` and `--tunnel` each rewrite `n8n/.env` (the encryption key is kept). After either one, always run both of these: `docker compose -f n8n/docker-compose.yml up -d --force-recreate n8n`, and `npx convex env set N8N_WF1_URL` with the URL the script printed. A quick tunnel gets a new URL whenever it restarts; repeat step 3.

**Config nodes by hand.** Workflows have fixed ids, so running `n8n-import.mjs` again overwrites them with fresh Config values and publishes them again; that is the simplest way to switch. An n8n set up before the fixed ids holds its own copies under other ids: delete those, or change their Config nodes in the UI:

| Workflow | Config fields | Local value | Cloud value |
|---|---|---|---|
| LendLoop error handler (WF0) | `notifyUrl`, `opsAddress` | `http://host.docker.internal:3211/mock-inbox` | `https://YOUR-DEPLOYMENT.convex.site/mock-inbox` |
| LendLoop request notify (WF1) | `notifyUrl`, `fromAddress` | `http://host.docker.internal:3211/mock-inbox` | `https://YOUR-DEPLOYMENT.convex.site/mock-inbox` |
| LendLoop overdue reminders (WF2) | `convexSite`, `notifyUrl`, `fromAddress` | `http://host.docker.internal:3211` and `…/mock-inbox` | `https://YOUR-DEPLOYMENT.convex.site` and `…/mock-inbox` |

With Resend, `notifyUrl` is `https://api.resend.com/emails`; `opsAddress` and `fromAddress` keep their imported values.

## Setup details

- **Resend instead of the mock inbox**: `RESEND_API_KEY=re_… node scripts/n8n-import.mjs --local`, with the key taken from a password manager and never written to a file in the repository. It stores the key as the notifier credential and points each `notifyUrl` at Resend. Then `npx convex env remove MOCK_INBOX_TOKEN` switches the mock inbox off; `/mock-inbox` answers 404.
- **Rotation**: `node scripts/convex-secrets.mjs --rotate` writes new values and keeps the old inbound secret as `HMAC_SECRET_IN_PREVIOUS`. Run `node scripts/n8n-import.mjs --credentials` (the fixed ids overwrite the old credentials), then `npx convex env remove HMAC_SECRET_IN_PREVIOUS` after 300 seconds.
- **Credential field names**: the import expects `hmacSecret` (crypto) and `name`/`value` (httpHeaderAuth). With an n8n API key from Settings → n8n API, kept only in the shell, `curl -s -H "X-N8N-API-KEY: $N8N_API_KEY" http://localhost:5678/api/v1/credentials/schema/crypto` shows the schema. If the names differ, update `scripts/n8n-import.mjs` and record it in `docs/DECISIONS.md`.
- **Never change `N8N_ENCRYPTION_KEY`** once credentials exist; `scripts/n8n-env.mjs` keeps an existing key.

## Troubleshooting

| Symptom | Likely cause | What to do |
|---|---|---|
| Each `npx convex` command takes about 75 seconds, and the seed takes many minutes | The Convex CLI waits for its error-reporting host (Sentry), which your network can't reach | Run `export CI=1` in terminals 1 and 2, then run the command again. It switches off the CLI's error reporting. |
| A click in n8n does nothing | A license offer, survey or tip dialog is in front | Skip or close the dialog, then click again. |
| n8n shows a "secure cookie" page | n8n opened over plain HTTP on a host other than `localhost` (for example `127.0.0.1`), or in Safari | Open `http://localhost:5678` in Chrome or Firefox. Don't switch the cookie check off. |
| `n8n-import.mjs` stops at `Cannot publish workflow: Credential … no longer exists` | The workflows were imported without their credentials (`--workflows` on a fresh n8n) | Run `node scripts/n8n-import.mjs --local` without `--workflows`; it imports the credentials first. |
| `npx convex dev` stops at its first push | `CLERK_JWT_ISSUER_DOMAIN` is not set | In terminal 2: `npx convex env set CLERK_JWT_ISSUER_DOMAIN https://YOUR-INSTANCE.clerk.accounts.dev` (step 5). |
| A port is in use (3000, 3210, 3211 or 5678) | Another process or setup listens on it | `lsof -nP -iTCP:5678 -sTCP:LISTEN` (with the port in question) names the process; stop it or the other setup. |
| The n8n container keeps restarting | The volume holds credentials encrypted with another `N8N_ENCRYPTION_KEY` | `docker compose -f n8n/docker-compose.yml logs n8n` shows the mismatch. Restore the old key in `n8n/.env`, or start n8n over with `docker compose -f n8n/docker-compose.yml down -v` (deletes n8n's data) and repeat steps 7 to 10. |
| No notification arrives | `N8N_WF1_URL` missing or wrong; Config nodes still hold placeholders; a workflow is not published | `npx convex env get N8N_WF1_URL`; check the Config nodes (table above); run `node scripts/n8n-import.mjs --local --workflows` again, which republishes all three. Delivered mail is in `npx convex dashboard` → Data → mockInbox, and failed events are in the admin Automation tab. |
| A new user isn't in Convex, or `users:setRole` says `NOT_FOUND` | The session token has no email claim, or the user hasn't opened a signed-in page yet | Add the claims from step 3, sign out and in again, open http://localhost:3000/tools, then run `setRole`. The page shows the reason if setup is refused. |
| `npm run seed` refuses | `ALLOW_TEST_HELPERS` is not `true`, Convex is not local, or the Clerk key is not `sk_test_` | Step 13's first command; the local Convex from step 5; the development keys from step 4. |
| Signed in, but pages stay on "Loading…" or Convex reports the user as signed out | The Clerk Convex integration is off (no `aud: convex`), or `CLERK_JWT_ISSUER_DOMAIN` points at another instance | Activate the integration (step 3) and check the issuer (step 5). |
| Containers or data from another setup appear | Another compose project shares the names | This compose file names its project `lendloop`; `docker compose ls` lists the projects. Versions before it used the folder name, `n8n`. Two clones on one machine share that project and its `lendloop_n8n_data` volume, so `down -v` in one deletes the other's n8n data: run one setup at a time. |
| Cloud only: WF1 calls fail after a restart | The quick tunnel got a new URL | Repeat [Optional: Convex in the cloud](#optional-convex-in-the-cloud) step 3. |
| n8n's log says "Python 3 is missing" or prints deprecation warnings | n8n's optional Python runner and upstream notices | Harmless for LendLoop; nothing to do. |
