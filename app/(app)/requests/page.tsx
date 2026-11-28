"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { appToday } from "@/convex/lib/dates";
import { LoanRow } from "@/components/LoanRow";
import { friendlyError } from "@/lib/errors";

export default function RequestsPage() {
  const { results, status, loadMore } = usePaginatedQuery(api.loans.mine, {}, { initialNumItems: 20 });
  const cancel = useMutation(api.loans.cancel);
  const [message, setMessage] = useState<string | null>(null);
  const today = appToday();

  return (
    <main className="grid gap-4">
      <h1 className="text-2xl font-semibold">My requests</h1>
      {message ? <p role="alert">{message}</p> : null}
      {status === "LoadingFirstPage" ? <p>Loading your requests…</p> : null}
      {status !== "LoadingFirstPage" && results.length === 0 ? <p>You have not requested a tool.</p> : null}
      {results.map((loan) => {
        const canCancel =
          loan.status === "requested" || (loan.status === "approved" && today < loan.startDate);
        return (
          <LoanRow
            key={loan._id}
            loanId={loan._id}
            toolName={loan.toolName}
            startDate={loan.startDate}
            endDate={loan.endDate}
            status={loan.status}
            actions={
              canCancel ? (
                <button
                  className="min-h-11 rounded border border-stone-300 px-3"
                  type="button"
                  onClick={async () => {
                    setMessage(null);
                    try {
                      await cancel({ loanId: loan._id });
                    } catch (error) {
                      setMessage(friendlyError(error));
                    }
                  }}
                >
                  Cancel
                </button>
              ) : null
            }
          />
        );
      })}
      {status === "CanLoadMore" ? (
        <button className="min-h-11 rounded border border-stone-300 px-3" type="button" onClick={() => loadMore(20)}>
          Load more
        </button>
      ) : null}
    </main>
  );
}
