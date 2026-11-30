"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { Inbox } from "lucide-react";
import { ActionButton } from "@/components/ActionButton";
import { EmptyState } from "@/components/EmptyState";
import { LoanRow } from "@/components/LoanRow";
import { ErrorAlert } from "@/components/ErrorAlert";
import { Button } from "@/components/ui/button";
import { readError, type Refusal } from "@/lib/errors";
import { useToday } from "@/lib/useToday";

const OPEN_PHASES: string[] = ["pending", "reserved", "out", "overdue"];

export function RequestsClient() {
  const clock = useToday();
  const { results, status, loadMore } = usePaginatedQuery(
    api.loans.mine,
    clock ? { today: clock.today } : "skip",
    { initialNumItems: 20 },
  );
  const cancel = useMutation(api.loans.cancel);
  const [failure, setFailure] = useState<{ refusal: Refusal; lead?: string } | null>(null);

  return (
    <main className="grid gap-4">
      <h1 className="text-2xl font-semibold text-stone-900">My requests</h1>
      {failure ? <ErrorAlert {...failure} /> : null}
      {status === "LoadingFirstPage" ? <p className="text-stone-700">Loading your requests…</p> : null}
      {status !== "LoadingFirstPage" && results.length === 0 ? (
        <EmptyState icon={Inbox} title="You have not requested a tool.">
          Browse the tools and send a request.
        </EmptyState>
      ) : null}
      {results.map((loan) => (
        <LoanRow
          key={loan._id}
          loanId={loan._id}
          toolName={loan.toolName}
          startDate={loan.startDate}
          endDate={loan.endDate}
          status={loan.phase}
          actions={
            OPEN_PHASES.includes(loan.phase) ? (
              <ActionButton
                label={loan.phase === "pending" ? "Withdraw request" : "Cancel"}
                verdict={loan.actions.cancel}
                onClick={async () => {
                  setFailure(null);
                  try {
                    await cancel({ loanId: loan._id });
                  } catch (error) {
                    setFailure({ refusal: readError(error) });
                  }
                }}
              />
            ) : null
          }
        />
      ))}
      {status === "CanLoadMore" ? (
        <Button className="w-fit" onClick={() => loadMore(20)}>
          Load more
        </Button>
      ) : null}
    </main>
  );
}
