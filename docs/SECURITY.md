# Security

## Signing and replay

Each inbound endpoint, what authenticates the caller, and what stops a replay. Every row is shown by a test that goes through the real route.

| Endpoint | Caller | Authentication | Replay protection | Test |
| --- | --- | --- | --- | --- |
| `POST /reminders/claim`, `/reminders/ack`, `/reminders/finish` (change state) | n8n WF2 | HMAC-SHA256 over the raw body with `HMAC_SECRET_IN` (or `HMAC_SECRET_IN_PREVIOUS` during a rotation), constant-time verify | `ts` must be within 300 s; the first call stores its response in `requestReceipts` for 10 minutes, and a repeat of the same `requestId` gets that response without the work running again. The receipt outlives the window, so every replay is caught by one or the other. Stored responses hold statuses and counts only. | `convex/replay.test.ts` (one case per route, plus a window case per route); `convex/signing.test.ts` T-SIG-2, T-SIG-3, T-SIG-6 |
| `POST /reminders/due` (a read) | n8n WF2 | Same HMAC | `ts` within 300 s. No receipt: its only writes (the run row, skipped reminders) are keyed and idempotent, so a repeat recomputes the same page. Its response carries borrower email addresses for the send step and is never stored. | `convex/replay.test.ts`; `convex/reminders.test.ts` T-INT-15; T-SIG-5 |
| `POST /clerk-webhook` | Clerk, via Svix | Svix signature with `CLERK_WEBHOOK_SECRET` | Svix rejects a timestamp more than 5 minutes off; `svix-id` is stored for 7 days, so a redelivery is a no-op; user updates are ordered by Clerk's `updated_at` (ADR-03) | `convex/replay.test.ts`; `convex/clerk.test.ts` T-CLERK-1, T-CLERK-4, T-CLERK-7 |
| `POST /mock-inbox` (mock mode only) | the n8n notifier step of WF0, WF1 and WF2 | `Authorization: Bearer MOCK_INBOX_TOKEN`, constant-time compare; switched off while the variable is unset (the route then answers 404) | No signature and no time window. A repeated `Idempotency-Key` within 24 hours is stored once, so a replay sends nothing new; anyone holding the token can post new messages. Leave `MOCK_INBOX_TOKEN` unset in production. | `convex/replay.test.ts`; `convex/signing.test.ts` mock inbox route |
| WF1 webhook in n8n | Convex outbox | HMAC-SHA256 with `HMAC_SECRET_OUT`, constant-time compare in the Verify node | `ts` within 300 s; n8n keeps no receipts, so a replay inside the window would send again, and the notifier's `Idempotency-Key` (the event id) makes that a no-op at Resend and the mock inbox | `scripts/wf1-verify.test.ts` (runs the stored Verify node code) |

WF0, the error workflow, does not call Convex: it posts its alert to the notifier (the row above for the mock inbox; Resend's API key otherwise).

## Secrets

Secrets live in `.env.local`, the Convex deployment environment, and n8n credentials. Workflow JSON stores credential names, not values. `npm run scan:secrets` fails if a tracked or untracked (not git-ignored) file holds a webhook signing prefix, a Resend key, a Clerk secret key, or a 64-hex literal outside the published HMAC vectors. `npm run scan:secrets:history` runs the same checks on every file version in every commit.

## RBAC

Public Convex functions are built from the wrappers in `convex/lib/functions.ts`. A missing identity is `UNAUTHENTICATED`. A missing or deleted user row is `NOT_PROVISIONED`. A non-admin on an admin function is `FORBIDDEN`. The one exception to "a user row first" is `users.ensure` (`signedInMutation`): a signed-in caller with no row gets one, built only from the Clerk-signed session token's `sub`, `email` and `name` claims, never from anything the browser sends, with role `user`; it never changes or revives an existing row (ADR-26; `convex/clerk.test.ts` T-CLERK-8 to T-CLERK-11). The UI hides links. It is not the enforcement point. Privileged changes (an admin removing a listing, the Trusted Lender flag, a role change from the deployment) each write an `auditLog` row in the same transaction: who, what, before and after, when (ADR-27; `convex/audit.test.ts`).

## File uploads

Tool photos are uploaded to Convex storage only by the listing's owner (`canEditTool`). The server accepts JPEG, PNG and WebP up to 5 MB. It does not trust the Content-Type the browser declared: it reads the file's first bytes, requires a JPEG, PNG or WebP signature, and requires the declared type to be that same image type, because Convex serves the file with the declared type. An SVG (which can run script when opened from its URL) is refused whatever it claims to be. Refused files are deleted, unless another listing holds them. Images load in the browser straight from the Convex deployment; the Next server does not fetch remote images. See ADR-13 and ADR-23 in [Decisions](DECISIONS.md).

## Data minimisation

The public tool list returns id, name, category and the tool's photo (its URL, plus the CC credit for seed photos); no owner, date, badge or loan data. Showing photos publicly is a deliberate deviation from the brief's "name and category only" (ADR-25). The photo carries no owner identity, and location data is stripped before upload. Photos are re-encoded in the browser before upload, which removes EXIF data such as GPS position. A photo's file is deleted when it is replaced or removed, when the tool is deleted or removed by an admin, and unattached uploads are deleted after 24 hours. Event payloads to WF1 carry the event id, type, tool name, dates, and the recipient's email, without a name. Reminder payloads carry the email, tool name, and end date, without a name. Admin user lists omit email. Alerts carry execution ids, not user emails. A deleted Clerk user loses the stored email and keeps a tombstone so old loans still resolve.

## What n8n keeps

Successful executions are not saved. Failed executions are saved and pruned after 168 hours. The error workflow forwards the workflow name, execution id, url, node, and error message.

## TLS

The signature stops a body from being edited. It does not hide the body. The tunnel and Convex site URLs are HTTPS. A captured request can be replayed for its stored response until the receipt expires. Production should add an allowlist or mutual TLS.
