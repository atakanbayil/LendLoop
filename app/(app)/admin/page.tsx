"use client";

import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { isRunMissed } from "@/convex/lib/automation";
import { canAdminister } from "@/convex/lib/policy";
import { minutesOfDay } from "@/convex/lib/dates";
import { ActionButton } from "@/components/ActionButton";
import { friendlyError } from "@/lib/errors";
import { useToday } from "@/lib/useToday";

const tabs = ["Loans", "Listings", "Users", "Automation"] as const;
const statuses = ["requested", "approved", "declined", "cancelled", "expired", "returned"] as const;

export default function AdminPage() {
  const me = useQuery(api.users.me);
  if (me === undefined) return <p>Loading…</p>;
  // Same verdict as the server's admin wrappers. Non-admins never subscribe to admin queries.
  const verdict = me ? canAdminister(me) : canAdminister({ role: "user" });
  if (!verdict.ok) {
    return (
      <main className="grid gap-3">
        <h1 className="text-2xl font-semibold">{verdict.reason}</h1>
        <Link className="inline-flex min-h-11 w-fit items-center rounded border border-stone-300 px-4" href="/">
          Go to the home page
        </Link>
      </main>
    );
  }
  return <AdminConsole />;
}

function AdminConsole() {
  const [tab, setTab] = useState<(typeof tabs)[number]>("Loans");
  const [status, setStatus] = useState<(typeof statuses)[number] | undefined>();
  const [message, setMessage] = useState<string | null>(null);
  const loans = usePaginatedQuery(api.admin.allLoans, tab === "Loans" ? { status } : "skip", { initialNumItems: 20 });
  const clock = useToday();
  const listings = useQuery(api.tools.list, tab === "Listings" && clock ? { today: clock.today } : "skip");
  const users = usePaginatedQuery(api.admin.listUsers, tab === "Users" ? {} : "skip", { initialNumItems: 20 });
  const health = useQuery(api.admin.automationHealth, tab === "Automation" && clock ? { today: clock.today } : "skip");
  // Recomputed on every render; useToday re-renders at least every 30 s.
  const missedRun = health !== undefined && clock !== undefined && isRunMissed(minutesOfDay(clock.timeZone), health.finishedToday);
  const removeListing = useMutation(api.admin.removeListing);
  const setTrusted = useMutation(api.admin.setTrustedLender);
  const retryEvent = useMutation(api.admin.retryEvent);

  async function run(action: () => Promise<unknown>) {
    setMessage(null);
    try {
      await action();
    } catch (error) {
      setMessage(friendlyError(error));
    }
  }

  return (
    <main className="grid gap-4">
      <h1 className="text-2xl font-semibold">Admin</h1>
      <div className="flex flex-wrap gap-2">
        {tabs.map((item) => (
          <button key={item} className="min-h-11 rounded border border-stone-300 px-3" type="button" onClick={() => setTab(item)}>
            {item}
          </button>
        ))}
      </div>
      {message ? <p role="alert">{message}</p> : null}
      {tab === "Loans" ? (
        <section className="grid gap-3">
          <label className="grid gap-1 text-sm">
            Status
            <select
              className="min-h-11 rounded border border-stone-300 px-3"
              value={status ?? ""}
              onChange={(event) => setStatus((event.target.value || undefined) as typeof status)}
            >
              <option value="">All</option>
              {statuses.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
          </label>
          {loans.status === "LoadingFirstPage" ? <p>Loading loans…</p> : null}
          {loans.status !== "LoadingFirstPage" && loans.results.length === 0 ? <p>No loans match this filter.</p> : null}
          {loans.results.map((loan) => (
            <p key={loan._id} className="rounded border border-stone-200 bg-white p-3">
              {loan.toolName} · {loan.startDate} to {loan.endDate} · {loan.status}
            </p>
          ))}
        </section>
      ) : null}
      {tab === "Listings" ? (
        <section className="grid gap-3">
          {listings === undefined ? <p>Loading listings…</p> : null}
          {listings?.length === 0 ? <p>No active listings.</p> : null}
          {listings?.map((tool) => (
            <div key={tool._id} className="flex items-center justify-between gap-3 rounded border border-stone-200 bg-white p-3">
              <p>{tool.name}</p>
              <ActionButton
                label="Remove"
                verdict={tool.actions.adminRemove}
                onClick={() => {
                  const reason = window.prompt("Reason for removing this listing");
                  if (!reason) return;
                  void run(() => removeListing({ toolId: tool._id, reason }));
                }}
              />
            </div>
          ))}
        </section>
      ) : null}
      {tab === "Users" ? (
        <section className="grid gap-3">
          {users.status === "LoadingFirstPage" ? <p>Loading users…</p> : null}
          {users.status !== "LoadingFirstPage" && users.results.length === 0 ? <p>No users yet.</p> : null}
          {users.results.map((user) => (
            <label key={user._id} className="flex min-h-11 items-center justify-between gap-3 rounded border border-stone-200 bg-white px-3">
              <span>
                {user.name} · {user.role}
                {user.deletedAt ? " · deleted" : ""}
              </span>
              <input
                type="checkbox"
                aria-label={`Trusted lender ${user.name}`}
                checked={user.trustedLender}
                onChange={(event) => {
                  void run(() => setTrusted({ userId: user._id as Id<"users">, trusted: event.target.checked }));
                }}
              />
            </label>
          ))}
        </section>
      ) : null}
      {tab === "Automation" ? (
        <section className="grid gap-3">
          {health === undefined ? <p>Loading automation health…</p> : null}
          {missedRun ? <p role="alert">Today&apos;s reminder run has not finished.</p> : null}
          {health && health.failedEvents.length === 0 && health.uncertainReminders.length === 0 ? (
            <p>No failed events or uncertain reminders.</p>
          ) : null}
          {health?.failedEvents.map((event) => (
            <div key={event.eventId} className="rounded border border-stone-200 bg-white p-3">
              <p>{event.type} · {event.lastError}</p>
              <button
                className="mt-2 min-h-11 rounded border border-stone-300 px-3"
                type="button"
                onClick={() => {
                  const old = Date.now() - event.createdAt > 24 * 60 * 60 * 1000;
                  if (old && !window.confirm("This event is older than 24 hours. Retrying can send a second email. Continue?")) return;
                  void run(() => retryEvent({ eventId: event.eventId }));
                }}
              >
                Retry
              </button>
            </div>
          ))}
          {health?.uncertainReminders.map((reminder) => (
            <p key={reminder.key} className="rounded border border-stone-200 bg-white p-3">
              Uncertain reminder {reminder.key} {reminder.detail ?? ""}
            </p>
          ))}
          {health?.lastRun ? <p>Last run {health.lastRun.runId} on {health.lastRun.date}</p> : null}
        </section>
      ) : null}
    </main>
  );
}
