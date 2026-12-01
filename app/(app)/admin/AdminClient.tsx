"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { isRunMissed } from "@/convex/lib/automation";
import { canAdminister } from "@/convex/lib/policy";
import { minutesOfDay } from "@/convex/lib/dates";
import { ShieldAlert } from "lucide-react";
import { ActionButton } from "@/components/ActionButton";
import { ActivityLine } from "@/components/ActivityLine";
import { LoadMore } from "@/components/LoadMore";
import { StatusBadge } from "@/components/StatusBadge";
import { Alert } from "@/components/ui/alert";
import { ErrorAlert } from "@/components/ErrorAlert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { fieldClass, labelClass } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { readError, type Refusal } from "@/lib/errors";
import { usePagedList } from "@/lib/usePagedList";
import { useToday } from "@/lib/useToday";

const tabs = ["Loans", "Listings", "Users", "Automation", "Audit"] as const;

/** How the Audit tab words each recorded change (ADR-27). */
function describeChange(entry: { action: string; targetName: string | null; from: string | null; to: string | null; detail: string | null }) {
  const target = entry.targetName ?? "Unknown";
  if (entry.action === "role.changed") return `changed ${target}'s role from ${entry.from} to ${entry.to}`;
  if (entry.action === "lender.trust_changed") {
    return entry.to === "true" ? `marked ${target} a Trusted Lender` : `removed Trusted Lender from ${target}`;
  }
  return `removed the listing ${target}${entry.detail ? `: "${entry.detail}"` : ""}`;
}
const statuses = ["requested", "approved", "declined", "cancelled", "expired", "returned"] as const;

export function AdminClient() {
  const me = useQuery(api.users.me);
  if (me === undefined) return <p className="text-stone-700">Loading…</p>;
  // Same verdict as the server's admin wrappers. Non-admins never subscribe to admin queries.
  const verdict = me ? canAdminister(me) : canAdminister({ role: "user" });
  if (!verdict.ok) {
    return (
      <main>
        <Card className="max-w-lg items-start gap-3 p-6">
          <ShieldAlert aria-hidden className="size-8 text-stone-600" />
          <h1 className="text-2xl font-semibold text-stone-900">{verdict.reason}</h1>
          <Link className={buttonVariants({ variant: "secondary" })} href="/">
            Go to the home page
          </Link>
        </Card>
      </main>
    );
  }
  return <AdminConsole />;
}

