# LendLoop

LendLoop is a neighbourhood tool library. People list tools, request them for a date range, and get an email when a request changes. Convex stores the loans and the rules. n8n sends the mail and the daily overdue reminders. Clerk signs people in.

```mermaid
flowchart LR
  browser[Next.js] --> convex[Convex]
  convex --> n8n[n8n]
  n8n --> mail[Resend or mock inbox]
  n8n --> convex
```

## Prerequisites

Node 22 or newer, Docker, and a browser. Accounts you create yourself: a Clerk development instance, a Convex deployment, and either mock mode or a Resend key. n8n needs a public HTTPS URL from the bundled cloudflared tunnel or from n8n Cloud.

## Quick start

1. `npm install` in this directory.
2. `npx convex dev` and log in, or keep the local anonymous deployment if one is already in `.env.local`.
3. In the Clerk dashboard, create an application and turn on the Convex integration. Copy the publishable key and secret into `.env.local` using `.env.example` as the list of names.
4. Set the Convex environment with `npx convex env set`. Required names: `CLERK_JWT_ISSUER_DOMAIN`, `CLERK_WEBHOOK_SECRET`, `N8N_WF1_URL`, `HMAC_SECRET_OUT`, `HMAC_SECRET_IN`, `APP_TIMEZONE` (`Europe/Istanbul`), `NOTIFIER_IDEMPOTENT` (`true`). Generate the HMAC values with `openssl rand -hex 32`. Add `MOCK_INBOX_TOKEN` for mock mode and `ALLOW_TEST_HELPERS=true` only on a dev deployment.
5. Copy `n8n/.env.example` to `n8n/.env`. Fill the public host after the tunnel prints it, and set `N8N_ENCRYPTION_KEY` with `openssl rand -hex 32`. From `n8n/`, run `docker compose up -d`.
6. Import `n8n/wf0-error.json`, `n8n/wf1-request-notify.json`, and `n8n/wf2-overdue.json`. Create credentials named `LendLoop HMAC out`, `LendLoop HMAC in`, and `LendLoop notifier`. Point WF1 and WF2 at WF0 as their error workflow. Publish all three.
7. In Clerk, add the webhook `https://<deployment>.convex.site/clerk-webhook` for `user.created`, `user.updated`, and `user.deleted`. Put its signing secret in `CLERK_WEBHOOK_SECRET`.
8. Sign up, then `npx convex run users:setRole '{"email":"<your email>","role":"admin"}'`.
9. `npm run dev` and open http://localhost:3000.

## Tests

`npm test` runs the unit tests with vitest and convex-test. On a local dev deployment with `ALLOW_TEST_HELPERS=true`, `npm run seed` (Python 3.9+, standard library only) creates 10 Clerk test users and 22 tools, and uploads a Wikimedia Commons photo for each into Convex storage; sign in as `owner+clerk_test@example.com`, `borrower+…` or `admin+…` with code 424242. Turn the test helpers off again right after seeding: `npx convex env remove ALLOW_TEST_HELPERS`. `npm run scan:secrets` rejects secrets in any file git could commit (tracked or untracked, not ignored); `npm run scan:secrets:history` scans every file version in the history. The live rows (a stopped n8n container, a real WF2 schedule, the two-browser walkthrough) need the accounts above and are not claimed by `npm test`.

## Five-minute demo

Open the public page and confirm it shows names, categories and photos only, with no owner details. Sign in as A and list a drill. Sign in as B in another browser and request it. A sees the request and approves it. Both activity lines show the notification. An admin marks A as a Trusted Lender.

## Trade-offs

WF1 answers after the email is sent, so a Convex action waits a few seconds. A notifier without idempotency keys can send twice. An event that still fails after four attempts stays `failed` and is listed in the admin Automation tab; there is no resend button, because Resend forgets keys after 24 hours and a late resend could mail twice. A repeated `requestId` inside 10 minutes returns the stored response. WF2 handles 100 reminders per run and fails visibly when more remain. The app has one timezone. The n8n signature compare is a fixed-length loop. A quick tunnel URL changes on restart, so update `N8N_WEBHOOK_URL` and `N8N_WF1_URL`.

## Security and data minimisation

- Convex and n8n sign every call to each other with HMAC-SHA256 over the raw body, one secret per direction. The receiver rejects a bad signature or a timestamp outside 300 seconds, and a repeated `requestId` within 10 minutes returns the stored response.
- Secrets live in `.env.local`, the Convex environment, and n8n credentials, never in the repository. `npm run scan:secrets` and `npm run scan:secrets:history` check the files and the history.
- Every public Convex function is built from a wrapper that checks who is calling, and every loan and listing change runs its policy check. The UI shows the same verdicts the server enforces.
- The public page shows tool names, categories and photos only, never owners. Owners upload photos for their own listings (JPEG, PNG or WebP up to 5 MB, no SVG); the browser re-encodes them to strip location data, and files are deleted when no listing uses them. Event and reminder emails carry the recipient's email address, the tool name, and the dates, and no names. Admin user lists omit email. n8n keeps no successful executions and prunes failed ones after 7 days. A deleted Clerk user keeps only a tombstone.

