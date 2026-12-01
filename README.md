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

Node 24 LTS (`.nvmrc` pins the tested version), Docker, and a browser. Accounts you create yourself: a Clerk development instance, a Convex deployment, and either mock mode or a Resend key. n8n runs locally via docker compose; no hosted n8n is required. A public HTTPS URL for n8n (the bundled cloudflared tunnel) is needed only when Convex runs in the cloud, because a cloud deployment can't reach your machine. Every setup command is plain Node or Docker, so the steps are the same on macOS and Linux.

## Quick start

Each step only asks for values that an earlier step produced.

1. **Install**: `npm ci`.
2. **Clerk**: create an application in the Clerk dashboard and turn on the Convex integration. Put the publishable key and the secret key in `.env.local` (names in `.env.example`) and note the Frontend API URL, `https://<instance>.clerk.accounts.dev`.
3. **Convex**: `npx convex dev` and log in, or `CONVEX_AGENT_MODE=anonymous npx convex dev` for a local deployment with no Convex account (the CLI downloads and starts a local backend on port 3210). It writes `CONVEX_DEPLOYMENT` and `NEXT_PUBLIC_CONVEX_URL` to `.env.local`. Its first push stops until Convex knows the Clerk issuer, which `convex/auth.config.ts` reads: in a second terminal run `npx convex env set CLERK_JWT_ISSUER_DOMAIN <the URL from step 2>` and the push goes through. Leave it running.
4. **Shared secrets**: `node scripts/convex-secrets.mjs` generates `HMAC_SECRET_OUT`, `HMAC_SECRET_IN` and `MOCK_INBOX_TOKEN` in the Convex environment, and sets `APP_TIMEZONE=Europe/Istanbul` when it is missing. It never prints a secret.
5. **n8n and the tunnel**: `node scripts/n8n-env.mjs --local` writes `n8n/.env` with a new encryption key. Start both containers with `docker compose -f n8n/docker-compose.yml up -d`. Once the tunnel has printed its URL, `node scripts/n8n-env.mjs --tunnel` puts that host in `n8n/.env` (the key is kept) and prints the WF1 URL. Apply it with `docker compose -f n8n/docker-compose.yml up -d --force-recreate n8n`.
6. **Point Convex at WF1**: `npx convex env set N8N_WF1_URL https://<tunnel host>/webhook/lendloop-events`, the URL step 5 printed.
7. **n8n account and workflows**: open http://localhost:5678 and create the owner account. Then `node scripts/n8n-import.mjs` creates the three credentials from the Convex values and imports WF0, WF1 and WF2. In the n8n UI, choose **LendLoop error handler** as the error workflow of WF1 and WF2, fill each Config node (`convexSite` is `https://<deployment>.convex.site`; the notifier URL is `<convexSite>/mock-inbox`), and publish all three.
8. **Clerk webhook**: in Clerk, add `https://<deployment>.convex.site/clerk-webhook` for `user.created`, `user.updated` and `user.deleted`. Then `npx convex env set CLERK_WEBHOOK_SECRET <its signing secret>`.
9. **First admin**: `npm run dev`, open http://localhost:3000 and sign up. Then `npx convex run users:setRole '{"email":"<your email>","role":"admin"}'`.

## Environment variables

Descriptions are in [`.env.example`](.env.example) and [`n8n/.env.example`](n8n/.env.example). Secrets n8n uses (both HMAC secrets, the mock inbox token, a Resend key) are n8n credentials, created by `scripts/n8n-import.mjs`, not variables.