function AdminConsole() {
  const [tab, setTab] = useState<(typeof tabs)[number]>("Loans");
  const [status, setStatus] = useState<(typeof statuses)[number] | undefined>();
  const [failure, setFailure] = useState<{ refusal: Refusal; lead?: string } | null>(null);
  const loans = usePagedList(api.admin.allLoans, tab === "Loans" ? { status } : "skip", 20);
  const clock = useToday();
  const listings = usePagedList(api.tools.list, tab === "Listings" && clock ? { today: clock.today } : "skip");
  const users = usePagedList(api.admin.listUsers, tab === "Users" ? {} : "skip", 20);
  const health = useQuery(api.admin.automationHealth, tab === "Automation" && clock ? { today: clock.today } : "skip");
  const failedEvents = usePagedList(api.admin.failedEvents, tab === "Automation" ? {} : "skip", 10);
  const failedReminders = usePagedList(api.admin.problemReminders, tab === "Automation" ? { status: "failed" } : "skip", 10);
  const uncertainReminders = usePagedList(api.admin.problemReminders, tab === "Automation" ? { status: "uncertain" } : "skip", 10);
  const noProblems = [failedEvents, failedReminders, uncertainReminders].every((list) => list.empty);
  // Recomputed on every render; useToday re-renders at least every 30 s.
  const missedRun = health !== undefined && clock !== undefined && isRunMissed(minutesOfDay(clock.timeZone), health.finishedToday);
  const audit = usePagedList(api.admin.auditLog, tab === "Audit" ? {} : "skip", 20);
  const removeListing = useMutation(api.admin.removeListing);
  // The listing whose removal form is open, and the reason typed into it (audited, ADR-27).
  const [removing, setRemoving] = useState<Id<"tools"> | null>(null);
  const [reason, setReason] = useState("");
  const setTrusted = useMutation(api.admin.setTrustedLender);

  async function run(action: () => Promise<unknown>) {
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure({ refusal: readError(error) });
    }
  }

  const tabClass = (active: boolean) =>
    cn(
      "inline-flex min-h-11 items-center rounded-md px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-emerald-800",
      active ? "bg-stone-900 text-white" : "text-stone-800 hover:bg-stone-200",
    );

  return (
    <main className="grid gap-4">
      <h1 className="text-2xl font-semibold text-stone-900">Admin</h1>
      <div className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg bg-stone-100 p-1" role="group" aria-label="Admin sections">
        {tabs.map((item) => (
          <button key={item} className={tabClass(tab === item)} aria-pressed={tab === item} type="button" onClick={() => setTab(item)}>
            {item}
          </button>
        ))}
      </div>
      {failure ? <ErrorAlert {...failure} /> : null}
      {tab === "Loans" ? (
        <section className="grid gap-3">
          <label className={`${labelClass} max-w-xs`}>
            Status
            <select
              className={fieldClass}
              value={status ?? ""}
              onChange={(event) => setStatus((event.target.value || undefined) as typeof status)}
            >
              <option value="">All</option>
              {statuses.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
          </label>
          {loans.status === "LoadingFirstPage" ? <p className="text-stone-700">Loading loans…</p> : null}
          {loans.empty ? <p className="text-stone-700">No loans match this filter.</p> : null}
          {loans.results.map((loan) => (
            <div key={loan._id} className="rounded-lg border border-stone-200 bg-white px-3 pt-3 pb-1">
              <div className="flex min-h-11 flex-wrap items-center justify-between gap-3">
                <span className="min-w-0 break-words">
                  <span className="font-medium text-stone-900">{loan.toolName}</span>
                  <span className="text-stone-700"> · {loan.startDate} to {loan.endDate}</span>
                </span>
                <StatusBadge status={loan.status} />
              </div>
              <ActivityLine loanId={loan._id} />
            </div>
          ))}
          <LoadMore status={loans.status} loadMore={loans.loadMore} step={20} />
        </section>
      ) : null}
      {tab === "Listings" ? (
        <section className="grid gap-3">
          {listings.status === "LoadingFirstPage" ? <p className="text-stone-700">Loading listings…</p> : null}
          {listings.empty ? <p className="text-stone-700">No active listings.</p> : null}
          {listings.results.map((tool) => (
            <div key={tool._id} className="flex min-h-11 flex-wrap items-center justify-between gap-3 rounded-lg border border-stone-200 bg-white p-3">
              <span className="min-w-0 break-words font-medium text-stone-900">{tool.name}</span>
              {removing === tool._id ? null : (
                <ActionButton
                  danger
                  label="Remove"
                  verdict={tool.actions.adminRemove}
                  onClick={() => {
                    setReason("");
                    setRemoving(tool._id);
                  }}
                />
              )}
              {removing === tool._id ? (
                <form
                  className="flex basis-full flex-wrap items-end gap-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    // The form stays open when the server refuses, so the reason can be corrected.
                    void run(async () => {
                      await removeListing({ toolId: tool._id, reason });
                      setRemoving(null);
                    });
                  }}
                >
                  <label className={`${labelClass} min-w-48 flex-1`}>
                    Reason for removing this listing
                    <input className={fieldClass} required maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} />
                  </label>
                  <Button type="submit" variant="danger" disabled={!reason.trim()}>
                    Remove listing
                  </Button>
                  <Button onClick={() => setRemoving(null)}>Cancel</Button>
                </form>
              ) : null}
            </div>
          ))}
          <LoadMore status={listings.status} loadMore={listings.loadMore} gaveUp={listings.gaveUp} />
        </section>
      ) : null}
      {tab === "Users" ? (
        <section className="grid gap-3">
          {users.status === "LoadingFirstPage" ? <p className="text-stone-700">Loading users…</p> : null}
          {users.empty ? <p className="text-stone-700">No users yet.</p> : null}
          {users.results.map((user) => (
            <label key={user._id} className="flex min-h-11 flex-wrap items-center justify-between gap-3 rounded-lg border border-stone-200 bg-white p-3">
              <span className="min-w-0 break-words">
                <span className="font-medium text-stone-900">{user.name}</span>
                <span className="text-stone-700">
                  {" "}· {user.role}
                  {user.deletedAt ? " · deleted" : ""}
                </span>
              </span>
              <span className="inline-flex items-center gap-2 text-sm text-stone-800">
                Trusted lender
                <input
                  type="checkbox"
                  className="size-5 accent-emerald-800"
                  aria-label={`Trusted lender ${user.name}`}
                  checked={user.trustedLender}
                  onChange={(event) => {
                    void run(() => setTrusted({ userId: user._id as Id<"users">, trusted: event.target.checked }));
                  }}
                />
              </span>
            </label>
          ))}
          <LoadMore status={users.status} loadMore={users.loadMore} step={20} />
        </section>
      ) : null}
      {tab === "Automation" ? (
        <section className="grid gap-3">
          {health === undefined ? <p className="text-stone-700">Loading automation health…</p> : null}
          {missedRun ? (
            <Alert tone="error" role="alert">
              Today&apos;s reminder run has not finished.
            </Alert>
          ) : null}
          {health?.lastRun?.hasMore ? (
            <Alert tone="error" role="alert">
              The last reminder run stopped at its limit of 3,000 reminders with overdue loans left. Those loans got no reminder;
              WF0 reported the run as failed.
            </Alert>
          ) : null}
          {noProblems ? <Alert tone="success">No failed events or reminders that need a look.</Alert> : null}
          {failedEvents.results.map((event) => (
            <Alert key={event.eventId} tone="error">
              Failed event: {event.type} · {event.lastError}
            </Alert>
          ))}
          <LoadMore status={failedEvents.status} loadMore={failedEvents.loadMore} step={10} />
          {failedReminders.results.map((reminder) => (
            <Alert key={reminder.key} tone="error">
              Failed reminder {reminder.key} {reminder.detail ?? ""}
            </Alert>
          ))}
          <LoadMore status={failedReminders.status} loadMore={failedReminders.loadMore} step={10} />
          {uncertainReminders.results.map((reminder) => (
            <Alert key={reminder.key}>
              Uncertain reminder {reminder.key} {reminder.detail ?? ""}
            </Alert>
          ))}
          <LoadMore status={uncertainReminders.status} loadMore={uncertainReminders.loadMore} step={10} />
          {health && health.skipped.count > 0 ? (
            <p className="text-sm text-stone-700">
              Skipped notifications: {health.skipped.count}
              {health.skipped.more ? "+" : ""}
            </p>
          ) : null}
          {health?.lastRun ? (
            <p className="text-sm text-stone-700">
              Last run {health.lastRun.runId} on {health.lastRun.date}
            </p>
          ) : null}
        </section>
      ) : null}
      {tab === "Audit" ? (
        <section className="grid gap-3">
          <p className="text-sm text-stone-700">Role changes, Trusted Lender changes and listing removals, newest first. Entries can&apos;t be edited or deleted from the app.</p>
          {audit.status === "LoadingFirstPage" ? <p className="text-stone-700">Loading the audit log…</p> : null}
          {audit.empty ? <p className="text-stone-700">No privileged changes yet.</p> : null}
          <ol className="grid gap-2">
            {audit.results.map((entry) => (
              <li key={entry._id} className="rounded-lg border border-stone-200 bg-white p-3 text-sm">
                <time className="text-stone-600" dateTime={new Date(entry.at).toISOString()}>
                  {new Date(entry.at).toLocaleString()}
                </time>
                <p className="break-words text-stone-900">
                  <span className="font-medium">{entry.actorName ?? "Unknown"}</span> {describeChange(entry)}
                </p>
              </li>
            ))}
          </ol>
          <LoadMore status={audit.status} loadMore={audit.loadMore} step={20} />
        </section>
      ) : null}
    </main>
  );
}
