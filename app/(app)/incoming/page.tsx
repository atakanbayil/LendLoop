"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { LoanRow } from "@/components/LoanRow";
import { friendlyError } from "@/lib/errors";

export default function IncomingPage() {
  const { results, status, loadMore } = usePaginatedQuery(api.loans.incoming, {}, { initialNumItems: 20 });
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const markReturned = useMutation(api.loans.markReturned);
  const [message, setMessage] = useState<string | null>(null);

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
      <h1 className="text-2xl font-semibold">Incoming requests</h1>
      {message ? <p role="alert">{message}</p> : null}
      {status === "LoadingFirstPage" ? <p>Loading incoming requests…</p> : null}
      {status !== "LoadingFirstPage" && results.length === 0 ? <p>No one has requested your tools.</p> : null}
      {results.map((loan) => (
        <LoanRow
          key={loan._id}
          loanId={loan._id}
          toolName={loan.toolName}
          startDate={loan.startDate}
          endDate={loan.endDate}
          status={loan.status}
          actions={
            <>
              {loan.status === "requested" ? (
                <>
                  <button className="min-h-11 rounded bg-emerald-800 px-3 text-white" type="button" onClick={() => run(() => approve({ loanId: loan._id }))}>
                    Approve
                  </button>
                  <button className="min-h-11 rounded border border-stone-300 px-3" type="button" onClick={() => run(() => decline({ loanId: loan._id }))}>
                    Decline
                  </button>
                </>
              ) : null}
              {loan.status === "approved" ? (
                <button className="min-h-11 rounded border border-stone-300 px-3" type="button" onClick={() => run(() => markReturned({ loanId: loan._id }))}>
                  Mark returned
                </button>
              ) : null}
            </>
          }
        />
      ))}
      {status === "CanLoadMore" ? (
        <button className="min-h-11 rounded border border-stone-300 px-3" type="button" onClick={() => loadMore(20)}>
          Load more
        </button>
      ) : null}
    </main>
  );
}
