# Security

## Signing and replay

Every Convex to n8n call and every n8n to Convex call is `POST` with HMAC-SHA256 over the raw body. The receiver reads the body once, checks `X-Signature`, verifies with `crypto.subtle.verify`, parses JSON, checks a strict Zod schema, then checks the 300 second window. A bad caller gets 401 or 400 and does not throw.

`requestId` is deterministic. For `claim`, `ack` and `finish` the first call stores its response in `requestReceipts`; a repeat within 10 minutes returns that response and does not repeat the side effect. Those responses hold only statuses and counts, no personal data. `due` stores no receipt: it is a read whose only writes are keyed and idempotent, so a repeat recomputes the same page, and its response, which carries borrower email addresses for the send step, is never kept. A cron deletes receipts older than 10 minutes, draining the table page by page.

## Secrets

Secrets live in `.env.local`, the Convex deployment environment, and n8n credentials. Workflow JSON stores credential names, not values. `npm run scan:secrets` fails if a tracked or untracked (not git-ignored) file holds a webhook signing prefix, a Resend key, a Clerk secret key, or a 64-hex literal outside the published HMAC vectors. `npm run scan:secrets:history` runs the same checks on every file version in every commit.

## RBAC

Public Convex functions are built from the wrappers in `convex/lib/functions.ts`. A missing identity is `UNAUTHENTICATED`. A missing or deleted user row is `NOT_PROVISIONED`. A non-admin on an admin function is `FORBIDDEN`. The UI hides links. It is not the enforcement point.

## File uploads

Tool photos are uploaded to Convex storage only by the listing's owner (`canEditTool`). The server accepts JPEG, PNG and WebP up to 5 MB. It ignores the Content-Type the browser declared and reads the file's first bytes, so an SVG (which can run script when opened from its URL) is refused whatever it claims to be. Refused files are deleted, unless another listing holds them. Images load in the browser straight from the Convex deployment; the Next server does not fetch remote images. See ADR-13 and ADR-23 in [Decisions](DECISIONS.md).

## Data minimisation

The public tool list returns id, name, category and an optional photo (URL, plus a credit for seed photos); no owner, date or loan data. Photos are re-encoded in the browser before upload, which removes EXIF data such as GPS position. A photo's file is deleted when it is replaced or removed, when the tool is deleted or removed by an admin, and unattached uploads are deleted after 24 hours. Event payloads to WF1 carry the event id, type, tool name, dates, and the recipient's email, without a name. Reminder payloads carry the email, tool name, and end date, without a name. Admin user lists omit email. Alerts carry execution ids, not user emails. A deleted Clerk user loses the stored email and keeps a tombstone so old loans still resolve.

## What n8n keeps

Successful executions are not saved. Failed executions are saved and pruned after 168 hours. The error workflow forwards the workflow name, execution id, url, node, and error message.

## TLS

The signature stops a body from being edited. It does not hide the body. The tunnel and Convex site URLs are HTTPS. A captured request can be replayed for its stored response until the receipt expires. Production should add an allowlist or mutual TLS.
