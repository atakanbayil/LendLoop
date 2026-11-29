# Live tests

These seven cases are not unit tests. `npm test` covers the Convex side only. Run the live cases against a published n8n and the Convex dev deployment, with the notifier in mock mode, after the README section "n8n from zero".

Sign each Convex call with `scripts/sign.mjs` and `curl`. Count messages in the `mockInbox` table. Do not put secrets in the command line history; pass `HMAC_SECRET` from the Convex env in the shell only.

| ID | What to do | Pass when |
| --- | --- | --- |
| T-INT-2 | Stop the mock inbox once so it returns 503, then let it recover, and create one request | One `mockInbox` row, outbox status `sent` |
| T-INT-3 | `docker compose stop n8n`, create a request, restart n8n | `failed` after 4 attempts, listed under admin Automation and reported by WF0; no message, and nothing resends it |
| T-LIVE-1 | `curl` an unsigned `POST /reminders/due` | HTTP 401 |
| T-LIVE-2 | POST the WF1 webhook `/webhook/lendloop-events` with a bad `X-Signature` | HTTP 401, no `mockInbox` row, WF0 does not run |
| T-LIVE-3 | Run the published WF2 twice on the same Istanbul day for one overdue loan | One reminder for that loan |
| T-OPS-1 | Point WF2 `convexSite` at a dead host and let the 09:00 schedule run | WF0 runs; admin shows the missed-run warning after 10:30 |
| T-UI-1 | Drive each outbox and reminder status | ActivityLine shows that status's sentence |

The scripts that drive these calls are not in the repo yet.
