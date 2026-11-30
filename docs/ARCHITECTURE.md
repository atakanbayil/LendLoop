# Architecture

LendLoop keeps every loan, permission, clock, and deduplication key in Convex. n8n is a stateless worker. Next.js renders the board. Clerk proves who is signed in, and Convex stores the role.

```mermaid
sequenceDiagram
  participant UI as Next.js
  participant CX as Convex
  participant N8 as n8n
  participant Mail as Notifier
  UI->>CX: loans.request
  CX->>CX: outbox row + workpool
  CX->>N8: signed POST /webhook/lendloop-events
  N8->>Mail: Idempotency-Key = eventId
  N8-->>CX: 200 sent
```

## WF1, request notifications

A mutation that changes a loan inserts an outbox row and enqueues `sendEvent` in the same transaction. The action signs the raw JSON body with `HMAC_SECRET_OUT` and posts it to the WF1 webhook. n8n checks the signature, sends one email, then answers `200`. A `4xx` becomes a non-retryable failure. A `5xx` or network error is tried up to four times by the Convex workpool (1 s, 2 s, 4 s backoff); n8n itself does not retry WF1. The status changes only in `onSendComplete`.

## WF2, overdue reminders

Every day at 09:00 Europe/Istanbul, WF2 asks Convex for overdue loans one page of 100 at a time, following `due`'s cursor until it is done (at most 30 pages a run). It claims each loan, sends with `Idempotency-Key` set to the reminder key, then acknowledges. A lease lasts 15 minutes. The hourly watchdog marks a claim `uncertain` when the lease expires without an ack.

## Loan state machine

| From | To | Actor |
| --- | --- | --- |
| new | requested | Borrower |
| requested | approved | Owner, if the tool has no other approved, unreturned loan and the dates are still valid |
| requested | declined | Owner, or a scheduled job when the listing is removed (none of them can be approved from the moment the tool is inactive) |
| requested | cancelled | Borrower |
| approved | cancelled | Borrower or owner, only before the start date; the system when an admin removes the listing |
| requested | expired | The hourly expiry job, once the start date is in the past (guards and labels already treat it as expired from local midnight) |
| approved | returned | Owner, on or after the start date |

Dates are `YYYY-MM-DD` calendar days, handled only by `convex/lib/dates.ts`; a loan is the closed range `[startDate, endDate]` of at most 30 days (ADR-19). The phases `reserved`, `out`, and `overdue` are not stored: `convex/lib/policy.ts` derives them from an `approved` loan's dates and today in `APP_TIMEZONE`. A loan is overdue when `endDate` is before today. Queries take `today` as an argument; the server accepts it within one day of its own date.