Details: [Security](docs/SECURITY.md).

## Docs

- [Architecture](docs/ARCHITECTURE.md)
- [Decisions](docs/DECISIONS.md)
- [Security](docs/SECURITY.md)
- [Production](docs/PRODUCTION.md)

Live cases are listed in [scripts/live/README.md](scripts/live/README.md).

## n8n from zero

1. **Local env file**
   ```bash
    cd n8n
    cp .env.example .env
    sed -i '' -e 's/^N8N_HOST=.*/N8N_HOST=localhost/' \
      -e 's/^N8N_PROTOCOL=.*/N8N_PROTOCOL=http/' \
      -e 's#^N8N_WEBHOOK_URL=.*#N8N_WEBHOOK_URL=http://localhost:5678/#' \
      -e 's/^N8N_PROXY_HOPS=.*/N8N_PROXY_HOPS=0/' .env
    sed -i '' "s/^N8N_ENCRYPTION_KEY=.*/N8N_ENCRYPTION_KEY=$(openssl rand -hex 32)/" .env
    docker compose up -d n8n
    curl -s http://localhost:5678/healthz
   ```

    Note: never change `N8N_ENCRYPTION_KEY` after credentials exist.
2. **Owner account**: open http://localhost:5678 and create it.
3. **Secrets, Convex is the source of truth** (run from the repo root):
   ```bash
    for n in HMAC_SECRET_OUT HMAC_SECRET_IN MOCK_INBOX_TOKEN; do
      npx convex env set "$n" "$(openssl rand -hex 32)" >/dev/null
    done
    npx convex env set NOTIFIER_IDEMPOTENT true
   ```
4. **n8n credentials from Convex values, no secret on disk or in history**:
   ```bash
    OUT="$(npx convex env get HMAC_SECRET_OUT)" IN="$(npx convex env get HMAC_SECRET_IN)" TOK="$(npx convex env get MOCK_INBOX_TOKEN)" \
    node -e '
      const e = process.env;
      process.stdout.write(JSON.stringify([
        { id: "llHmacOut0000001", name: "LendLoop HMAC out", type: "crypto", data: { hmacSecret: e.OUT } },
        { id: "llHmacIn00000001", name: "LendLoop HMAC in",  type: "crypto", data: { hmacSecret: e.IN } },
        { id: "llNotifier000001", name: "LendLoop notifier", type: "httpHeaderAuth",
          data: { name: "Authorization", value: "Bearer " + e.TOK } }
      ]));' \
    | docker compose -f n8n/docker-compose.yml exec -T -u node n8n sh -c \
      'umask 077; cat > /tmp/creds.json && n8n import:credentials --input=/tmp/creds.json; rc=$?; rm -f /tmp/creds.json; exit $rc'
   ```

    For Resend instead of mock: replace `TOK` with the Resend API key (`re_…`) taken from a password manager, never from a file in the repo.
5. **Verify credential field names once** (needs an n8n API key from Settings → n8n API, kept only in the shell):
   ```bash
    curl -s -H "X-N8N-API-KEY: $N8N_API_KEY" http://localhost:5678/api/v1/credentials/schema/crypto
    curl -s -H "X-N8N-API-KEY: $N8N_API_KEY" http://localhost:5678/api/v1/credentials/schema/httpHeaderAuth
   ```

    `hmacSecret` (crypto) and `name`/`value` (httpHeaderAuth) are the expected field names. If the schema shows different names, update step 4 and log it in `docs/DECISIONS.md`. Then open each credential in the UI and confirm the secret field is filled.
6. **Import workflows** (order matters):
   ```bash
    for f in wf0-error wf1-request-notify wf2-overdue; do
      docker compose -f n8n/docker-compose.yml exec -T -u node n8n sh -c "cat > /tmp/$f.json && n8n import:workflow --input=/tmp/$f.json; rm -f /tmp/$f.json" < n8n/$f.json
    done
   ```
7. **In the UI**: publish WF0; in WF1 and WF2 Settings choose Error workflow = LendLoop error handler; set the Config node values (Convex site URL, notifier URL `https://<deployment>.convex.site/mock-inbox`); toggle **Available in MCP** on all three; publish WF1 and WF2.
8. **Rotation**: rerun step 3 for the secret, then step 4 (same IDs overwrite the existing credentials).
9. **Local Convex**: with a local deployment (`npx convex dev` without a cloud project), n8n in Docker reaches Convex at `http://host.docker.internal:3211`, so use that for `convexSite` and `http://host.docker.internal:3211/mock-inbox` for the notifier URL. The workflows then only work while `npx convex dev` is running.
