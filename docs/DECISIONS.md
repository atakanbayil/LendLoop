# Decisions

D1 to D12 are fixed. The notes record what execution kept. The last section records deviations forced by the installed packages.

## D1. Convex is the only store

n8n keeps no loan state. Dedup lives in `webhookReceipts`, `requestReceipts`, `outbox`, and `reminders`.

## D2. Wrappers on every public function

`publicQuery`, `userQuery`, `userMutation`, `adminQuery`, and `adminMutation` live in `convex/lib/functions.ts`. Scheduled work and `ctx.run*` use `internal.*`.

## D3. Clerk users are synced by webhook

Svix verifies the raw body. `svix-id` is stored once. A newer `clerkVersion` wins, except a delete, which stays a tombstone. Role lives only in Convex.

## D4. One HMAC contract both ways

`X-Signature: sha256=<64 hex>` covers the exact raw body. `ts` must be within 300 seconds. `HMAC_SECRET_IN_PREVIOUS` is accepted during rotation.

## D5. Transactional outbox

The status mutation writes the outbox row and enqueues the workpool action together. The pool uses 4 attempts, backoff 1s, 2s, 4s, and `maxParallelism` 2.

## D6. WF1 answers after the send

Convex already retries. n8n does not acknowledge before the email exists.

Rule: a WF1 email body depends only on fixed event data (type, tool name, dates), so every attempt under one `eventId` sends the same payload. The recipient's name is not sent to n8n. No template names the other party today; one that did would read that name live, which is an accepted edge case because WF1's attempts are seconds apart (1 s, 2 s, 4 s). The recipient's address is also read at send time, under the same reasoning.

## D7. WF2 claim, send, ack

`requestId` is `{runId}:{step}:{loanId}`. A repeated id returns the stored response. An expired lease is reclaimed only when `NOTIFIER_IDEMPOTENT` is not `false`.

The reminder body depends only on fields fixed on the loan (tool name, end date), so every send under one `rem:{loanId}:{day}` key carries the same payload. The recipient's name is not in it. If the borrower changes their email address the same day, a retry under the same key carries a different `to`. Resend answers `409 invalid_idempotent_request` to each of the node's three attempts, so nothing is sent, the ack marks the reminder failed, and the run ends in Stop And Error, which WF0 reports. The next day's reminder goes to the new address.

## D8. Convex owns time

`APP_TIMEZONE=Europe/Istanbul`. Overdue means `endDate < today`.

## D9. Explicit loan state machine

Overlap is checked inside `approve`. Tools and users are soft-deleted. The tool name is copied onto the loan.

## D10. Failures stay visible

Event and reminder statuses show in the admin Automation tab. WF0 is the n8n error workflow. Crons mark expired claims and missed runs.

## D11. Next.js proxy

`proxy.ts` exports `clerkMiddleware()` and the standard matcher. Access checks sit next to the data.

## D12. Data minimisation

Webhook and reminder bodies carry the fields that step uses. n8n saves no successful execution data and prunes errors after 168 hours.

## D13. Tool photos live in Convex file storage

An owner uploads a photo for their own active listing; the seed uploads Wikimedia Commons photos the same way. Files live in Convex storage, not as links to other sites:

- **Why storage:** the public page and the board load images only from our own deployment, so visitors' browsers make no requests to third parties. Deleting a photo is in our control. The Next server never fetches a remote URL (images are `unoptimized` and load straight from Convex), so there is no server-side request forgery surface.
- **Who:** `generateUploadUrl`, `setToolImage` and `removeToolImage` use `canEditTool`, the same verdict that guards editing: the owner of an active listing. Admins can remove a listing (and with it the photo) but not change its photo.
- **Formats and size:** JPEG, PNG and WebP up to 5 MB, checked on the stored file's metadata (`_storage` content type and size). SVG is refused: opened from its storage URL it is a document that can run script. A refused file is deleted and the refusal is returned as a verdict, because a thrown error would roll back the deletion. A file that belongs to another listing can't be attached and is never deleted by someone else's call.
- **Metadata:** the browser re-encodes the photo through a canvas (longest edge 1600 px, WebP or JPEG), which keeps only pixels and drops EXIF data such as GPS position. This happens on the client because the server can't enforce it without decoding images, and EXIF only ever contains the uploader's own data: the step protects honest users from leaking their location, it is not a security boundary.
- **Lifecycle:** replacing a photo deletes the old file; removing it, deleting the tool and an admin removal delete the file. A daily cron (00:15 Istanbul) deletes stored files that no tool points at (`tools.byImage`) once they are more than 24 hours old, which covers uploads abandoned between the two upload steps. It reads `_storage` oldest first, 1000 files per mutation; after each page it schedules itself (`runAfter(0)`) with the next cursor and the same cutoff, until it reaches the cutoff or the end of the table, so attached files can never hide newer orphans.
- **Credit:** `imageCredit` (author, license, file page) is written only by the seed; CC BY and CC BY-SA photos need it. A user upload clears it.

## Deviations logged during execution

- Extra indexes, required because queries must not filter or collect unbounded rows: `users.byEmail`, `loans.byBorrowerStatus`, `loans.byOwnerStatus`, `mockInbox.byAt`.
- `scan:secrets` skips the 64-hex check for `n8n/vectors.json` and `package-lock.json`. Those files hold published test vectors and a lockfile, not credentials. Webhook, Resend and Clerk secret key prefixes are still scanned everywhere.
- `purgeReceipts` deletes up to 500 rows per table per run so one table cannot starve the others.
- Workpool is imported from `@convex-dev/workpool/convex.config.js`, the path the installed package exports.
- The local Convex deployment was created with `CONVEX_AGENT_MODE=anonymous` so codegen and unit tests could run before a Clerk login. `CLERK_JWT_ISSUER_DOMAIN` is a placeholder until the Clerk Frontend API URL is set.
- The cloudflared image is pinned to `2026.11.1` and its multi-arch digest. The newest release (2026.11.2) was under seven days old when pinned. n8n is pinned to `2.48.7`.
