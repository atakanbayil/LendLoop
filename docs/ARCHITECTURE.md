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

A mutation that changes a loan inserts an outbox row and enqueues `sendEvent` in the same transaction. The action signs the raw JSON body with `HMAC_SECRET_OUT` and posts it to the WF1 webhook. n8n checks the signature, sends one email, then answers `200`. A `4xx` becomes a non-retryable failure. A `5xx` is retried four times. The status changes only in `onSendComplete`.

## WF2, overdue reminders

Every day at 09:00 Europe/Istanbul, WF2 asks Convex for overdue loans, claims each one, sends with `Idempotency-Key` set to the reminder key, then acknowledges. A lease lasts 15 minutes. The hourly watchdog marks a claim `uncertain` when the lease expires without an ack.

## Loan state machine

| From | To | Actor |
| --- | --- | --- |
| new | requested | Borrower |
| requested | approved | Owner, if no overlapping approved loan |
| requested | declined | Owner, or the system when the tool is removed |
| requested | cancelled | Borrower |
| approved | cancelled | Borrower or owner, only before the start date |
| requested | expired | Cron, when the start date is in the past |
| approved | returned | Owner or admin |

Dates are `YYYY-MM-DD` strings. A loan is overdue when it is `approved` and `endDate` is before today in `Europe/Istanbul`.