| Variable | Lives in | Set by |
|---|---|---|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | `.env.local` | you, step 2 |
| `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL` | `.env.local` | `npx convex dev`, step 3 |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex | you, step 3 |
| `HMAC_SECRET_OUT`, `HMAC_SECRET_IN`, `MOCK_INBOX_TOKEN`, `APP_TIMEZONE` | Convex | `scripts/convex-secrets.mjs`, step 4 |
| `N8N_WF1_URL` | Convex | you, step 6 |
| `CLERK_WEBHOOK_SECRET` | Convex | you, step 8 |
| `HMAC_SECRET_IN_PREVIOUS` | Convex | `convex-secrets.mjs --rotate`, during a rotation only |
| `ALLOW_TEST_HELPERS` | Convex | you, for seeding a dev deployment only; remove it afterwards |
| `N8N_HOST`, `N8N_PROTOCOL`, `N8N_WEBHOOK_URL`, `N8N_PROXY_HOPS`, `N8N_ENCRYPTION_KEY` | `n8n/.env` | `scripts/n8n-env.mjs`, step 5 (the key once, never replaced) |
| `GENERIC_TIMEZONE`, `TZ`, `EXECUTIONS_DATA_SAVE_ON_SUCCESS`, `EXECUTIONS_DATA_SAVE_ON_ERROR`, `EXECUTIONS_DATA_SAVE_MANUAL_EXECUTIONS`, `EXECUTIONS_DATA_PRUNE`, `EXECUTIONS_DATA_MAX_AGE` | `n8n/.env` | fixed values copied from `n8n/.env.example` |

## Tests

`npm test` runs the unit tests with vitest and convex-test; `npm run lint` and `npm run typecheck` (app and `convex/`) complete what CI runs on every push (`.github/workflows/ci.yml`, which also builds and scans for secrets). On a local dev deployment with `ALLOW_TEST_HELPERS=true`, `npm run seed` (Python 3.9+, standard library only) creates 10 Clerk test users and 22 tools, and uploads a Wikimedia Commons photo for each into Convex storage; sign in as `owner+clerk_test@example.com`, `borrower+…` or `admin+…` with code 424242. Turn the test helpers off again right after seeding: `npx convex env remove ALLOW_TEST_HELPERS`. `npm run scan:secrets` rejects secrets in any file git could commit (tracked or untracked, not ignored); `npm run scan:secrets:history` scans every file version in the history. The live rows (a stopped n8n container, a real WF2 schedule, the two-browser walkthrough) need the accounts above and are not claimed by `npm test`.

## Five-minute demo

Open the public page and confirm it shows tool names, categories and photos, with no owner details. Sign in as A and list a drill. Sign in as B in another browser and request it. A sees the request and approves it. Both activity lines show the notification. An admin marks A as a Trusted Lender.

## Trade-offs

WF1 answers after the email is sent, so a Convex action waits a few seconds. The notifier must honour `Idempotency-Key` (Resend and the mock inbox do); retries and re-claims rely on it. An event that still fails after four attempts stays `failed` and is listed in the admin Automation tab; there is no resend button, because Resend forgets keys after 24 hours and a late resend could mail twice. A repeated `requestId` inside 10 minutes returns the stored response. WF2 pages through the overdue loans 100 at a time, up to 30 pages (3,000 reminders) in one run, and fails visibly when more remain. The app has one timezone. The n8n signature compare is a fixed-length loop. A quick tunnel URL changes on restart, so rerun Quick start steps 5 and 6.

## Beyond the brief

Added although the assignment does not ask for them, each kept small:

