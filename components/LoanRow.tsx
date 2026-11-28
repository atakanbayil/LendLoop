"use client";

import type { ReactNode } from "react";
import type { Id } from "@/convex/_generated/dataModel";
import { ActivityLine } from "./ActivityLine";
import { StatusBadge } from "./StatusBadge";

export function LoanRow({
  loanId,
  toolName,
  startDate,
  endDate,
  status,
  actions,
}: {
  loanId: Id<"loans">;
  toolName: string;
  startDate: string;
  endDate: string;
  status: string;
  actions?: ReactNode;
}) {
  return (
    <article className="rounded-lg border border-stone-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{toolName}</h2>
          <p className="text-sm text-stone-600">
            {startDate} to {endDate}
          </p>
        </div>
        <StatusBadge status={status} />
      </div>
      {actions ? <div className="mt-3 flex flex-wrap gap-2">{actions}</div> : null}
      <div className="mt-3">
        <ActivityLine loanId={loanId} />
      </div>
    </article>
  );
}
