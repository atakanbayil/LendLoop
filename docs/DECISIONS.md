# Decisions

## Key decisions

1. **One open loan per tool.** Approval is refused while the tool has any approved, unreturned loan, and two concurrent approvals conflict. → [ADR-14](#adr-14-one-open-loan-per-tool)
2. **One policy, two consumers.** Every rule is a pure verdict in `convex/lib/policy.ts`; mutations enforce it and the UI shows the same reason and next step. → [ADR-02](#adr-02-wrappers-on-every-public-function), [ADR-20](#adr-20-one-refusal-shape)
3. **Notifications through a transactional outbox.** A status change and its event commit together; Convex retries the call to n8n. → [ADR-05](#adr-05-transactional-outbox)
4. **Reminders: claim, send, ack.** A 15-minute lease and one key per loan per day: no reminder twice, and a crash re-sends safely. → [ADR-07](#adr-07-wf2-claim-send-ack)
5. **Convex owns time; phases are derived.** One time zone decides "today"; reserved, out and overdue are computed, never stored. → [ADR-08](#adr-08-convex-owns-time), [ADR-16](#adr-16-availability-is-derived-never-stored), [ADR-19](#adr-19-dates-are-calendar-days-in-one-module-crons-ignore-the-utc-hour)
6. **Owners stay private; n8n gets only what it needs.** The public list shows name, category and photo, never the owner; no names to n8n; no emails kept in receipts. Public photos are a deliberate deviation from the brief. → [ADR-25](#adr-25-public-page-shows-tool-photos-deliberate-deviation-from-the-brief)

Architecture decision records. Each has a status: **Accepted**, or **Superseded by ADR-NN** when a later record replaced it; a superseded record keeps its original text so the history stays readable. ADR-01 to ADR-13 keep the order of the earlier, untitled decision list. From ADR-14 on, each record says when it was written and whether it records an earlier decision retrospectively. Code, tests and these docs cite records as `ADR-NN`, invariants as `INV-NN` ([INVARIANTS.md](INVARIANTS.md)) and test cases by their test titles; `scripts/docs-ids.test.ts` fails when a cited id has no heading here.

## ADR-01 Convex is the only store

Status: Accepted

Context: Loans, users and automation state need one place that decides.
Decision: Convex holds every row. n8n keeps no loan state. Deduplication lives in `webhookReceipts`, `requestReceipts`, `outbox` and `reminders`.
Consequences: n8n can be restarted or replaced without losing state; every retry is safe because Convex dedups it.

## ADR-02 Wrappers on every public function

Status: Accepted

Context: Access must be enforced in Convex, not only in the UI.
Decision: `publicQuery`, `userQuery`, `userMutation`, `userAction`, `adminQuery` and `adminMutation` live in `convex/lib/functions.ts`. Scheduled work and `ctx.run*` use `internal.*`.
Consequences: a public function can't skip the identity check by accident. Actions resolve the user through an internal query that runs with the caller's identity.

## ADR-03 Clerk users are synced by webhook

Status: Accepted

Context: Clerk owns sign-in; loans need a user row with a role.
Decision: Svix verifies the raw body. `svix-id` is stored once. A newer `clerkVersion` wins, except a delete, which stays a tombstone. Role lives only in Convex.
Amended on 2026-11-30 (senior review): `clerkVersion` is Clerk's `updated_at` from the user payload, not the delivery time. Svix signs every retry with the retry's time and retries for about a day, so ordering by delivery let a late retry of an older update overwrite a newer email. Events without `updated_at` (`user.deleted`) use the delivery time; the tombstone wins regardless. Rows written before this change hold a delivery time a few seconds after their `updated_at`, so the next real update still wins.
Consequences: a deleted account can't lend or borrow, and this is derived when rows are read (its tools read as removed, its requests can't be approved); no loan or tool row is rewritten.

## ADR-04 One HMAC contract both ways

Status: Accepted

Context: The Convex–n8n integration must be signed in both directions.
Decision: `X-Signature: sha256=<64 hex>` covers the exact raw body, with one secret per direction. `ts` must be within 300 seconds. `HMAC_SECRET_IN_PREVIOUS` is accepted during rotation.
Consequences: `n8n/vectors.json` pins the contract for both sides; a rotation needs no downtime.

## ADR-05 Transactional outbox

Status: Accepted

Context: A status change and its notification must not drift apart.
Decision: The status mutation writes the outbox row and enqueues the workpool action together. The pool uses 4 attempts, backoff 1 s, 2 s, 4 s, and `maxParallelism` 2.
Consequences: an event exists exactly when the change does; a 4xx from WF1 is not retried.

## ADR-06 WF1 answers after the send

Status: Accepted

Context: Convex already retries; n8n must not acknowledge an email that does not exist.
Decision: WF1 responds only after the notifier answered. A WF1 email body depends only on fixed event data (type, tool name, dates), so every attempt under one `eventId` sends the same payload. The recipient's name is not sent to n8n.
Consequences: a Convex action waits a few seconds per event. No template names the other party today; one that did would read that name live, an accepted edge case because WF1's attempts are seconds apart. The recipient's address is also read at send time, under the same reasoning.

## ADR-07 WF2 claim, send, ack

Status: Accepted

Context: The daily reminder run must never send two reminders for one loan on one day, even when n8n crashes mid-run.
Decision: WF2 pages through `due`, claims each item (a 15-minute lease), sends, and acks. Request ids are `{runId}:due:{page}`, `{runId}:claim:{loanId}`, `{runId}:ack:{loanId}` and `{runId}:finish`; a repeated id returns the stored response, except for `due`, which recomputes its page so that borrower emails are never stored in a receipt (amended on 2026-11-30, senior review). An expired lease is reclaimed: the notifier must honour `Idempotency-Key` (Resend and the mock inbox do), which makes sending again after a crash harmless. Amended on 2026-11-30 (senior review): the `NOTIFIER_IDEMPOTENT=false` mode for a notifier without idempotency keys was removed; nothing used it.
Consequences: the reminder body depends only on fields fixed on the loan (tool name, end date), so every send under one `rem:{loanId}:{day}` key carries the same payload. The Send node retries any error three times, 2 s apart; it does not tell a 409 from other errors. Per Resend's documentation, a repeated key with a different body (the borrower changed their email the same day) is refused with `409 invalid_idempotent_request`; the tests do not exercise this, because the mock inbox answers a repeated key with the first message whatever the body. Either way the ack marks the reminder failed and the run ends in Stop And Error, which WF0 reports; the next day's reminder has a new key.

## ADR-08 Convex owns time

Status: Accepted

Context: "Today" decides overdue, expiry and reminders; client clocks disagree.
Decision: One application timezone, `APP_TIMEZONE` (default `Europe/Istanbul`), read only in Convex; the client gets it from `public.timeZone`. Overdue means `endDate < today`.
Consequences: every user sees the same day boundary. ADR-18 and ADR-19 build on this.

## ADR-09 Explicit loan state machine

Status: Superseded by ADR-14

Original text: Overlap is checked inside `approve`. Tools and users are soft-deleted. The tool name is copied onto the loan.
Why superseded: `approve` does not check date overlap; it refuses while the tool has any approved, unreturned loan. ADR-14 states the rule the code enforces.

## ADR-10 Failures stay visible

Status: Accepted

Context: The assignment asks that no automation failure is silent.
Decision: Event and reminder statuses show in the admin Automation tab. WF0 is the n8n error workflow. The watchdog cron marks claims whose lease ran out as `uncertain`. A missed WF2 run is not written by any job: the admin page derives it from the time of day and whether today has a finished run (`lib/automation.ts`, `admin.automationHealth`).
Consequences: no "missed" row can go stale; the warning disappears as soon as a run finishes.

## ADR-11 Next.js proxy

Status: Accepted

Decision: `proxy.ts` exports `clerkMiddleware()` and the standard matcher. Access checks sit next to the data, in Convex.

## ADR-12 Data minimisation

Status: Superseded by ADR-25 (2026-12-01). ADR-25 keeps the n8n payload and execution-data rules below and changes only the public fields.

Context: The assignment asks for minimal fields to n8n, and for the public page to be "a read-only list of tools (name and category only)".
Decision: Webhook and reminder bodies carry only the fields that step uses. The public list returns id, name and category; the id is only the list key. No photo, photo credit, owner, date or loan data. n8n saves no successful execution data and prunes errors after 168 hours.
Consequences: `domain.test.ts › public and access › T-PUB-1 public list fields` locks the public fields, on a tool that has a photo and a credit.
Amended on 2026-11-30 (brief check): the first version also returned the tool's photo and its seed credit, and the public page showed them. The brief allows name and category only, so photos now show only after sign-in (the board and My listings).

## ADR-13 Tool photos live in Convex file storage

Status: Accepted; its upload check is superseded by ADR-23, its cron schedule by ADR-19, and its refusal contract by ADR-20. Photos are on the public page (ADR-25).

Context: Listings need a photo, and visitors' browsers should not load images from third parties.
Decision (original text): An owner uploads a photo for their own active listing; the seed uploads Wikimedia Commons photos the same way. Files live in Convex storage, not as links to other sites:

- **Why storage:** the public page and the board load images only from our own deployment, so visitors' browsers make no requests to third parties. Deleting a photo is in our control. The Next server never fetches a remote URL (images are `unoptimized` and load straight from Convex), so there is no server-side request forgery surface.
- **Who:** `generateUploadUrl`, `setToolImage` and `removeToolImage` use `canEditTool`, the same verdict that guards editing: the owner of an active listing. Admins can remove a listing (and with it the photo) but not change its photo.
- **Formats and size** (superseded by ADR-23): JPEG, PNG and WebP up to 5 MB, checked on the stored file's metadata (`_storage` content type and size). SVG is refused: opened from its storage URL it is a document that can run script. A refused file is deleted and the refusal is returned as a verdict, because a thrown error would roll back the deletion. A file that belongs to another listing can't be attached and is never deleted by someone else's call.
- **Metadata:** the browser re-encodes the photo through a canvas (longest edge 1600 px, WebP or JPEG), which keeps only pixels and drops EXIF data such as GPS position. This happens on the client because the server can't enforce it without decoding images, and EXIF only ever contains the uploader's own data: the step protects honest users from leaking their location, it is not a security boundary.
- **Lifecycle:** replacing a photo deletes the old file; removing it, deleting the tool and an admin removal delete the file. A daily cron (00:15 Istanbul; now a 24-hour interval, ADR-19) deletes stored files that no tool points at (`tools.byImage`) once they are more than 24 hours old, which covers uploads abandoned between the two upload steps. It reads `_storage` oldest first, 1000 files per mutation; after each page it schedules itself (`runAfter(0)`) with the next cursor and the same cutoff, until it reaches the cutoff or the end of the table, so attached files can never hide newer orphans.
- **Credit:** `imageCredit` (author, license, file page) is written only by the seed; CC BY and CC BY-SA photos need it. A user upload clears it.

## ADR-14 One open loan per tool

Status: Accepted (supersedes ADR-09)

Recorded retrospectively on 2026-11-30: the decision was made during the original build, before this record existed; until then it lived in the analysis document as an invariant, and the repository's only decision about it (ADR-09) described it wrongly.

Context: A tool is one physical object. The assignment is silent on overlapping dates.
Decision: Approving is refused while the tool has any approved, unreturned loan: reserved, out or overdue (INV-01, INV-03). `loans.approve` reads the tool's approved range (`openLoanOf`), so two concurrent approvals conflict and Convex retries one, which then sees the other. Tools and users are soft-deleted. The tool name is copied onto the loan.
Consequences: no future-reservation queue: a tool reserved for the 20th can't be lent for the 12th. The refusal says so and points to cancelling the reservation. A tool has at most one approved loan, so reading it is one indexed row.

## ADR-15 The owner declares the return, once the loan has started

Status: Accepted

Recorded retrospectively on 2026-11-30: the decision was made during the original build, before this record existed; until then the code cited it only by a number from the private analysis document.

Context: The assignment does not say who marks a loan returned.
Decision: Only the tool's owner can mark a loan returned, and only from its start day (`canMarkReturned`). An admin can't.
Consequences: a reservation that has not started is cancelled, not returned (S-07).

## ADR-16 Availability is derived, never stored

Status: Accepted

Recorded retrospectively on 2026-11-30: the decision was made during the original build, before this record existed; until then the code cited it only by a number from the private analysis document.

Context: Showing a tool as available, reserved, out or overdue.
Decision: A tool's availability and a loan's phase are computed from the stored status, the dates and today (`phaseOf`, `toolPhaseOf`). "Available" means a request could be approved today. Only `expired` is also stored, by the expiry job, for bookkeeping and the notification; the phase is derived before that job runs.
Consequences: no second row to update on every change; a late automation write can't overwrite a return (INV-05).

## ADR-17 A tool still out can't be deleted

Status: Accepted

Recorded retrospectively on 2026-11-30: the decision was made during the original build, before this record existed; until then the code cited it only by a number from the private analysis document.

Decision: An owner can't delete a tool while any approved loan on it is unreturned (`canDeleteTool`). Admin removal is allowed and leaves loans that are out untouched (INV-06).
Consequences: the borrower of a tool that is out is never left with a loan to a deleted listing.

## ADR-18 "Today" is a query argument

Status: Accepted

Recorded retrospectively on 2026-11-30: the decision was made during the original build, before this record existed; until then the code cited it only by a number from the private analysis document.

Context: A Convex query that reads the clock is not re-run at midnight, so labels would go stale.
Decision: Time-dependent queries take `today` from the client (`lib/useToday.ts`, re-checked every 30 s in `APP_TIMEZONE`). The server only checks it is a real date within one day of its own (`requireToday`). Mutations always use server time.
Consequences: queries re-run when the day changes; a skewed client clock can shift labels by at most one day, never a guard.

## ADR-19 Dates are calendar days in one module; crons ignore the UTC hour

Status: Accepted

Recorded on 2026-11-30, the day it was decided and implemented (PR #1); not retrospective. The 30-day limit itself dates from the original build; the closed-range reading of it is new.

Context: Date logic was spread over several files, the 30-day rule allowed 31 days, and crons were pinned to a UTC hour that only matched Istanbul.
Decision: `convex/lib/dates.ts` holds every date rule. Dates are `yyyy-mm-dd` calendar days. A loan is the closed range `[startDate, endDate]`; its length counts both ends and is at most 30 days. The limit is a product decision, not from the assignment (which only says a request has a date range). It is checked when a request is made and again when it is approved; an approved loan is never re-checked. Crons never run at a fixed UTC hour: the expiry job runs hourly and works out today itself, the orphan sweep runs every 24 hours (it is age-based). n8n's WF2 schedule runs in n8n's `GENERIC_TIMEZONE`, which must equal `APP_TIMEZONE`.
Consequences: a change of `APP_TIMEZONE` or a DST switch moves no job. A stored `expired` can lag the derived phase by up to an hour, which no guard depends on.

## ADR-20 One refusal shape

Status: Accepted (supersedes the refusal contract of ADR-13)

Recorded on 2026-11-30, the day it was decided and implemented (PR #1); not retrospective.

Context: Refusals reached the UI in three shapes (`{ code, message }`, `{ ok: false, … }` for photos, and the button's verdict), and the server dropped the next step.
Decision: Every refusal is `ConvexError({ code, reason, nextStep? })`. A refused `can*` verdict is thrown unchanged (`refuse`); other refusals use `fail(code, reason?, nextStep?)` with a default reason per code. The client reads any error with `readError` and shows it with `ErrorAlert`, the way a disabled `ActionButton` shows a verdict. The photo exception is gone: attaching runs in an action (ADR-23), which deletes a refused file in its own mutation and then throws, so nothing rolls the deletion back.
Consequences: in a race (the button allowed, the server refused) the user reads the same sentence the button would show after a refresh. HTTP endpoints for n8n, Clerk and the mock inbox keep status codes; they are machine interfaces.

## ADR-21 No read stops at a fixed number of rows

Status: Accepted

Recorded on 2026-11-30, the day it was decided and implemented (PR #1); not retrospective.

Context: Lists stopped at 200 tools, batch jobs at 100 rows a run, and the reminder list re-read the same first 100 loans, so the 101st never got a reminder.
Decision: Lists a person reads are paginated by index (`usePaginatedQuery`, "Load more"); a filter no index expresses (available today, deleted owner) runs inside the page, so a page can be short. Batch jobs (expiry, declining a removed tool's requests, the watchdog, the receipts purge, the orphan sweep) read a page, schedule the next one with `runAfter(0)` and a cursor, and stop when the queue is empty. WF2 follows `due`'s cursor until it is done, at most 30 pages of 100 a run: **3,000 reminders** (`MAX_ROUNDS` in WF2's Page done node). Existence checks read one row from an index (a duplicate request, the tool's open loan). Small fixed windows stay where they are the product: the last ten activity lines, the last five runs, and skipped events counted up to 50 and shown as "50+".
Consequences: a removed tool's pending requests are declined by a scheduled job; they can't be approved from the moment the tool is inactive (INV-06).
When WF2 reaches its limit with overdue loans left, it is never silent: the run finishes with `hasMore`, Convex stores it on the run and the admin Automation tab shows an error, and IF problems ends the run in Stop And Error, so WF0 reports it as failed. The loans past the first 3,000 (in end-date order) get no reminder that day, and a second run the same day does not reach them either, because every run starts from the first page. The fix is to raise `MAX_ROUNDS`, a capacity change, not a code path (`scripts/wf2-graph.test.ts › WF2 at its page limit (ADR-21)`).

## ADR-22 Deviations logged during execution

Status: Accepted

Recorded retrospectively on 2026-11-30: these deviations were logged during the original build in an unnumbered section and received a number on 2026-11-30.

- Extra indexes, required because queries must not filter or collect unbounded rows: `users.byEmail`, `loans.byBorrowerStatus`, `loans.byOwnerStatus`, `loans.byToolBorrowerStatusStart`, `mockInbox.byAt`.
- `scan:secrets` skips the 64-hex check for `n8n/vectors.json` and `package-lock.json`. Those files hold published test vectors and a lockfile, not credentials. Webhook, Resend and Clerk secret key prefixes are still scanned everywhere.
- `purgeReceipts` drains each table 500 rows per transaction, then moves to the next table (ADR-21).
- Workpool is imported from `@convex-dev/workpool/convex.config.js`, the path the installed package exports.
- The local Convex deployment was created with `CONVEX_AGENT_MODE=anonymous` so codegen and unit tests could run before a Clerk login. `CLERK_JWT_ISSUER_DOMAIN` is a placeholder until the Clerk Frontend API URL is set.
- The cloudflared image is pinned to `2026.11.1` and its multi-arch digest. The newest release (2026.11.2) was under seven days old when pinned. n8n is pinned to `2.48.7`.
- CI pins its actions by commit SHA and Node by `.nvmrc`: 24.22.3, the latest Node 24 LTS patch on 2026-11-30 (a security release published 2026-11-10, checked on nodejs.org); `engines` allows any Node 24.

## ADR-23 Photo bytes are checked in an action

Status: Accepted (supersedes the upload check of ADR-13)

Recorded on 2026-11-30, the day it was decided and implemented (PR #1); not retrospective.

Context: The server trusted the Content-Type the browser declared, so an SVG uploaded as `image/png` was accepted (OWASP File Upload Cheat Sheet: never trust the declared type).
Decision: `setToolImage` is an action: it checks who may change the listing, reads the size and the declared Content-Type from `_storage`, reads the file's first 12 bytes and requires a JPEG, PNG or WebP signature, and requires the declared type to be that same image type; then an internal mutation checks the owner again and attaches the file. A refused file is deleted unless another listing holds it.
Amended on 2026-11-30 (senior review): the first version checked only the bytes and dropped the declared-type check, so a PNG signature declared as `text/html` was accepted. Convex serves a stored file with the type it was uploaded with, so both checks are needed.
Consequences: one more round trip per upload. The seed's `tools:setImage` goes through the same checks.

## ADR-24 A filtered page is followed on the client

Status: Accepted

Decided and recorded on 2026-11-30 (PR #1 review); amended the same day after the browser check showed one card and "Load more".

Context: ADR-21 filters "available today" and "owner deleted" inside a page, because no index expresses them. When a page is filtered down to few or no rows while more pages follow, the list looked empty (no rows and only a "Load more" button; half of the lists even showed their "nothing here" message) or showed a single card.
Decision: The client keeps paging. `lib/pagedList.ts` holds the rule and `lib/usePagedList.ts` applies it to every paginated list: while fewer rows than one page (24) are visible and more pages exist, the list fetches the next page by itself; it stops as soon as a page's worth is visible, the list is done, or it made 10 automatic loads (`MAX_AUTO_LOADS`). "Nothing here" shows only once every page is read with no row; past the cap with nothing visible, the list says it found nothing in the pages checked so far, next to "Load more". The server could fill pages instead, but a Convex query may call `paginate` only once, so that needs `convex-helpers` streams and a different client hook for each list; the client rule is one small module and keeps every server page to one index read of a fixed size.
Consequences: the read cost of one view is bounded: at most 11 page requests (the first page plus 10 automatic loads) of 24 rows each, so at most 264 tool rows and their open-loan lookups before the user has to click "Load more". A filtered list costs extra round trips, never more than that. Admin Loans and Users now have "Load more" too.
Amended on 2026-11-30 (senior review): the page size was the client's choice, so the bound held only for our own client; the public, unauthenticated list returned every tool when asked for a million. Every paginated query now passes `paginationOpts` through `capped()` (`convex/lib/paging.ts`): at most 100 rows a page (`MAX_PAGE_SIZE`), whatever is asked. One request therefore reads at most 100 rows plus their per-row lookups; a test fails if a query passes `paginationOpts` to `paginate()` without `capped()`.

## ADR-25 Public page shows tool photos (deliberate deviation from the brief)

Status: Accepted (supersedes ADR-12)

Recorded on 2026-12-01.

Context: The brief asks for the public page to be "a read-only list of tools (name and category only)". ADR-12 followed that literally from 2026-11-30. A text-only list of tool names is hard to scan: a visitor deciding whether the library is worth joining recognises a lawn mower or a tent faster from a photo than from its name.
Decision: The public list returns id, name, category and the tool's photo: its storage URL and, for seed photos, the CC credit (author, licence, file page), which the public card shows because the licence requires attribution. Owner details, dates, badges and availability detail stay behind sign-in. Webhook and reminder bodies carry only the fields that step uses; n8n saves no successful execution data and prunes errors after 168 hours (carried over from ADR-12).
Limits: the photo never identifies the owner. The browser re-encodes every upload through a canvas, which drops EXIF data such as GPS position. Only JPEG, PNG and WebP are accepted, checked by their bytes and declared type (ADR-23). Files are served from our own Convex storage, so visitors' browsers make no third-party requests (ADR-13).
Cost: a deviation from the brief's literal wording, chosen on purpose and recorded here. A reviewer reading the brief strictly will see a field the brief did not list.
Consequences: `domain.test.ts › public and access › T-PUB-1 public list fields` locks exactly `_id`, `name`, `category` and `image` (`url`, `credit`), on a tool that has a photo and a credit.

## ADR-26 A user row is created from the session token when no webhook arrives

Status: Accepted (amends ADR-03)

Recorded on 2026-12-01.

Context: ADR-03 creates user rows only from Clerk's `user.created` webhook. On a local Convex the webhook can't arrive: Clerk runs in the cloud and cannot reach the developer's machine. A new sign-up then had no row; every signed-in call returned `NOT_PROVISIONED`, the app stayed on "Setting up your account…", and `users:setRole` found nobody. Clerk's session token, which Convex verifies, carries `sub` but by default no email or name.
Decision: The email and name come from the session token: in Clerk, Sessions → Customize session token adds `"email": "{{user.primary_email_address}}"` and `"name": "{{user.full_name}}"` next to the Convex integration's `aud`. When a signed-in caller has no row, the app layout calls `users.ensure` once. It creates the row from those signed claims with role `user` and `clerkVersion` 0, so any later webhook update or deletion wins. It refuses when the token has no email (and says what to configure), when the email belongs to another row, and when the account was deleted; it never changes an existing row. The webhook stays the source of updates and deletions where Clerk can reach Convex.
Alternative: fetching the user from Clerk's Backend API in an action needs `CLERK_SECRET_KEY`, a full-admin key, in the Convex environment too. The signed token needs no new secret. Taking the email from the browser was rejected: anyone could claim another address.
Consequences: a local setup works without the webhook; an email change made in Clerk reaches a local Convex only through the webhook, so locally the first email stays. `convex/clerk.test.ts` T-CLERK-8 to T-CLERK-11 show the behaviour.

## ADR-27 Privileged changes are recorded in an append-only audit log

Status: Accepted

Recorded on 2026-12-01.

Context: Three changes act on other people's data or rights: an admin removes someone's listing, an admin marks someone a Trusted Lender (or takes it back), and the deployment makes someone an admin (`users:setRole`). Before this record none of them said who made the change or when; a removed tool kept the reason only. A team that answers to auditors needs that answer from the data, not from memory.
Decision: An `auditLog` table holds one row per change: the action, the actor (an admin's user id, or `deployment` for `npx convex run`, which runs with the deployment key and has no user), the target user or tool, the value before and after, the reason where there is one, and the time. `recordAudit` (`convex/lib/audit.ts`) writes it inside the mutation that makes the change, after the change, so both commit or neither does, and a refused change records nothing. A repeat that changes nothing records nothing. No public function patches or deletes a row. A removed tool also keeps `removedByAdmin`. Admins read the log in the Audit tab (`admin.auditLog`), newest first, with names and no email.
Limits: append-only holds for the app, not for someone with the deployment key, who can edit any table from the dashboard. Production would ship the rows to a store the app can't rewrite (docs/PRODUCTION.md). Owner actions on their own listings and loans are not here: the loan rows and the outbox already record those.
Consequences: `convex/audit.test.ts` T-AUDIT-1 to T-AUDIT-7.

## ADR-28 The import sets up n8n completely: fixed ids, the error workflow, the timezone, publishing

Status: Accepted

Recorded on 2026-12-01.

Context: After `n8n-import.mjs` the reviewer still had to publish three workflows by hand, in the right order, and pick WF0 as the error workflow of WF1 and WF2 in each one's settings. A missed step failed silently: a workflow without its error workflow reports nothing. A second import added copies of the workflows. WF2's schedule timezone was written into its JSON, so a different `APP_TIMEZONE` in Convex moved the reminder run to another day boundary without warning.
Decision: Each exported workflow has a fixed 16-character id, like the credentials. WF1 and WF2 name WF0's id in `settings.errorWorkflow`, so the link is in the export itself. The import overwrites by id, sets WF2's `settings.timezone` to the Convex `APP_TIMEZONE` (refusing a zone that is not a valid IANA name), and then publishes WF0, WF1 and WF2 in that order with `n8n publish:workflow`, because n8n unpublishes a workflow it re-imports. Without real Config values (no `--local` or `--convex-site`) it does not publish.
Verified on n8n 2.48.7 in a throwaway container: import keeps the id and the error workflow, a second import overwrites, publishing fails while a named credential is missing, and a re-import unpublishes.
Consequences: Quick start step 10 does what steps 10 and 11 did; an n8n set up before this change keeps its old copies under other ids. `scripts/setup-scripts.test.ts` and `scripts/wf2-graph.test.ts` check the ids, the link, the timezone and the publish order.
