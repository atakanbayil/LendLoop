# Invariants

Each rule the code must never break, the function that enforces it, and a behavioural test that proves it: the test drives the real Convex functions and checks state, not the implementation. Tests are written as `file › describe › test`. `scripts/docs-ids.test.ts` checks that every test named here exists.

## INV-01 One open loan per tool

A tool has at most one approved, unreturned loan, so it is never with two people and a new loan can't start before the last one is returned.
Enforced by: `canApprove` → `busyVerdict` (`convex/lib/policy.ts`), with `openLoanOf` (`convex/lib/availability.ts`) reading the tool's approved range inside `loans.approve`, so concurrent approvals conflict.
Proven by: `convex/invariants.test.ts › INV-01 one open loan per tool › S-03/S-04 of two pending requests only the first approval wins, in either order`; `convex/domain.test.ts › loan rules › T-DOM-6 one of two overlapping approvals wins`.

## INV-03 No approval while the tool is out

A request can't be approved while another loan on the tool is reserved, out or overdue (the same guard as INV-01, kept as its own rule because it is what users see).
Enforced by: `busyVerdict` (`convex/lib/policy.ts`).
Proven by: `convex/invariants.test.ts › INV-01 one open loan per tool › S-01 approve is refused while an earlier loan is overdue`; `convex/invariants.test.ts › INV-01 one open loan per tool › S-05 approve is refused while a future reservation exists, even without overlap`.

## INV-04 Terminal states never reopen

`declined`, `cancelled`, `returned` and `expired` (stored or derived) accept no further transition.
Enforced by: `closedVerdict` inside every `can*` verdict (`convex/lib/policy.ts`).
Proven by: `convex/invariants.test.ts › INV-12 a request whose start date passed is expired before the hourly job runs › a stored expired row is refused the same way`; `convex/policy.test.ts › T-POL-3 canApprove at day boundaries › terminal states never reopen (INV-04)`.

## INV-05 Automation never writes a loan

No function that n8n, Clerk, a cron (other than the expiry transition) or the workpool can reach writes the `loans` table.
Enforced by: module boundaries: `convex/reminders.ts`, `convex/outbox.ts`, `convex/receipts.ts`, `convex/mockInbox.ts`, `convex/users.ts` only read loans.
Proven by: `convex/inv05.test.ts › INV-05 behavioural: no automation entry point writes a loan › every entry point in http.ts, crons.ts and the workpool has a scenario here` and the per-entry-point cases in the same describe.

## INV-06 A removed tool takes no new loan

Once a tool is removed (by its owner or an admin), none of its pending requests can be approved, and all of them end declined with a notification; its future reservation is cancelled at once; a loan that is already out stays open until it is returned.
Enforced by: the removal mutation makes the tool inactive and cancels the reservation in one transaction (`admin.removeListing`, `tools.remove`); `canApprove` refuses an inactive tool; `loans.declineRequestsOfRemovedTool` declines the pending requests page by page.
Proven by: `convex/invariants.test.ts › INV-06 admin removal leaves no approvable request or future reservation › pending requests can't be approved at once and end declined; a reservation is cancelled`; `convex/scale.test.ts › batch jobs drain their whole queue › admin removal: a removed tool's 101 pending requests can't be approved, and all end declined`.

## INV-07 The UI shows the server's verdict

Every status label is `phaseOf` and every button is a `can*` verdict, computed by the same functions the mutations run; a disabled button shows the reason and the next step.
Enforced by: queries attach `phase` and `actions` from `convex/lib/policy.ts`; `components/ActionButton.tsx` renders the verdict.
Proven by: `convex/inv07.test.ts › INV-07 can_matches_mutation_outcome: loans.incoming / loans.mine`; `convex/inv07.test.ts › INV-07 can_matches_mutation_outcome: tools`.

## INV-08 Nobody borrows their own tool

Enforced by: `canRequestTool` (`convex/lib/policy.ts`).
Proven by: `convex/domain.test.ts › loan rules › T-DOM-2 request own tool`.

## INV-09 No overlapping duplicate request

A borrower can't hold two pending requests for the same tool with overlapping dates. "Pending" is `phaseOf`'s rule: a stored `requested` row whose start date passed is expired and blocks nothing, even before the hourly job stores it.
Enforced by: `hasOverlappingRequest` in `loans.request` (one row from the `byToolBorrowerStatusStart` index).
Proven by: `convex/domain.test.ts › loan rules › T-DOM-4 overlapping open request`; `convex/invariants.test.ts › INV-12 a request whose start date passed is expired before the hourly job runs › it no longer blocks a new request from the same borrower (INV-09 uses the same phase rule)`; `convex/scale.test.ts › existence checks read one indexed row › a borrower's overlapping duplicate is refused even behind 100 other requests`.

## INV-10 One email per event, one reminder per loan per day

Enforced by: the outbox `eventId` and the reminder key `rem:{loanId}:{day}`, both sent as `Idempotency-Key`; the reminder claim and lease (`convex/reminders.ts`).
Proven by: `convex/scale.test.ts › overdue reminders › 101 overdue loans each get exactly one reminder in one run, and a second run sends none`; `convex/reminders.test.ts › reminders › T-INT-14 a claim from another run is refused until the lease ends, then reclaimed`.

## INV-11 The server checks who is acting

Every public function resolves the caller on the server and checks their relation to the row; nothing trusts an id from the client.
Enforced by: the wrappers in `convex/lib/functions.ts` and the actor checks in each `can*` verdict.
Proven by: `convex/domain.test.ts › public and access › T-RBAC-1 signed out and unprovisioned`; `convex/toolPhotos.test.ts › tool photos: who may upload › another user and an admin cannot set or remove the owner's photo`.

## INV-12 Dates

`today ≤ start ≤ end` and at most 30 days counting the first and last day, checked when a request is made and again when it is approved; an approved loan is never re-checked (ADR-19).
Enforced by: `checkDates` and `canApprove` (`convex/lib/policy.ts`), with the helpers in `convex/lib/dates.ts`.
Proven by: `convex/domain.test.ts › loan rules › T-DOM-1 invalid dates`; `convex/policy.test.ts › T-POL-11 the 30-day rule applies at request and at approval, never to running loans › a pending request longer than 30 days can't be approved`; `convex/invariants.test.ts › INV-12 a request whose start date passed is expired before the hourly job runs › the queries already show it as expired, with approve refused`.

The loans of one tool never overlap in time. That follows from INV-01 and has no separate guard, so it has no number of its own.

# Scenarios

Named situations the tests replay. Today is 10 December in each.

## S-01 Overdue blocks the next approval

A's loan ended 5 December and is not returned; B asks for 15 to 17 December. The owner can't approve B: the button says the tool is overdue since 6 December and to mark it returned first.

## S-03 Two pending requests, the first approval wins

Two borrowers wait for the same tool. Once the owner approves one, the other can't be approved.

## S-04 The same race in the other order

As S-03, with the approvals in the opposite order; the outcome is symmetric.

## S-05 A future reservation blocks approval without overlap

The tool is reserved for 20 to 22 December. A request for 12 to 13 December can't be approved either: one loan at a time.

## S-07 A reservation that has not started can't be returned

The button points to cancelling the reservation instead.
