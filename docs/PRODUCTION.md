# Production readiness

This repository is a neighbourhood-scale demo. The items below are the production gap.

- Put rate limits on `public.listAvailableTools` and on the HTTP routes. Every list is paginated and the server caps a page at 100 rows, so one call reads one bounded page.
- Rate-limit `tools.generateUploadUrl` per user (for example with the `@convex-dev/rate-limiter` component). Today any signed-in user can create a listing and ask for upload URLs without limit; an upload is checked only when it is attached, and an unattached file lives up to 24 hours before the orphan sweep deletes it, which is a window for filling storage.
- Send security headers from Next.js: a Content-Security-Policy that allows scripts from the app and Clerk, connections to the Convex deployment, and images from the Convex storage origin; `frame-ancestors 'none'`; `X-Content-Type-Options: nosniff`; `Referrer-Policy: strict-origin-when-cross-origin`. None are set in this demo. Photo files are served by Convex from its own origin with their checked image type (ADR-23).
- Send Convex function errors and n8n WF0 alerts to Sentry or Datadog. The app already shows failed events and uncertain reminders.
- Rotate `HMAC_SECRET_IN` by setting the old value as `HMAC_SECRET_IN_PREVIOUS`, deploying the new secret to n8n, then removing the previous secret after the 300 second window.
- Run n8n in queue mode with Postgres, and back that database up. The demo uses the default sqlite volume.
- Remove the mock inbox: `npx convex env remove MOCK_INBOX_TOKEN` once the notifier is Resend, and `/mock-inbox` answers 404 like a path that does not exist. A production build could also drop the route and the `mockInbox` table.
- Send mail from a verified domain with SPF and DKIM. Resend's onboarding address can only mail the account owner. Mock mode is the demo default.
- Decide retention for loans, outbox rows, and n8n error executions. Receipts already expire after 10 minutes, webhook receipts after 7 days, and mock inbox rows after 24 hours.
- Ship `auditLog` rows (ADR-27) to a store the app can't rewrite, such as an append-only bucket with object lock or a log service, and alert on `role.changed`. In the app the log is append-only; someone holding the deployment key can still edit it from the dashboard.
- Use separate Convex deployments, Clerk instances, HMAC secrets, and n8n credentials for staging and production.
- If Convex is unreachable, that day's WF2 run fails and WF0 reports it (the Automation tab also warns after 10:30). The next daily run sends that day's reminders; the key `rem:{loanId}:{day}` keeps a manual re-run from sending twice.
- WF1 currently answers after the email send. At a larger volume, acknowledge first and add a Convex claim with the same lease and watchdog used for reminders.

The notifier must honour `Idempotency-Key`: WF1 retries and WF2 re-claims after an expired lease rely on it. Resend and the mock inbox both do; a provider that does not would need its own deduplication before LendLoop sends through it. Resend keeps keys for 24 hours, so the app has no resend button: a failed event stays failed and visible in the Automation tab. WF2 follows the `due` cursor 100 loans at a time, up to 30 pages per run, and fails in the open with `hasMore` past that.
