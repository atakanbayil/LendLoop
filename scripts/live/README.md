# Live tests

These eight cases need a published n8n and a Convex deployment, so they are run by hand, after the README Quick start, with the notifier in mock mode. Everything else is in `npm test`: the Convex functions (convex-test), the n8n workflow graphs and expressions, the WF1 signature check the n8n Verify node runs (the node's own code, and `scripts/wf1-verify.mjs`, a copy a test keeps identical to it), the setup scripts, the README and env-example checks, and the client error helper. Where a live case has a unit counterpart, its title ends in `-unit` (for example `T-INT-2-unit` in `convex/outbox.test.ts`).

`scripts/sign.mjs` signs a body for `curl` (`HMAC_SECRET=… node scripts/sign.mjs body.json`); pass the secret from the Convex env in the shell only, never on a saved command line. No script runs a whole case end to end. Count messages in the `mockInbox` table.

| ID | What to do | Pass when |
| --- | --- | --- |
| T-INT-2 | Stop the mock inbox once so it returns 503, then let it recover, and create one request | One `mockInbox` row, outbox status `sent` |
| T-INT-3 | `docker compose stop n8n`, create a request, restart n8n | `failed` after 4 attempts, listed under admin Automation and reported by WF0; no message, and nothing resends it |
| T-LIVE-1 | `curl` an unsigned `POST /reminders/due` | HTTP 401 |
| T-LIVE-2 | POST the WF1 webhook `/webhook/lendloop-events` with a bad `X-Signature` | HTTP 401, no `mockInbox` row, WF0 does not run |
| T-LIVE-3 | Run the published WF2 twice on the same Istanbul day for one overdue loan | One reminder for that loan |
| T-LIVE-4 | With 101 overdue loans, run the published WF2, then run it again | The first run pages through `due` twice and sends 101 messages, one per loan; the second sends none |
| T-OPS-1 | Point WF2 `convexSite` at a dead host and let the 09:00 schedule run | WF0 runs; admin shows the missed-run warning after 10:30 |
| T-UI-1 | Drive each outbox and reminder status | ActivityLine shows that status's sentence |