- **Tool photos, on the public page too**: a list of names alone is hard to scan. Showing them publicly is a deliberate deviation from the brief's "name and category only" ([ADR-25](docs/DECISIONS.md#adr-25-public-page-shows-tool-photos-deliberate-deviation-from-the-brief)). Owner only, JPEG/PNG/WebP up to 5 MB checked by its bytes and declared type, re-encoded in the browser, deleted when no listing uses it ([ADR-13](docs/DECISIONS.md#adr-13-tool-photos-live-in-convex-file-storage), [ADR-23](docs/DECISIONS.md#adr-23-photo-bytes-are-checked-in-an-action)).
- **CI**: proves the setup works beyond the author's machine. One workflow, pinned actions, read-only token.
- **Secret scanning of files and history**: the brief keeps secrets out of code; `npm run scan:secrets` and `scan:secrets:history` check it, in CI too.
- **Seed script**: a populated app in one command. Dev deployments only, behind `ALLOW_TEST_HELPERS`, which is switched off again right after.
- **Pagination with a server cap**: lists stay complete past a few hundred rows. 100 rows a page at most; the client loads on by itself for at most 10 pages ([ADR-24](docs/DECISIONS.md#adr-24-a-filtered-page-is-followed-on-the-client)).
- **Decision records, an invariants page and a drift test**: decisions and their proofs can be reviewed; the test only checks that every cited id resolves.

## Security and data minimisation

- Convex and n8n sign every call to each other with HMAC-SHA256 over the raw body, one secret per direction. The receiver rejects a bad signature or a timestamp outside 300 seconds, and a repeated `requestId` within 10 minutes returns the stored response.
- Secrets live in `.env.local`, the Convex environment, and n8n credentials, never in the repository. `npm run scan:secrets` and `npm run scan:secrets:history` check the files and the history.
- Every public Convex function is built from a wrapper that checks who is calling, and every loan and listing change runs its policy check. The UI shows the same verdicts the server enforces.
- The public page shows tool names, categories and photos, never owners, dates or badges. Photos there are a deliberate deviation from the brief (ADR-25), bounded for privacy: the browser re-encodes every upload, which strips EXIF data such as GPS position, and nothing on the card identifies the owner. Owners upload photos for their own listings (JPEG, PNG or WebP up to 5 MB, no SVG, checked by their bytes), served from Convex storage and deleted when no listing uses them. Event and reminder emails carry the recipient's email address, the tool name, and the dates, and no names. Admin user lists omit email. n8n keeps no successful executions and prunes failed ones after 7 days. A deleted Clerk user keeps only a tombstone.

Details: [Security](docs/SECURITY.md).

## Docs

- [Architecture](docs/ARCHITECTURE.md)
- [Decisions](docs/DECISIONS.md)
- [Invariants](docs/INVARIANTS.md)
- [Security](docs/SECURITY.md)
- [Production](docs/PRODUCTION.md)

Live cases are listed in [scripts/live/README.md](scripts/live/README.md).

## Setup details

- **n8n without a tunnel**: with a local Convex deployment, Convex reaches n8n on your machine. Run `node scripts/n8n-env.mjs --local` and `docker compose -f n8n/docker-compose.yml up -d n8n`, and set `N8N_WF1_URL` to `http://127.0.0.1:5678/webhook/lendloop-events`; skip the tunnel steps.
- **Local Convex**: with a local deployment, n8n in Docker reaches Convex at `http://host.docker.internal:3211`, so use that for `convexSite` and `http://host.docker.internal:3211/mock-inbox` for the notifier URL. The workflows then only work while `npx convex dev` is running.
- **Resend instead of the mock inbox**: `RESEND_API_KEY=re_… node scripts/n8n-import.mjs --credentials`, with the key taken from a password manager and never written to a file in the repository.
- **Rotation**: `node scripts/convex-secrets.mjs --rotate` writes new values and keeps the old inbound secret as `HMAC_SECRET_IN_PREVIOUS`. Run `node scripts/n8n-import.mjs --credentials` (the fixed ids overwrite the old credentials), then `npx convex env remove HMAC_SECRET_IN_PREVIOUS` after 300 seconds.
- **Credential field names**: the import expects `hmacSecret` (crypto) and `name`/`value` (httpHeaderAuth). With an n8n API key from Settings → n8n API, kept only in the shell, `curl -s -H "X-N8N-API-KEY: $N8N_API_KEY" http://localhost:5678/api/v1/credentials/schema/crypto` shows the schema. If the names differ, update `scripts/n8n-import.mjs` and record it in `docs/DECISIONS.md`.
- **Never change `N8N_ENCRYPTION_KEY`** once credentials exist; `scripts/n8n-env.mjs` keeps an existing key.
- **A quick tunnel URL changes on restart**: rerun step 5 and step 6.
