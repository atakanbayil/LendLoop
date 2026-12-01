# Live tests

These nine cases need a published n8n and a Convex deployment, so they are run by hand, after the README Quick start, with the notifier in mock mode. Everything else is in `npm test`: the Convex functions (convex-test), the n8n workflow graphs and expressions, the WF1 signature check the n8n Verify node runs (the node's own code, and `scripts/wf1-verify.mjs`, a copy a test keeps identical to it), the setup scripts, the README and env-example checks, and the client error helper. Where a live case has a unit counterpart, its title ends in `-unit` (for example `T-INT-2-unit` in `convex/outbox.test.ts`).

`scripts/sign.mjs` signs a body for `curl` (`HMAC_SECRET=… node scripts/sign.mjs body.json`); pass the secret from the Convex env in the shell only, never on a saved command line. No script runs a whole case end to end. Count messages in the `mockInbox` table.

| ID | What to do | Pass when |
| --- | --- | --- |
| T-INT-2 | Stop the mock inbox once so it returns 503, then let it recover, and create one request | One `mockInbox` row, outbox status `sent` |
| T-INT-3 | `docker compose -f n8n/docker-compose.yml stop n8n`, create a request, then start n8n again | `failed` after 4 attempts and listed under admin Automation; no message, and nothing resends it. WF0 runs inside n8n, so it can't report this one (T-OPS-2 shows WF0) |
| T-LIVE-1 | `curl` an unsigned `POST /reminders/due` | HTTP 401 |
| T-LIVE-2 | POST the WF1 webhook `/webhook/lendloop-events` with a bad `X-Signature` | HTTP 401, no `mockInbox` row, WF0 does not run |
| T-LIVE-3 | Run the published WF2 twice on the same Istanbul day for one overdue loan | One reminder for that loan |
| T-LIVE-4 | With 101 overdue loans, run the published WF2, then run it again | The first run pages through `due` twice and sends 101 messages, one per loan; the second sends none |
| T-OPS-1 | Point WF2 `convexSite` at a dead host and let the 09:00 schedule run | WF0 runs; admin shows the missed-run warning after 10:30 |
| T-OPS-2 | Point WF1's notifier at a dead port: `docker compose -f n8n/docker-compose.yml exec -T n8n sh -c 'n8n export:workflow --id=llWf1ReqNotify01 --output=/tmp/wf1.json; sed -i "s#host.docker.internal:3211/mock-inbox#host.docker.internal:9/mock-inbox#" /tmp/wf1.json; n8n import:workflow --input=/tmp/wf1.json; n8n publish:workflow --id=llWf1ReqNotify01'`. The running n8n picks the change up within about a minute, so wait before you create a request. Then restore with `node scripts/n8n-import.mjs --local --workflows` | The event is `failed` after 4 attempts, the requester's line says `Notification failed`, and admin Automation lists it. `ops@example.test` gets four `LendLoop workflow error` mails, one per attempt, each naming the workflow, execution id, node (`Send`) and error. After the restore, the next request is notified and the failed one is not resent |
| T-UI-1 | Drive each outbox and reminder status | ActivityLine shows that status's sentence |
