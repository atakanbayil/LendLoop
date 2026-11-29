"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { Inbox } from "lucide-react";
import { ActionButton } from "@/components/ActionButton";
import { EmptyState } from "@/components/EmptyState";
import { LoanRow } from "@/components/LoanRow";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { friendlyError } from "@/lib/errors";
import { useToday } from "@/lib/useToday";

// Which owner actions belong on a row in each phase. Whether each one is enabled,
// and why not, comes from the server's verdict (INV-07).
const ACTIONS_BY_PHASE: Record<string, string[]> = {
  pending: ["approve", "decline"],
  reserved: ["cancel", "markReturned"],
  out: ["markReturned"],
  overdue: ["markReturned"],
};

export function IncomingClient() {
  const clock = useToday();
  const { results, status, loadMore } = usePaginatedQuery(
    api.loans.incoming,
    clock ? { today: clock.today } : "skip",
    { initialNumItems: 20 },
  );
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const markReturned = useMutation(api.loans.markReturned);
  const cancel = useMutation(api.loans.cancel);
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
      <h1 className="text-2xl font-semibold text-stone-900">Incoming requests</h1>
      {message ? (
        <Alert tone="error" role="alert">
          {message}
        </Alert>
      ) : null}
      {status === "LoadingFirstPage" ? <p className="text-stone-700">Loading incoming requests…</p> : null}
      {status !== "LoadingFirstPage" && results.length === 0 ? (
        <EmptyState icon={Inbox} title="No one has requested your tools." />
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
            <>
              {ACTIONS_BY_PHASE[loan.phase]?.includes("approve") ? (
                <ActionButton primary label="Approve" verdict={loan.actions.approve} onClick={() => run(() => approve({ loanId: loan._id }))} />
              ) : null}
              {ACTIONS_BY_PHASE[loan.phase]?.includes("decline") ? (
                <ActionButton label="Decline" verdict={loan.actions.decline} onClick={() => run(() => decline({ loanId: loan._id }))} />
              ) : null}
              {ACTIONS_BY_PHASE[loan.phase]?.includes("cancel") ? (
                <ActionButton label="Cancel reservation" verdict={loan.actions.cancel} onClick={() => run(() => cancel({ loanId: loan._id }))} />
              ) : null}
              {ACTIONS_BY_PHASE[loan.phase]?.includes("markReturned") ? (
                <ActionButton label="Mark returned" verdict={loan.actions.markReturned} onClick={() => run(() => markReturned({ loanId: loan._id }))} />
              ) : null}
            </>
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
