# Security

## Signing and replay

Every Convex to n8n call and every n8n to Convex call is `POST` with HMAC-SHA256 over the raw body. The receiver reads the body once, checks `X-Signature`, verifies with `crypto.subtle.verify`, parses JSON, checks a strict Zod schema, then checks the 300 second window. A bad caller gets 401 or 400 and does not throw.

`requestId` is deterministic. The first call stores its response in `requestReceipts`. A repeat within 10 minutes returns that response and does not repeat the side effect. A cron deletes receipts older than 10 minutes.

## Secrets

Secrets live in `.env.local`, the Convex deployment environment, and n8n credentials. Workflow JSON stores credential names, not values. `npm run scan:secrets` fails if it finds a webhook signing prefix, a Resend key prefix, or a 64-hex literal outside the published HMAC vectors.

## RBAC

Public Convex functions are built from the wrappers in `convex/lib/functions.ts`. A missing identity is `UNAUTHENTICATED`. A missing or deleted user row is `NOT_PROVISIONED`. A non-admin on an admin function is `FORBIDDEN`. The UI hides links. It is not the enforcement point.

## Data minimisation

Payloads carry ids, names, tool names, and dates. Admin user lists omit email. Alerts carry execution ids, not user emails. A deleted Clerk user loses the stored email and keeps a tombstone so old loans still resolve.

## What n8n keeps

Successful executions are not saved. Failed executions are saved and pruned after 168 hours. The error workflow forwards the workflow name, execution id, url, node, and error message.

## TLS

The signature stops a body from being edited. It does not hide the body. The tunnel and Convex site URLs are HTTPS. A captured request can be replayed for its stored response until the receipt expires. Production should add an allowlist or mutual TLS.
